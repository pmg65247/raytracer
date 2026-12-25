// Scene presets and small colour helpers. Colours are stored as sRGB hex for
// the UI and converted to linear light before they reach the shader.

export const PRESETS = [
  {
    id: 'sunset',
    name: 'Sunset Suite',
    short: 'Sunset',
    blurb: 'Golden hour',
    swatch: 'linear-gradient(135deg, #132a66 0%, #ff9c66 56%, #ead9c7 100%)',
    exposure: 1.06,
    // Camera targets sit right of the still life so the control panel covers
    // open sky instead of the spheres. The clean PNG keeps that negative space.
    camera: { yaw: 0.18, pitch: 0.085, distance: 10.5, target: [1.35, 1.17, -0.2], fov: 34, aperture: 0.03 },
    sun: { azimuth: 178, elevation: 6, color: '#ffae63', radiance: 180, angularRadius: 2.7 },
    sky: {
      zenith: '#132a66', horizon: '#ff9c66', ground: '#a65f4e', cloudColor: '#ffd7c2',
      cloudCover: 0.6, cloudScale: 1.0, glow: 0.6, stars: 0,
    },
    ground: { colorA: '#ead9c7', colorB: '#a55a45', roughness: 0.22, mirror: 0.4, scale: 0.82, fog: 0.02 },
    spheres: [
      { name: 'Cobalt glaze', color: '#3477d4', roughness: 0.07, mirror: 0.55, glass: false, ior: 1.5, position: [-2.3, 1.22, 0.1], radius: 1.22 },
      { name: 'Liquid chrome', color: '#f0eee9', roughness: 0.0, mirror: 1.0, glass: false, ior: 1.5, position: [0.2, 0.92, -0.8], radius: 0.92 },
      { name: 'Amber glass', color: '#ffd08a', roughness: 0.0, mirror: 0.0, glass: true, ior: 1.5, position: [2.0, 0.78, 0.55], radius: 0.78 },
      { name: 'Coral clay', color: '#e4765c', roughness: 0.85, mirror: 0.0, glass: false, ior: 1.5, position: [-0.55, 0.5, 1.55], radius: 0.5 },
      { name: 'Brass orb', color: '#e6aa45', roughness: 0.06, mirror: 0.96, glass: false, ior: 1.5, position: [2.95, 0.4, -1.35], radius: 0.4 },
    ],
  },
  {
    id: 'museum',
    name: 'Museum Morning',
    short: 'Museum',
    blurb: 'Cool daylight',
    swatch: 'linear-gradient(135deg, #0b4fa8 0%, #ffd0a0 58%, #5f8278 100%)',
    exposure: 0.86,
    camera: { yaw: -0.26, pitch: 0.12, distance: 10.6, target: [1.2, 1.2, 0.37], fov: 33, aperture: 0.02 },
    sun: { azimuth: 128, elevation: 34, color: '#fff0da', radiance: 250, angularRadius: 2.2 },
    sky: {
      zenith: '#0b4fa8', horizon: '#ffd0a0', ground: '#cdb090', cloudColor: '#fff8ee',
      cloudCover: 0.62, cloudScale: 1.2, glow: 0.4, stars: 0,
    },
    ground: { colorA: '#f0e4d4', colorB: '#5f8278', roughness: 0.2, mirror: 0.42, scale: 0.72, fog: 0.012 },
    spheres: [
      { name: 'Vermilion gloss', color: '#d44a32', roughness: 0.08, mirror: 0.45, glass: false, ior: 1.5, position: [-2.15, 1.28, 0.1], radius: 1.28 },
      { name: 'Brushed gold', color: '#f7bd4d', roughness: 0.2, mirror: 1.0, glass: false, ior: 1.5, position: [0.3, 0.98, -0.65], radius: 0.98 },
      { name: 'Sea glass', color: '#93d9d2', roughness: 0.0, mirror: 0.0, glass: true, ior: 1.45, position: [2.05, 0.72, 0.5], radius: 0.72 },
      { name: 'Ink matte', color: '#1b2a3c', roughness: 1.0, mirror: 0.0, glass: false, ior: 1.5, position: [-0.5, 0.48, 1.5], radius: 0.48 },
      { name: 'Porcelain', color: '#f7f3ec', roughness: 0.18, mirror: 0.24, glass: false, ior: 1.45, position: [3.25, 0.4, 0.9], radius: 0.4 },
    ],
  },
  {
    id: 'nocturne',
    name: 'Neon Nocturne',
    short: 'Nocturne',
    blurb: 'After dark',
    swatch: 'linear-gradient(135deg, #1c245c 0%, #8a5de0 60%, #22325b 100%)',
    exposure: 1.3,
    camera: { yaw: 0.22, pitch: 0.075, distance: 10.5, target: [1.27, 1.15, -0.22], fov: 34, aperture: 0.03 },
    sun: { azimuth: 181, elevation: 7, color: '#ff7088', radiance: 155, angularRadius: 2.8 },
    sky: {
      zenith: '#161d52', horizon: '#8055da', ground: '#181a42', cloudColor: '#5c4099',
      cloudCover: 0.4, cloudScale: 1.0, glow: 0.9, stars: 1.15,
    },
    ground: { colorA: '#22325b', colorB: '#0e1630', roughness: 0.15, mirror: 0.55, scale: 0.7, fog: 0.028 },
    spheres: [
      { name: 'Ion cyan', color: '#26dbe9', roughness: 0.14, mirror: 0.38, glass: false, ior: 1.5, position: [-2.25, 1.2, 0.1], radius: 1.2 },
      { name: 'Mercury', color: '#e9edff', roughness: 0.0, mirror: 1.0, glass: false, ior: 1.5, position: [0.2, 0.92, -0.75], radius: 0.92 },
      { name: 'Rose glass', color: '#ff5aa5', roughness: 0.0, mirror: 0.0, glass: true, ior: 1.52, position: [1.98, 0.77, 0.5], radius: 0.77 },
      { name: 'Ultraviolet clay', color: '#8a60ff', roughness: 0.95, mirror: 0.0, glass: false, ior: 1.5, position: [-0.52, 0.5, 1.52], radius: 0.5 },
      { name: 'Solar brass', color: '#ffb347', roughness: 0.6, mirror: 0.2, glass: false, ior: 1.5, position: [2.92, 0.42, -1.25], radius: 0.42 },
    ],
  },
];

/** Converts '#rrggbb' sRGB to a linear-light [r, g, b] triple for the shader. */
export function hexToLinear(hex) {
  let value = String(hex).replace('#', '');
  if (value.length === 3) value = value.split('').map((c) => c + c).join('');
  const n = parseInt(value, 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return channels.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
}

/** Short human label for the current material mix. */
export function materialKind(sphere) {
  if (sphere.glass) return 'Glass';
  if (sphere.mirror >= 0.85 && sphere.roughness <= 0.12) return 'Mirror';
  if (sphere.mirror >= 0.25) return sphere.roughness <= 0.32 ? 'Glossy' : 'Satin';
  if (sphere.mirror >= 0.04) return 'Satin';
  return sphere.roughness >= 0.8 ? 'Matte' : 'Diffuse';
}
