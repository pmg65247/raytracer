import { DISPLAY_FRAGMENT, PATHTRACE_FRAGMENT, VERTEX_SHADER } from './shaders.js';

const MAX_SPHERES = 6;

function compileShader(gl, type, source, label) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'unknown compile error';
    gl.deleteShader(shader);
    throw new Error(`${label} shader failed to compile:\n${log}`);
  }
  return shader;
}

function linkProgram(gl, vertexSource, fragmentSource, label) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource, `${label} vertex`);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource, `${label} fragment`);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`${label} program failed to link:\n${log}`);
  }
  return program;
}

function uniformMap(gl, program, names) {
  const map = {};
  for (const name of names) map[name] = gl.getUniformLocation(program, name);
  return map;
}

const TRACE_UNIFORMS = [
  'uPrev', 'uResolution', 'uSampleIndex', 'uSeedOffset',
  'uCamPos', 'uCamTarget', 'uFov', 'uAperture',
  'uSunDir', 'uSunColor', 'uSunRadiance', 'uSunAngle',
  'uSkyZenith', 'uSkyHorizon', 'uSkyGround', 'uCloudColor', 'uCloudCover',
  'uCloudScale', 'uSkyGlow', 'uStars',
  'uGroundA', 'uGroundB', 'uGroundRough', 'uGroundMirror', 'uGroundScale', 'uFog',
  'uSphereCount', 'uSpherePos[0]', 'uSphereAlbedo[0]', 'uSphereMat[0]',
];

/**
 * Owns the WebGL2 context, the two float accumulation targets and the
 * full-screen draw calls. The app feeds it one "sample" per animation frame.
 */
export class RayTracer {
  constructor(canvas) {
    this.canvas = canvas;
    this.width = 0;
    this.height = 0;
    this.targets = [];
    this.sampleIndex = 0;
    this.seedOffset = 0x1234567;
    this.lastTarget = null;
    this.vao = null;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('This browser did not provide a WebGL2 context.');
    }
    this.gl = gl;

    // Accumulation needs a renderable float texture. RGBA32F is preferred for
    // range; RGBA16F is enough when only the half-float extension exists.
    const floatExt = gl.getExtension('EXT_color_buffer_float');
    const halfExt = gl.getExtension('EXT_color_buffer_half_float');
    if (!floatExt && !halfExt) {
      throw new Error('Float render targets are not supported (need EXT_color_buffer_float or EXT_color_buffer_half_float).');
    }
    this.internalFormat = floatExt ? gl.RGBA32F : gl.RGBA16F;
    this.pixelType = floatExt ? gl.FLOAT : gl.HALF_FLOAT;

    this.traceProgram = linkProgram(gl, VERTEX_SHADER, PATHTRACE_FRAGMENT, 'Path trace');
    this.displayProgram = linkProgram(gl, VERTEX_SHADER, DISPLAY_FRAGMENT, 'Display');
    this.tu = uniformMap(gl, this.traceProgram, TRACE_UNIFORMS);
    this.du = uniformMap(gl, this.displayProgram, ['uAccum', 'uExposure', 'uFrame']);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
  }

  _deleteTargets() {
    const gl = this.gl;
    for (const target of this.targets) {
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }
    this.targets = [];
    this.lastTarget = null;
  }

  _createTargets() {
    const gl = this.gl;
    this._deleteTargets();

    for (let i = 0; i < 2; i++) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, this.internalFormat, this.width, this.height, 0, gl.RGBA, this.pixelType, null);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        throw new Error(`Float framebuffer is incomplete (WebGL status 0x${status.toString(16)}).`);
      }
      this.targets.push({ tex, fbo });
    }

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Sets the internal resolution. Returns true when the size changed.
   */
  resize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return false;

    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this._createTargets();
    this.reset();
    return true;
  }

  /** Throws away the accumulated image and picks fresh random seeds. */
  reset() {
    this.sampleIndex = 0;
    this.lastTarget = null;
    this.seedOffset = (this.seedOffset + 0x9e3779b9) >>> 0;
  }

  /** Traces one sample per pixel into the next accumulation target. */
  renderSample(state) {
    if (!this.targets.length) return;
    const gl = this.gl;
    const read = this.targets[this.sampleIndex & 1];
    const write = this.targets[(this.sampleIndex + 1) & 1];

    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.traceProgram);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.tex);
    gl.uniform1i(this.tu.uPrev, 0);
    gl.uniform2f(this.tu.uResolution, this.width, this.height);
    gl.uniform1i(this.tu.uSampleIndex, this.sampleIndex);
    gl.uniform1ui(this.tu.uSeedOffset, this.seedOffset >>> 0);

    const c = state.camera;
    gl.uniform3f(this.tu.uCamPos, c.position[0], c.position[1], c.position[2]);
    gl.uniform3f(this.tu.uCamTarget, c.target[0], c.target[1], c.target[2]);
    gl.uniform1f(this.tu.uFov, c.fov);
    gl.uniform1f(this.tu.uAperture, c.aperture);

    const sd = state.sunDirection;
    const sc = state.sunColor;
    gl.uniform3f(this.tu.uSunDir, sd[0], sd[1], sd[2]);
    gl.uniform3f(this.tu.uSunColor, sc[0], sc[1], sc[2]);
    gl.uniform1f(this.tu.uSunRadiance, state.sunRadiance);
    gl.uniform1f(this.tu.uSunAngle, state.sunAngle);

    const sky = state.sky;
    gl.uniform3f(this.tu.uSkyZenith, sky.zenith[0], sky.zenith[1], sky.zenith[2]);
    gl.uniform3f(this.tu.uSkyHorizon, sky.horizon[0], sky.horizon[1], sky.horizon[2]);
    gl.uniform3f(this.tu.uSkyGround, sky.ground[0], sky.ground[1], sky.ground[2]);
    gl.uniform3f(this.tu.uCloudColor, sky.cloudColor[0], sky.cloudColor[1], sky.cloudColor[2]);
    gl.uniform1f(this.tu.uCloudCover, sky.cloudCover);
    gl.uniform1f(this.tu.uCloudScale, sky.cloudScale);
    gl.uniform1f(this.tu.uSkyGlow, sky.glow);
    gl.uniform1f(this.tu.uStars, sky.stars);

    const g = state.ground;
    gl.uniform3f(this.tu.uGroundA, g.colorA[0], g.colorA[1], g.colorA[2]);
    gl.uniform3f(this.tu.uGroundB, g.colorB[0], g.colorB[1], g.colorB[2]);
    gl.uniform1f(this.tu.uGroundRough, g.roughness);
    gl.uniform1f(this.tu.uGroundMirror, g.mirror);
    gl.uniform1f(this.tu.uGroundScale, g.scale);
    gl.uniform1f(this.tu.uFog, g.fog);

    gl.uniform1i(this.tu.uSphereCount, Math.min(state.sphereCount, MAX_SPHERES));
    gl.uniform4fv(this.tu['uSpherePos[0]'], state.spherePos);
    gl.uniform4fv(this.tu['uSphereAlbedo[0]'], state.sphereAlbedo);
    gl.uniform4fv(this.tu['uSphereMat[0]'], state.sphereMat);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.lastTarget = write;
    this.sampleIndex += 1;
  }

  /** Tone maps the accumulated image onto the visible canvas. */
  present(exposure) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);

    if (!this.lastTarget) {
      gl.clearColor(0.035, 0.043, 0.06, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    gl.useProgram(this.displayProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.lastTarget.tex);
    gl.uniform1i(this.du.uAccum, 0);
    gl.uniform1f(this.du.uExposure, exposure);
    gl.uniform1f(this.du.uFrame, this.sampleIndex);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
