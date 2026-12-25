import { PRESETS, hexToLinear, materialKind } from './scenes.js';
import { RayTracer } from './renderer.js';

const MAX_SPHERES = 6;
const MAX_PIXELS = 1_600_000; // cap the per-frame ray count on large / retina screens
const DPR_CAP = 1.5;

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const degToRad = (d) => (d * Math.PI) / 180;
const clone = (v) => JSON.parse(JSON.stringify(v));

const canvas = $('viewport');
const els = {
  loading: $('loading'),
  fatal: $('fatal'),
  fatalDetail: $('fatalDetail'),
  panel: $('panel'),
  presetList: $('presetList'),
  sceneBlurb: $('sceneBlurb'),
  selectedName: $('selectedName'),
  materialKind: $('materialKind'),
  sphereList: $('sphereList'),
  colorInput: $('colorInput'),
  colorSwatch: $('colorSwatch'),
  colorHex: $('colorHex'),
  roughnessRow: $('roughnessRow'),
  roughnessInput: $('roughnessInput'),
  roughnessValue: $('roughnessValue'),
  mirrorRow: $('mirrorRow'),
  mirrorInput: $('mirrorInput'),
  mirrorValue: $('mirrorValue'),
  glassToggle: $('glassToggle'),
  iorRow: $('iorRow'),
  iorInput: $('iorInput'),
  iorValue: $('iorValue'),
  azimuthInput: $('azimuthInput'),
  azimuthValue: $('azimuthValue'),
  elevationInput: $('elevationInput'),
  elevationValue: $('elevationValue'),
  samplesSelect: $('samplesSelect'),
  resetScene: $('resetScene'),
  savePng: $('savePng'),
  hud: $('hud'),
  stateLabel: $('stateLabel'),
  sampleNow: $('sampleNow'),
  sampleGoal: $('sampleGoal'),
  fpsLabel: $('fpsLabel'),
  resLabel: $('resLabel'),
  progressBar: $('progressBar'),
  hint: $('hint'),
};

let renderer = null;
let scene = null;
let camera = null;
let presetIndex = 0;
let selected = 0;
let targetSamples = 256;
let pendingReset = true;
let fps = 0;
let lastFrameAt = 0;
let loadingHidden = false;
let saveResetTimer = 0;
let drag = null;
let booted = false;

// ---------------------------------------------------------------------------
// Render state
// ---------------------------------------------------------------------------

/** Packs the editable scene and orbit camera into the flat form the GPU wants. */
function makeRenderState() {
  const target = camera.target;
  const cp = Math.cos(camera.pitch);
  const sp = Math.sin(camera.pitch);
  const position = [
    target[0] + camera.distance * cp * Math.sin(camera.yaw),
    target[1] + camera.distance * sp,
    target[2] + camera.distance * cp * Math.cos(camera.yaw),
  ];

  const az = degToRad(scene.sun.azimuth);
  const el = degToRad(scene.sun.elevation);
  const sunDirection = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];

  const spherePos = new Float32Array(MAX_SPHERES * 4);
  const sphereAlbedo = new Float32Array(MAX_SPHERES * 4);
  const sphereMat = new Float32Array(MAX_SPHERES * 4);
  const count = Math.min(scene.spheres.length, MAX_SPHERES);
  for (let i = 0; i < count; i++) {
    const s = scene.spheres[i];
    const albedo = hexToLinear(s.color);
    spherePos.set([s.position[0], s.position[1], s.position[2], s.radius], i * 4);
    sphereAlbedo.set([albedo[0], albedo[1], albedo[2], s.roughness], i * 4);
    sphereMat.set([s.mirror, s.glass ? 1 : 0, s.ior, 0], i * 4);
  }

  const sky = scene.sky;
  const ground = scene.ground;
  return {
    camera: { position, target: [...target], fov: camera.fov, aperture: camera.aperture || 0 },
    sunDirection,
    sunColor: hexToLinear(scene.sun.color),
    sunRadiance: scene.sun.radiance,
    sunAngle: degToRad(scene.sun.angularRadius),
    sky: {
      zenith: hexToLinear(sky.zenith),
      horizon: hexToLinear(sky.horizon),
      ground: hexToLinear(sky.ground),
      cloudColor: hexToLinear(sky.cloudColor),
      cloudCover: sky.cloudCover,
      cloudScale: sky.cloudScale,
      glow: sky.glow,
      stars: sky.stars,
    },
    ground: {
      colorA: hexToLinear(ground.colorA),
      colorB: hexToLinear(ground.colorB),
      roughness: ground.roughness,
      mirror: ground.mirror,
      scale: ground.scale,
      fog: ground.fog,
    },
    sphereCount: count,
    spherePos,
    sphereAlbedo,
    sphereMat,
  };
}

// ---------------------------------------------------------------------------
// Progressive loop
// ---------------------------------------------------------------------------

function invalidate() {
  pendingReset = true;
}

function fitCanvas() {
  if (!renderer) return;
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, rect.width || window.innerWidth);
  const cssH = Math.max(1, rect.height || window.innerHeight);
  let scale = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  if (cssW * cssH * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (cssW * cssH));
  const width = Math.max(1, Math.round(cssW * scale));
  const height = Math.max(1, Math.round(cssH * scale));
  if (renderer.resize(width, height)) {
    pendingReset = true;
    lastFrameAt = 0;
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!renderer || !scene) return;

  if (pendingReset) {
    renderer.reset();
    pendingReset = false;
    lastFrameAt = 0;
  }

  if (renderer.sampleIndex >= targetSamples) {
    if (lastFrameAt !== 0) {
      lastFrameAt = 0;
      fps = 0;
      updateHud();
    }
    return;
  }

  if (lastFrameAt > 0) {
    const instant = 1000 / Math.max(1, now - lastFrameAt);
    fps = fps > 0 ? fps * 0.82 + instant * 0.18 : instant;
  }
  lastFrameAt = now;

  renderer.renderSample(makeRenderState());
  renderer.present(scene.exposure);

  if (!loadingHidden) {
    loadingHidden = true;
    els.loading.classList.add('is-hidden');
  }
  updateHud();
}

function updateHud() {
  if (!renderer) return;
  const samples = pendingReset ? 0 : renderer.sampleIndex;
  const converged = !pendingReset && samples >= targetSamples;
  const shown = Math.min(samples, targetSamples);
  const pct = clamp((samples / targetSamples) * 100, 0, 100);

  els.sampleNow.textContent = String(shown);
  els.sampleGoal.textContent = String(targetSamples);
  els.progressBar.style.width = `${pct}%`;
  els.hud.classList.toggle('is-converged', converged);
  els.stateLabel.textContent = converged ? 'CONVERGED' : 'RENDERING';
  els.fpsLabel.textContent = converged ? 'settled' : fps > 0 ? `${Math.round(fps)} fps` : '…';
  els.resLabel.textContent = `${renderer.width} × ${renderer.height}`;
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function paintRange(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const value = Number(input.value);
  const pct = max > min ? clamp(((value - min) / (max - min)) * 100, 0, 100) : 0;
  input.style.setProperty('--fill', `${pct}%`);
}

function renderPresetButtons() {
  els.presetList.replaceChildren();
  PRESETS.forEach((preset, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `preset${index === presetIndex ? ' is-active' : ''}`;
    button.title = `${preset.name} — ${preset.blurb}`;
    button.setAttribute('aria-pressed', String(index === presetIndex));

    const swatch = document.createElement('span');
    swatch.className = 'preset-swatch';
    swatch.style.background = preset.swatch;

    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = preset.short;

    button.append(swatch, name);
    button.addEventListener('click', () => {
      if (index !== presetIndex) loadPreset(index);
    });
    els.presetList.append(button);
  });
  els.sceneBlurb.textContent = PRESETS[presetIndex].blurb;
}

function renderSphereButtons() {
  els.sphereList.replaceChildren();
  scene.spheres.forEach((sphere, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `orb-btn${index === selected ? ' is-active' : ''}`;
    button.title = sphere.name;
    button.setAttribute('aria-label', `Edit ${sphere.name}`);
    button.setAttribute('aria-pressed', String(index === selected));

    const dot = document.createElement('span');
    dot.className = 'orb-dot';
    if (sphere.glass) {
      dot.style.background = `radial-gradient(circle at 31% 27%, rgba(255,255,255,.95), rgba(255,255,255,0) 40%), linear-gradient(135deg, ${sphere.color}b8, ${sphere.color}40)`;
      dot.style.borderColor = `${sphere.color}cc`;
    } else {
      dot.style.setProperty('--orb', sphere.color);
    }

    button.append(dot);
    button.addEventListener('click', () => {
      selected = index;
      renderSphereButtons();
      syncControls();
    });
    els.sphereList.append(button);
  });
}

function syncControls() {
  const sphere = scene.spheres[selected];

  els.selectedName.textContent = sphere.name;
  els.materialKind.textContent = materialKind(sphere);

  els.colorInput.value = sphere.color.toLowerCase();
  els.colorHex.textContent = sphere.color.toUpperCase();
  els.colorSwatch.style.background = sphere.color;

  els.roughnessInput.value = String(sphere.roughness);
  els.roughnessValue.textContent = Number(sphere.roughness).toFixed(2);
  els.roughnessInput.disabled = sphere.glass;
  els.roughnessRow.classList.toggle('is-disabled', sphere.glass);
  paintRange(els.roughnessInput);

  els.mirrorInput.value = String(sphere.mirror);
  els.mirrorValue.textContent = Number(sphere.mirror).toFixed(2);
  els.mirrorInput.disabled = sphere.glass;
  els.mirrorRow.classList.toggle('is-disabled', sphere.glass);
  paintRange(els.mirrorInput);

  els.glassToggle.checked = sphere.glass;

  els.iorInput.value = String(sphere.ior);
  els.iorValue.textContent = Number(sphere.ior).toFixed(2);
  els.iorRow.hidden = !sphere.glass;
  paintRange(els.iorInput);

  els.azimuthInput.value = String(scene.sun.azimuth);
  els.azimuthValue.textContent = `${scene.sun.azimuth}°`;
  paintRange(els.azimuthInput);

  els.elevationInput.value = String(scene.sun.elevation);
  els.elevationValue.textContent = `${scene.sun.elevation}°`;
  paintRange(els.elevationInput);

  els.samplesSelect.value = String(targetSamples);
  els.sampleGoal.textContent = String(targetSamples);
}

function loadPreset(index) {
  presetIndex = index;
  scene = clone(PRESETS[index]);
  camera = { ...scene.camera, target: [...scene.camera.target] };
  selected = 0;
  fps = 0;
  lastFrameAt = 0;
  drag = null;
  canvas.classList.remove('is-dragging');

  renderPresetButtons();
  renderSphereButtons();
  syncControls();
  invalidate();
  updateHud();
}

function bindControls() {
  els.colorInput.addEventListener('input', () => {
    const sphere = scene.spheres[selected];
    sphere.color = els.colorInput.value;
    els.colorHex.textContent = sphere.color.toUpperCase();
    els.colorSwatch.style.background = sphere.color;
    renderSphereButtons();
    invalidate();
  });

  els.roughnessInput.addEventListener('input', () => {
    const sphere = scene.spheres[selected];
    sphere.roughness = Number(els.roughnessInput.value);
    els.roughnessValue.textContent = sphere.roughness.toFixed(2);
    els.materialKind.textContent = materialKind(sphere);
    paintRange(els.roughnessInput);
    invalidate();
  });

  els.mirrorInput.addEventListener('input', () => {
    const sphere = scene.spheres[selected];
    sphere.mirror = Number(els.mirrorInput.value);
    els.mirrorValue.textContent = sphere.mirror.toFixed(2);
    els.materialKind.textContent = materialKind(sphere);
    paintRange(els.mirrorInput);
    invalidate();
  });

  els.glassToggle.addEventListener('change', () => {
    const sphere = scene.spheres[selected];
    sphere.glass = els.glassToggle.checked;
    renderSphereButtons();
    syncControls();
    invalidate();
  });

  els.iorInput.addEventListener('input', () => {
    const sphere = scene.spheres[selected];
    sphere.ior = Number(els.iorInput.value);
    els.iorValue.textContent = sphere.ior.toFixed(2);
    paintRange(els.iorInput);
    invalidate();
  });

  const onSunInput = () => {
    scene.sun.azimuth = Number(els.azimuthInput.value);
    scene.sun.elevation = Number(els.elevationInput.value);
    els.azimuthValue.textContent = `${scene.sun.azimuth}°`;
    els.elevationValue.textContent = `${scene.sun.elevation}°`;
    paintRange(els.azimuthInput);
    paintRange(els.elevationInput);
    invalidate();
  };
  els.azimuthInput.addEventListener('input', onSunInput);
  els.elevationInput.addEventListener('input', onSunInput);

  els.samplesSelect.addEventListener('change', () => {
    targetSamples = Number(els.samplesSelect.value);
    els.sampleGoal.textContent = String(targetSamples);
    if (renderer && renderer.sampleIndex < targetSamples) lastFrameAt = 0;
    updateHud();
  });

  els.resetScene.addEventListener('click', () => loadPreset(presetIndex));
  els.savePng.addEventListener('click', savePng);
}

// ---------------------------------------------------------------------------
// Orbit + zoom
// ---------------------------------------------------------------------------

function hideHint() {
  els.hint.classList.add('is-hidden');
}

function bindCamera() {
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nice-to-have; dragging still works without it.
    }
    canvas.classList.add('is-dragging');
    hideHint();
    event.preventDefault();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;

    camera.yaw -= dx * 0.0052;
    camera.pitch = clamp(camera.pitch + dy * 0.0042, 0.035, 1.32);
    invalidate();
  });

  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    canvas.classList.remove('is-dragging');
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Already released by the browser.
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 400 : 1;
    const delta = clamp(event.deltaY * unit, -240, 240);
    camera.distance = clamp(camera.distance * Math.exp(delta * 0.0012), 4.2, 18);
    hideHint();
    invalidate();
  }, { passive: false });
}

// ---------------------------------------------------------------------------
// PNG capture
// ---------------------------------------------------------------------------

function savePng() {
  if (!renderer || !scene) return;
  renderer.present(scene.exposure);

  const shown = Math.min(renderer.sampleIndex, targetSamples);
  const filename = `raytracer-${scene.id}-${shown}spp.png`;

  const download = (href, revoke) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    if (revoke) setTimeout(() => URL.revokeObjectURL(href), 2500);
  };

  if (canvas.toBlob) {
    canvas.toBlob((blob) => {
      if (blob) download(URL.createObjectURL(blob), true);
      else download(canvas.toDataURL('image/png'), false);
    }, 'image/png');
  } else {
    download(canvas.toDataURL('image/png'), false);
  }

  els.savePng.textContent = 'Saved';
  clearTimeout(saveResetTimer);
  saveResetTimer = setTimeout(() => {
    els.savePng.textContent = 'Save PNG';
  }, 1200);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function showFatal(error) {
  console.error(error);
  document.body.classList.add('has-fatal');
  els.fatal.hidden = false;
  els.loading.classList.add('is-hidden');
  els.fatalDetail.textContent = error && error.message ? error.message : String(error);
}

function onResize() {
  fitCanvas();
  updateHud();
}

function boot() {
  try {
    renderer = new RayTracer(canvas);
  } catch (error) {
    showFatal(error);
    return;
  }

  fitCanvas();
  bindControls();
  bindCamera();
  window.addEventListener('resize', onResize);
  loadPreset(0);
  booted = true;
  requestAnimationFrame(frame);
}

// Small automation surface. The demo renderer and browser checks use it; the
// page itself never calls it.
window.__raytracer = {
  get ready() {
    return booted;
  },
  getState() {
    // A pending reset means the next frame or advance() throws the current
    // accumulation away and starts again from zero. Report that honestly, so
    // automation never mistakes the previous scene's samples for this one's.
    const samples = renderer && !pendingReset ? renderer.sampleIndex : 0;
    return {
      ready: booted,
      scene: scene ? scene.id : null,
      samples,
      targetSamples,
      converged: !!renderer && !pendingReset && samples >= targetSamples,
      width: renderer ? renderer.width : 0,
      height: renderer ? renderer.height : 0,
      fps: Math.round(fps),
    };
  },
  setPreset(id) {
    const index = PRESETS.findIndex((preset) => preset.id === id);
    if (index < 0) return false;
    loadPreset(index);
    return true;
  },
  setTarget(samples) {
    const value = Number(samples);
    if (!Number.isFinite(value) || value < 1) return false;
    targetSamples = Math.min(4096, Math.round(value));
    const option = Array.from(els.samplesSelect.options).find((o) => Number(o.value) === targetSamples);
    if (option) els.samplesSelect.value = String(targetSamples);
    if (renderer && renderer.sampleIndex < targetSamples) lastFrameAt = 0;
    updateHud();
    return true;
  },

  // Renders up to `count` samples synchronously, without waiting for
  // requestAnimationFrame. Headless browsers can throttle animation frames;
  // the demo renderer uses this to step the same live engine deterministically.
  advance(count) {
    if (!renderer || !scene) return 0;
    if (pendingReset) {
      renderer.reset();
      pendingReset = false;
      lastFrameAt = 0;
    }
    const wanted = Math.max(0, Math.min(Math.floor(Number(count) || 0), targetSamples - renderer.sampleIndex));
    if (wanted === 0) return 0;

    for (let i = 0; i < wanted; i++) renderer.renderSample(makeRenderState());
    renderer.present(scene.exposure);
    if (!loadingHidden) {
      loadingHidden = true;
      els.loading.classList.add('is-hidden');
    }
    updateHud();
    return wanted;
  },
  capturePNG() {
    if (!renderer || !scene) return null;
    renderer.present(scene.exposure);
    return canvas.toDataURL('image/png');
  },
};

boot();
