// GLSL ES 3.00 sources for the ray tracer. There is no geometry pipeline:
// one full-screen triangle draws every pixel, and the fragment shader does
// all of the ray tracing itself.

export const VERTEX_SHADER = `#version 300 es
out vec2 vUv;

void main() {
  // A single triangle that covers the whole clip space: (-1,-1), (3,-1), (-1,3).
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const PATHTRACE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

out vec4 fragColor;

// Previous accumulated frame (float texture, one texel per pixel).
uniform sampler2D uPrev;
uniform vec2 uResolution;
uniform int uSampleIndex;
uniform uint uSeedOffset;

// Camera.
uniform vec3 uCamPos;
uniform vec3 uCamTarget;
uniform float uFov;
uniform float uAperture;

// Sun.
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunRadiance;
uniform float uSunAngle;

// Sky.
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyGround;
uniform vec3 uCloudColor;
uniform float uCloudCover;
uniform float uCloudScale;
uniform float uSkyGlow;
uniform float uStars;

// Ground plane.
uniform vec3 uGroundA;
uniform vec3 uGroundB;
uniform float uGroundRough;
uniform float uGroundMirror;
uniform float uGroundScale;
uniform float uFog;

// Spheres. A single material slot is a vec4, split over three arrays:
//   uSpherePos    = (centre.xyz, radius)
//   uSphereAlbedo = (linear rgb, roughness)
//   uSphereMat    = (mirror amount, glass flag, IOR, unused)
uniform int uSphereCount;
uniform vec4 uSpherePos[6];
uniform vec4 uSphereAlbedo[6];
uniform vec4 uSphereMat[6];

const int MAX_SPHERES = 6;
const int MAX_DEPTH = 9;
const int GROUND_ID = 1000;
const float PI = 3.141592653589793;
const float INV_PI = 0.318309886183791;
const float TMIN = 0.0015;
const float INF = 1.0e20;

struct Hit {
  float t;
  vec3 p;
  vec3 n;
  int id;
};

// ---------------------------------------------------------------------------
// Random numbers: a small PCG-style generator, re-seeded for every pixel and
// every sample, so the GPU needs no noise textures.
// ---------------------------------------------------------------------------
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float rnd(inout uint seed) {
  seed = pcg(seed);
  return float(seed) * (1.0 / 4294967296.0);
}

// ---------------------------------------------------------------------------
// Intersections.
// ---------------------------------------------------------------------------

// Ray / sphere: |ro + t*rd - c|^2 = r^2 becomes t^2 + 2*b*t + c = 0 after
// rd is normalised, with b = dot(oc, rd) and c = dot(oc, oc) - r^2.
bool intersectScene(vec3 ro, vec3 rd, out Hit hit) {
  float best = INF;
  int id = -1;

  for (int i = 0; i < uSphereCount; i++) {
    vec4 sp = uSpherePos[i];
    vec3 oc = ro - sp.xyz;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - sp.w * sp.w;
    float disc = b * b - c;
    if (disc > 0.0) {
      float s = sqrt(disc);
      float t = -b - s;
      if (t < TMIN) t = -b + s; // inside the sphere: take the exit point
      if (t > TMIN && t < best) {
        best = t;
        id = i;
      }
    }
  }

  // Ground plane y = 0.
  if (rd.y < -1.0e-5) {
    float t = -ro.y / rd.y;
    if (t > TMIN && t < best) {
      best = t;
      id = GROUND_ID;
    }
  }

  if (id < 0) {
    hit.t = INF;
    hit.p = vec3(0.0);
    hit.n = vec3(0.0);
    hit.id = -1;
    return false;
  }

  hit.t = best;
  hit.p = ro + rd * best;
  hit.id = id;
  if (id == GROUND_ID) {
    hit.n = vec3(0.0, 1.0, 0.0);
  } else {
    hit.n = normalize(hit.p - uSpherePos[id].xyz);
  }
  return true;
}

// Shadow rays only test spheres: the sun is above the horizon, so the ground
// can never sit between a surface point and the sun.
bool sunOccluded(vec3 origin, vec3 dir) {
  for (int i = 0; i < uSphereCount; i++) {
    vec4 sp = uSpherePos[i];
    vec3 oc = origin - sp.xyz;
    float b = dot(oc, dir);
    float c = dot(oc, oc) - sp.w * sp.w;
    float disc = b * b - c;
    if (disc > 0.0) {
      float s = sqrt(disc);
      float t = -b - s;
      if (t < TMIN) t = -b + s;
      if (t > TMIN) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Sky: gradient, sun glow, a soft sun disc, drifting noise clouds and stars.
// ---------------------------------------------------------------------------
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    sum += amp * vnoise(p);
    p = rot * p + vec2(1.7, 9.2);
    amp *= 0.5;
  }
  return sum;
}

// withSun = true lets the bright sun disc appear. Diffuse bounces call sky
// with false because direct sunlight is already added by next-event
// estimation, which avoids counting the sun twice.
vec3 skyColor(vec3 d, bool withSun) {
  float h = max(d.y, 0.0);
  // A steep falloff keeps deep colour overhead and warmth near the horizon.
  vec3 col = mix(uSkyZenith, uSkyHorizon, exp(-h * 22.0));
  col = mix(col, uSkyGround, smoothstep(0.0, -0.22, d.y));

  // Three sun halos: a wide warm wash, a tighter glow and a bright rim.
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * uSkyGlow * (0.06 * pow(sd, 4.0) + 0.42 * pow(sd, 28.0) + 0.85 * pow(sd, 160.0));

  // Clouds live on a plane above the scene: project the ray onto it, warp
  // the lookup a little for billowy edges, and light them by sun proximity.
  if (d.y > 0.006) {
    vec2 cuv = d.xz / (d.y + 0.24) * uCloudScale + vec2(4.1, 1.7);
    float n = fbm(cuv + 0.32 * fbm(cuv * 0.55 + vec2(3.1, 8.4)));
    float cover = smoothstep(1.08 - uCloudCover, 1.25 - uCloudCover, n);
    cover *= smoothstep(0.012, 0.19, d.y);
    vec3 coolCloud = uCloudColor * 0.82;
    vec3 warmCloud = uCloudColor + uSunColor * uSkyGlow * (0.10 + 0.85 * pow(sd, 3.0));
    vec3 cloudCol = mix(coolCloud, warmCloud, clamp(0.25 + 0.75 * sd, 0.0, 1.0));
    cloudCol *= 0.78 + 0.34 * smoothstep(0.45, 0.90, n); // bright cores, softly shaded edges
    col = mix(col, cloudCol, cover * 0.88);
  }

  // Sparse stars, used by the night preset.
  if (uStars > 0.001 && d.y > 0.02) {
    vec2 sp = vec2(atan(d.z, d.x) * 1.35, asin(clamp(d.y, -1.0, 1.0))) * 52.0;
    vec2 sc = floor(sp);
    vec2 sf = fract(sp) - 0.5;
    float h1 = hash21(sc + vec2(0.37, 0.71));
    vec2 off = (vec2(hash21(sc + vec2(7.1, 2.3)), hash21(sc + vec2(13.7, 5.9))) - 0.5) * 0.62;
    float star = smoothstep(0.085, 0.0, length(sf - off)) * step(0.88, h1);
    col += vec3(0.78, 0.86, 1.0) * star * uStars
         * (0.3 + 0.7 * hash21(sc + vec2(23.3, 11.1)))
         * smoothstep(0.02, 0.18, d.y);
  }

  if (withSun) {
    // cos(angle) is larger closer to the sun, so smoothstep(cos(outer), cos(inner)).
    // The visible disc gets a fixed display gain: uSunRadiance is tuned for
    // direct lighting, and would otherwise clip the disc to flat white. The
    // core is hotter than the rim, so the sun keeps a warm edge.
    float ca = dot(d, uSunDir);
    float disc = smoothstep(cos(uSunAngle), cos(uSunAngle * 0.88), ca);
    float core = smoothstep(cos(uSunAngle * 0.72), cos(uSunAngle * 0.22), ca);
    col += uSunColor * (1.25 + 1.75 * core) * disc;
  }

  return max(col, vec3(0.0));
}

// ---------------------------------------------------------------------------
// Sampling helpers. Each builds an orthonormal basis around a direction.
// ---------------------------------------------------------------------------
void basis(vec3 w, out vec3 u, out vec3 v) {
  vec3 a = abs(w.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  u = normalize(cross(a, w));
  v = cross(w, u);
}

// Cosine-weighted hemisphere sample about normal n.
vec3 sampleCosine(vec3 n, inout uint seed) {
  float u1 = rnd(seed);
  float u2 = rnd(seed);
  float r = sqrt(u1);
  float phi = 2.0 * PI * u2;
  vec3 u, v;
  basis(n, u, v);
  return normalize(u * (r * cos(phi)) + v * (r * sin(phi)) + n * sqrt(max(0.0, 1.0 - u1)));
}

// cos(theta)^n lobe about an axis. Larger n = tighter glossy highlight.
vec3 sampleCone(vec3 dir, float n, inout uint seed) {
  float u1 = rnd(seed);
  float u2 = rnd(seed);
  float cosT = pow(u1, 1.0 / (n + 1.0));
  float sinT = sqrt(max(0.0, 1.0 - cosT * cosT));
  float phi = 2.0 * PI * u2;
  vec3 w = normalize(dir);
  vec3 u, v;
  basis(w, u, v);
  return normalize(w * cosT + u * (sinT * cos(phi)) + v * (sinT * sin(phi)));
}

// Uniform direction inside the sun's spherical cap, for soft-shadow rays.
vec3 sampleSun(inout uint seed) {
  float cosMax = cos(uSunAngle);
  float cosT = mix(cosMax, 1.0, rnd(seed));
  float sinT = sqrt(max(0.0, 1.0 - cosT * cosT));
  float phi = 2.0 * PI * rnd(seed);
  vec3 u, v;
  basis(uSunDir, u, v);
  return normalize(uSunDir * cosT + u * (sinT * cos(phi)) + v * (sinT * sin(phi)));
}

// ---------------------------------------------------------------------------
// Path tracer: follow one light path from the camera, one vertex at a time.
// ---------------------------------------------------------------------------
vec3 trace(vec3 ro, vec3 rd, inout uint seed) {
  vec3 radiance = vec3(0.0);
  vec3 throughput = vec3(1.0);
  bool lastSpecular = true; // a camera ray counts as specular
  float sunOmega = 2.0 * PI * (1.0 - cos(uSunAngle));
  vec3 sunLi = uSunColor * uSunRadiance;

  for (int depth = 0; depth < MAX_DEPTH; depth++) {
    Hit hit;
    if (!intersectScene(ro, rd, hit)) {
      radiance += throughput * skyColor(rd, lastSpecular);
      break;
    }

    vec3 p = hit.p;
    vec3 n = hit.n;
    vec3 V = -rd;
    int id = hit.id;
    bool isGround = (id == GROUND_ID);

    vec3 albedo;
    float roughness, mirror, glass, ior;

    if (isGround) {
      vec2 gq = p.xz * uGroundScale;
      float checker = mod(floor(gq.x) + floor(gq.y), 2.0);
      albedo = mix(uGroundA, uGroundB, checker);
      roughness = uGroundRough;
      mirror = uGroundMirror;
      glass = 0.0;
      ior = 1.5;

      // Aerial perspective: far floor dissolves gently into the horizon.
      float fog = 1.0 - exp(-hit.t * uFog);
      if (fog > 0.002) {
        vec3 hdir = normalize(vec3(rd.x, 0.035, rd.z));
        radiance += throughput * fog * skyColor(hdir, false);
        throughput *= (1.0 - fog);
      }
    } else {
      vec4 a = uSphereAlbedo[id];
      vec4 m = uSphereMat[id];
      albedo = a.rgb;
      roughness = a.w;
      mirror = m.x;
      glass = m.y;
      ior = m.z;
    }

    if (max(throughput.r, max(throughput.g, throughput.b)) < 1.0e-4) break;

    // ---- Glass: Fresnel-weighted choice between reflection and refraction.
    if (glass > 0.5) {
      bool front = dot(rd, n) < 0.0;
      vec3 nf = front ? n : -n;
      float eta = front ? (1.0 / ior) : ior;
      float cosI = clamp(dot(-rd, nf), 0.0, 1.0);
      float f0 = (1.0 - ior) / (1.0 + ior);
      f0 *= f0;
      float F = f0 + (1.0 - f0) * pow(1.0 - cosI, 5.0);

      // A little of the chosen colour is absorbed per glass crossing.
      throughput *= mix(vec3(1.0), albedo, 0.42);

      if (rnd(seed) < F) {
        rd = reflect(rd, nf);
        ro = p + nf * TMIN;
      } else {
        vec3 refr = refract(rd, nf, eta);
        if (dot(refr, refr) < 0.25) {
          // Total internal reflection: refract() returns zero here.
          rd = reflect(rd, nf);
          ro = p + nf * TMIN;
        } else {
          rd = normalize(refr);
          ro = p - nf * TMIN;
        }
      }
      lastSpecular = true;
      continue;
    }

    // ---- Mirror / glossy branch. The lobe is a normalised cos^n reflection
    // distribution, so its pdf cancels against the BRDF and only Fresnel tint
    // is left in the throughput.
    if (rnd(seed) < mirror) {
      vec3 R = reflect(rd, n);
      vec3 target = R;

      if (roughness > 0.002) {
        float alpha = 0.012 + 0.58 * pow(roughness, 1.5);
        float nExp = clamp(2.0 / (alpha * alpha) - 2.0, 1.0, 14000.0);
        for (int k = 0; k < 3; k++) {
          vec3 c = sampleCone(R, nExp, seed);
          if (dot(c, n) > 0.0) {
            target = c;
            break;
          }
        }
      }

      vec3 F0 = albedo;
      float fres = pow(1.0 - clamp(dot(V, n), 0.0, 1.0), 5.0);
      throughput *= F0 + (vec3(1.0) - F0) * fres;

      ro = p + n * TMIN;
      rd = target;
      lastSpecular = true;
      continue;
    }

    // ---- Diffuse branch: next-event estimation toward the sun, then a
    // cosine-weighted bounce for indirect light and sky reflections.
    vec3 Ld = sampleSun(seed);
    float ndl = max(dot(n, Ld), 0.0);
    if (ndl > 0.0) {
      vec3 so = p + n * TMIN;
      if (!sunOccluded(so, Ld)) {
        // f = albedo/pi, Li = sun colour * radiance, pdf = 1/omega.
        radiance += throughput * albedo * INV_PI * sunLi * ndl * sunOmega;
      }
    }

    ro = p + n * TMIN;
    rd = sampleCosine(n, seed);
    throughput *= albedo;
    lastSpecular = false;

    // Russian roulette: drop faint paths and boost the survivors so the
    // average stays unbiased.
    if (depth >= 2) {
      float q = clamp(max(throughput.r, max(throughput.g, throughput.b)), 0.05, 0.95);
      if (rnd(seed) > q) break;
      throughput /= q;
    }
  }

  return radiance;
}

void main() {
  uint seed = uint(gl_FragCoord.x) * 1973u
            + uint(gl_FragCoord.y) * 9277u
            + (uSeedOffset + uint(uSampleIndex)) * 26699u + 1u;
  seed = pcg(seed);
  seed = pcg(seed ^ 0x9E3779B9u);

  // Camera basis. The camera orbits its target; rays pass through a thin lens
  // focused on the target for a little depth of field.
  vec3 forward = normalize(uCamTarget - uCamPos);
  vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, forward);

  float focusDist = length(uCamTarget - uCamPos);
  vec2 ndc = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
  float aspect = uResolution.x / uResolution.y;
  float tanHalf = tan(radians(uFov * 0.5));

  vec3 focusPoint = uCamPos + forward * focusDist
                  + right * (ndc.x * aspect * tanHalf * focusDist)
                  + up * (ndc.y * tanHalf * focusDist);

  float lensR = sqrt(rnd(seed)) * uAperture;
  float lensA = 2.0 * PI * rnd(seed);
  vec3 ro = uCamPos + right * (lensR * cos(lensA)) + up * (lensR * sin(lensA));
  vec3 rd = normalize(focusPoint - ro);

  vec3 sampleColor = trace(ro, rd, seed);

  // Clamp rare ultra-bright fireflies so they cannot dominate the average.
  sampleColor = clamp(sampleColor, vec3(0.0), vec3(32.0));

  // Progressive accumulation: running mean of every sample so far.
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec3 prev = texelFetch(uPrev, px, 0).rgb;
  vec3 accum = (uSampleIndex == 0)
             ? sampleColor
             : (prev * float(uSampleIndex) + sampleColor) / float(uSampleIndex + 1);

  fragColor = vec4(accum, 1.0);
}
`;

export const DISPLAY_FRAGMENT = `#version 300 es
precision highp float;

uniform sampler2D uAccum;
uniform float uExposure;
uniform float uFrame;
in vec2 vUv;
out vec4 fragColor;

// ACES filmic curve (Narkowicz fit) in linear light.
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 col = texture(uAccum, vUv).rgb * uExposure;
  col = aces(col);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));

  // Very soft vignette and a tiny ordered dither against 8-bit banding.
  vec2 q = vUv - 0.5;
  col *= 1.0 - dot(q, q) * 0.32;
  float dither = (hash12(gl_FragCoord.xy + uFrame) - 0.5) / 255.0;
  fragColor = vec4(clamp(col + dither, 0.0, 1.0), 1.0);
}
`;
