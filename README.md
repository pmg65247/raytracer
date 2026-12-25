# Raytracer

**A real path tracer, from scratch, running live in one WebGL2 fragment shader.**

No 3D library. No WebGL shading framework. No build step. No backend. One full-screen triangle, one very busy fragment shader, and a small JavaScript layer for the camera, controls and progressive accumulation.

Orbit the scene, edit glossy, mirror and glass materials, move the sun, and watch a noisy first frame settle into a clean path‑traced image.

![Sunset Suite — ray-traced still life with mirror, glossy, glass and matte spheres on a reflective checker floor](renders/sunset-suite.png)

*Sunset Suite — 1440 × 900, 160 samples per pixel, straight from the live tracer.*

## More renders

| Museum Morning | Neon Nocturne |
| --- | --- |
| ![Museum Morning — red glossy, gold mirror, sea-glass and porcelain spheres under a blue morning sky with clouds](renders/museum-morning.png) | ![Neon Nocturne — cyan, mercury, rose glass, violet clay and brass spheres under a violet night sky with stars and a pink sun](renders/neon-nocturne.png) |
| 1440 × 900, 160 samples per pixel | 1440 × 900, 160 samples per pixel |

All three images were rendered by the shader in this repository with `tools/render-demos.mjs` (a headless browser driving `index.html`), then saved directly from the WebGL canvas as PNG. They are not AI‑generated art, stock images or upscales. The only processing after tracing is the same display pass used on screen: ACES tone mapping, gamma, a slight vignette and 8‑bit dither.

## Run it

You need a browser with **WebGL2** and float render targets (`EXT_color_buffer_float`, or `EXT_color_buffer_half_float`). Recent desktop Chrome, Edge, Firefox and Safari work.

The site is pure static files. Clone it and serve the folder with any static HTTP server:

```bash
git clone https://github.com/pmg65247/raytracer.git
cd raytracer
python3 -m http.server 8080
```

Open <http://localhost:8080>.

No install or build step is needed to use the tracer. `npm run serve` runs the same Python command. Opening `index.html` directly from `file://` will not work because the app uses ES modules.

## Controls

| Action | What it does |
| --- | --- |
| **Drag** on the scene | Orbit the camera around the still life. |
| **Scroll** over the scene | Zoom in and out (clamped so the camera stays above the floor). |
| **Scene cards** | Switch between Sunset Suite, Museum Morning and Neon Nocturne. |
| **Sphere swatches** | Pick which sphere the Material section edits. |
| **Colour** | Base colour. Diffuse albedo, glossy/mirror tint, or a light tint for glass. |
| **Roughness** | `0.00` is a sharp mirror. Higher values widen the glossy reflection lobe. Disabled while Glass is on. |
| **Mirror** | Mix between diffuse (`0`) and mirror/glossy reflection (`1`). Disabled while Glass is on. |
| **Glass** | Switches the selected sphere to a dielectric (reflection + refraction) material. |
| **Refraction (IOR)** | Index of refraction for glass, from 1.00 to 2.00. Appears when Glass is on. |
| **Sun: Azimuth / Elevation** | Moves the light around the scene in degrees. This also moves the visible sun and its glow in the sky. |
| **Max samples** | Accumulation target: 64, 128, 256, 512 or 1024 samples per pixel. If the image already settled, raising it resumes from the existing average. |
| **Reset scene** | Restores the current preset's camera, materials and sun. Keeps your max‑samples setting. |
| **Save PNG** | Saves the current canvas as `raytracer-<scene>-<samples>spp.png`. |

Any camera or scene change throws away the accumulated image and starts refining again from one sample. When the camera stops moving, the picture quietly gets cleaner until it reaches the target.

## What is happening on screen

1. **One ray per pixel, per sample.** For every pixel the fragment shader builds a camera ray through a thin lens focused on the scene target. A tiny random lens offset gives a little depth of field.
2. **Find the nearest hit.** The ray is tested against up to six spheres and the infinite floor plane. A sphere hit gives its surface normal; the floor normal is always straight up.
3. **Choose how the light interacts with the surface.**
   - **Glass:** split, using Fresnel probability, into a reflected ray or a refracted ray (Snell's law). Rays leaving glass toward air can totally internally reflect.
   - **Mirror / glossy:** reflect the ray, optionally inside a cone around the mirror direction. Roughness controls the cone width. The reflection is tinted by the base colour and Fresnel.
   - **Diffuse:** send a shadow ray toward a random point on the sun's disc for soft direct light, then bounce in a random cosine‑weighted direction to pick up indirect light from the sky, the floor and other spheres.
4. **Keep bouncing.** Each bounce multiplies the path's weight by the surface colour/Fresnel term. After two bounces, faint paths are ended early by Russian roulette. Paths stop after at most nine bounces.
5. **Add the sky.** A ray that escapes adds the procedural sky: a horizon‑to‑zenith gradient, a warm halo and a visible sun disc, depth‑shaded noise clouds, and sparse stars in the night preset. The sun disc is only shown after mirror/glass bounces, because diffuse bounces already counted sunlight with their shadow ray.
6. **Average samples.** Each pass is a new Monte Carlo estimate. The renderer stores a running mean in a floating‑point texture; noise falls roughly as `1 / sqrt(N)`.
7. **Tone map and show.** The accumulated linear image is exposed, passed through an ACES filmic curve, gamma encoded and drawn to the canvas. While you drag, each animation frame adds one sample; after the target is reached the canvas stays still.

The four main costs per sample are: intersecting the spheres, tracing shadow rays, bouncing the path, and evaluating the procedural sky. There is no separate G‑buffer, no shadow map and no rasterised geometry.

## The math

### Camera ray

For a pixel with normalised device coordinates `(x, y)` in `[-1, 1]`:

```
aspect   = width / height
t        = tan(fov / 2)
forward  = normalize(target - eye)
right    = normalize(cross(forward, up))
up'      = cross(right, forward)
p_focus  = eye + forward * focusDistance
           + right * (x * aspect * t * focusDistance)
           + up'   * (y * t * focusDistance)
origin   = eye + right * lensX + up' * lensY      (lensX² + lensY² <= aperture²)
dir      = normalize(p_focus - origin)
```

The lens samples are uniform on a disc: `r = aperture * sqrt(u1)`, angle `2π u2`. `focusDistance` is the distance from the camera to its orbit target.

### Ray–sphere intersection

A sphere has centre `c` and radius `r`. With `o = origin - c`, the surface equation `|o + t d|² = r²` and `|d| = 1` gives

```
b  = dot(o, d)
c0 = dot(o, o) - r²
Δ  = b² - c0
t  = -b - sqrt(Δ)      (or -b + sqrt(Δ) when the first root is behind the ray)
```

The smaller positive root above a small epsilon (`0.0015`) is kept if it is closer than the current nearest hit. The normal is `normalize(hit - c)`. For the floor plane `y = 0`, `t = -origin.y / dir.y` when `dir.y < 0`.

### Diffuse surfaces and cosine sampling

A Lambertian surface has BRDF `albedo / π`. Indirect directions are sampled proportionally to `cos θ` over the hemisphere:

```
u1, u2    ~ Uniform(0, 1)
r          = sqrt(u1),  φ = 2π u2
dir        = tangent * (r cos φ) + bitangent * (r sin φ) + normal * sqrt(1 - u1)
pdf        = cos θ / π
throughput *= albedo
```

Because the pdf matches the cosine factor, the `cos θ` terms cancel in the Monte Carlo estimator.

### Soft sun shadows: next‑event estimation

The sun is a spherical cap of angular radius `α` around `sunDir`. Its solid angle is

```
Ω = 2π (1 - cos α)
```

For every diffuse hit, a direction `L` is sampled uniformly inside that cap and one shadow ray is traced toward it:

```
if not occluded:
    L_o += throughput * (albedo / π) * sunColour * sunRadiance * max(dot(n, L), 0) * Ω
```

The `1/Ω` in the sampling pdf cancels against `Ω`, leaving the expression above. Sampling the cap instead of a single direction is what produces the soft penumbra around every shadow. Glass spheres currently block these shadow rays, so they do not focus sunlight into caustics.

### Mirror and glossy reflections

The mirror direction is

```
R = reflect(d, n) = d - 2 dot(d, n) n
```

For roughness above zero, the reflection is sampled from a power‑cosine lobe around `R`:

```
alpha = 0.012 + 0.58 * roughness^1.5
n_exp = clamp(2 / alpha² - 2, 1, 14000)
cos θ = u1^(1 / (n_exp + 1))
```

This is a normalised Phong‑style reflection lobe rather than a GGX microfacet model. Since the sampled lobe is normalised, its pdf cancels against the specular BRDF and the throughput weight reduces to a Fresnel‑tinted colour:

```
F0       = baseColour
Fresnel  = F0 + (1 - F0) * (1 - dot(V, n))^5
throughput *= Fresnel
```

### Glass: reflection, refraction and Fresnel

For a surface with index of refraction `η_ior`, light arriving from outside uses `η = 1 / η_ior`; light leaving glass uses `η = η_ior`. The refraction direction is the standard vector form of Snell's law:

```
k      = 1 - η² (1 - cos²θ_i)
refr   = η d + (η cosθ_i - sqrt(k)) n     if k >= 0
```

If `k < 0`, the ray is totally internally reflected. The choice between reflection and refraction is made with the Fresnel probability

```
F0 = ((1 - η_ior) / (1 + η_ior))²
F  = F0 + (1 - F0) (1 - cosθ_i)^5
```

Reflect with probability `F`, refract otherwise. Because the branch is chosen with probability `F` (or `1 - F`), the throughput is not multiplied by `F` again. A small amount of the chosen colour (`mix(1, baseColour, 0.42)`) is absorbed at each glass crossing to give tinted glass. This is an artistic absorption approximation, not a full Beer–Lambert volume.

### Sky

The base sky is a gradient with a narrow warm horizon band:

```
colour = mix(zenith, horizon, exp(-22 * max(dir.y, 0)))
```

On top of that: three sun halos (`cos^k` lobes), a sun disc, and clouds. Cloud density comes from five‑octave value noise, domain‑warped by another low‑frequency noise, projected onto a plane:

```
uv      = dir.xz / (dir.y + 0.24) * cloudScale + offset
density = fbm(uv + 0.32 * fbm(0.55 uv + offset2))
cover   = smoothstep(1.08 - cloudCover, 1.25 - cloudCover, density)
```

Clouds fade out near the horizon, become brighter where the ray points closer to the sun, and get brighter cores. The visible sun disc uses the same angular radius `α` as the shadow rays, with a fixed display gain and a hotter core. Direct lighting still uses the full `sunRadiance`; this keeps the sun disc from clipping to flat white.

### Progressive accumulation

Each float texture texel stores the mean of every sample so far:

```
A_0 = s_0
A_n = (A_(n-1) * n + s_n) / (n + 1)
```

Two RGBA32F textures (RGBA16F if only half‑float render targets are available) are ping‑ponged: one is read, the other is written. The display pass never feeds back into the estimate. A per‑pixel PCG hash seeded with pixel coordinates and sample index supplies all random numbers, so no noise textures are needed.

### Path termination

After two bounces, Russian roulette removes faint paths without biasing the result:

```
q = clamp(max(throughput.r, throughput.g, throughput.b), 0.05, 0.95)
if random() > q: stop
else: throughput /= q
```

Single‑sample colours are clamped to `32` to limit fireflies, and the path loop stops at nine bounces. Paths through glass can spend several of those bounces entering and leaving the sphere.

### Tone mapping

Linear accumulated colour is exposed, then passed through the ACES filmic fit:

```
x' = clamp((x (2.51 x + 0.03)) / (x (2.43 x + 0.59) + 0.14), 0, 1)
```

followed by `pow(x', 1/2.2)`, a gentle vignette (`1 - 0.32 * |uv - 0.5|²`) and a sub‑LSB dither before 8‑bit output. The exposure is chosen per scene (for example 1.06 for Sunset Suite, 0.86 for Museum Morning, 1.30 for Neon Nocturne).

## Project layout

```
.
├── index.html                 page shell, panel and overlays
├── style.css                  studio UI styling
├── src/
│   ├── app.js                 camera, controls, progressive loop, PNG save, automation hook
│   ├── scenes.js              three presets, colour conversion, material labels
│   ├── renderer.js            WebGL2 setup, shader programs, float ping-pong targets
│   └── shaders.js             GLSL: path tracer, sky, display pass
├── tools/
│   └── render-demos.mjs       headless renderer for the README gallery
├── renders/
│   ├── sunset-suite.png
│   ├── museum-morning.png
│   └── neon-nocturne.png
├── package.json               only a static-server alias and the demo-render script
├── LICENSE                    MIT
└── README.md
```

## Performance notes

- The internal resolution follows the window, capped at 1.5× device pixel ratio and about 1.6 million pixels. A 1440 × 900 window at pixel ratio 1 traces 1.30 million pixels per sample.
- Each animation frame adds one sample per pixel while the camera is still. The default target is 256 samples; use 64 or 128 on slower integrated GPUs. You can keep orbiting while it refines, but each camera change restarts the average.
- The README renders were produced in headless Chromium using its software GL backend, which is much slower than a physical GPU. That is why the demo script steps the tracer directly in small batches instead of depending on animation frames.
- The program needs float render targets. If they are missing, the page shows an explanatory message instead of a blank canvas.

## Regenerate the gallery

The demo script is a development tool, not part of the site. It needs Node.js 20 or newer, and downloads a headless Chromium on first setup.

```bash
npm install
npx playwright install chromium
npm run render-demos
```

It serves the folder locally, opens each preset at 1440 × 900, steps the live engine until it reaches 160 samples per pixel, and writes the three PNGs into `renders/`. For a cleaner set:

```bash
RAYTRACER_SAMPLES=512 npm run render-demos
```

The same command runs in the **Render gallery** workflow under the repository's Actions tab (manual `workflow_dispatch`), which commits the fresh PNGs back to `main`.

## Honest limits

- This is a small, art‑directed path tracer, not a physically exact renderer. Glossy lobes are Phong‑style, glass absorption is a tint approximation, and sunlight through glass does not create focused caustics.
- There is one sun and one procedural sky environment. There are no mesh objects, textures, normal maps or area lights other than the sun disc.
- The floor is an infinite checker plane with a gentle exponential fade into the horizon; it is not editable in the panel.
- Spheres cannot be moved in the UI, and there are at most six of them per scene.
- WebGL2 with float colour attachments is required. WebGL1 and pure CPU fallbacks are not implemented.
- Safari and some mobile GPUs may need a recent OS version for `EXT_color_buffer_float`; half‑float render targets are used automatically when available.

## License

MIT © 2026 Pushpit Maggo. See [LICENSE](LICENSE).
