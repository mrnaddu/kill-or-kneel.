import * as THREE from 'three';

type Rgb = readonly [number, number, number];

/** Everything that makes one place look different from another. The ring, its gates and the pens stay. */
export interface MapLook {
  id: string; name: string; desc: string;
  /** Haze at the horizon; distant scenery fades to it. */
  haze: number; fog: [near: number, far: number];
  sun: number; sunPower: number;
  /** Light from the whole sky: its colour from above and below, its strength, and how strong reflections are. */
  above: number; below: number; skyPower: number; ambient: number;
  exposure: number;
  sky: { low: Rgb; high: Rgb; pale: Rgb; dark: Rgb; glow: Rgb; ground: Rgb; bounce: number; cover: number; stars: number };
  /** Sunbeams in the haze, and the glow round fires. */
  beams: Rgb; fireGlow: number;
  torch: number; torchReach: number;
  /** Daylight at the mouth of the pen. */
  daylight: number;
  earth: 'mud' | 'snow' | 'sand';
  puddles: number;
  snow: number;
  /** Lamps lit in the houses, and fires round the ring. */
  lamps: number;
  stone: boolean;
  dust: Rgb;
}

const village: MapLook = {
  id: 'village', name: 'Village', desc: 'Mud and puddles under a grey sky.',
  haze: 0x9d978b, fog: [22, 105], sun: 0xffdeb3, sunPower: 2.2, above: 0xb8c8d8, below: 0x4f412e, skyPower: 0.3, ambient: 0.95, exposure: 1.05,
  sky: { low: [0.36, 0.43, 0.5], high: [0.17, 0.24, 0.33], pale: [0.62, 0.61, 0.6], dark: [0.17, 0.18, 0.2], glow: [1, 0.86, 0.66], ground: [0.1, 0.082, 0.06], bounce: 1, cover: 0, stars: 0 },
  beams: [0.4, 0.372, 0.332], fireGlow: 0.016, torch: 3.8, torchReach: 11, daylight: 1,
  earth: 'mud', puddles: 1, snow: 0, lamps: 0, stone: false, dust: [0.29, 0.225, 0.15],
};

export const MAPS: MapLook[] = [
  village,
  {
    ...village, id: 'snow', name: 'Snowfield', desc: 'Snow still falling, and the far side lost in haze.',
    haze: 0xaab2ba, fog: [14, 78], sun: 0xf3e9dc, sunPower: 1.25, above: 0xc6d4e4, below: 0x8d949c, skyPower: 0.3, ambient: 0.85, exposure: 0.92,
    sky: { low: [0.5, 0.55, 0.6], high: [0.33, 0.38, 0.45], pale: [0.66, 0.68, 0.7], dark: [0.33, 0.35, 0.38], glow: [0.8, 0.76, 0.7], ground: [0.4, 0.42, 0.45], bounce: 1, cover: 0.12, stars: 0 },
    beams: [0.3, 0.31, 0.32], daylight: 1.1, earth: 'snow', puddles: 0.8, snow: 1, dust: [0.62, 0.66, 0.71],
  },
  {
    ...village, id: 'night', name: 'Torchlight', desc: 'Fires round the ring, and dark beyond them.',
    haze: 0x10151e, fog: [14, 90], sun: 0x9db8e6, sunPower: 1.1, above: 0x3a4c6c, below: 0x241b15, skyPower: 0.5, ambient: 1.5, exposure: 1.35,
    sky: { low: [0.028, 0.038, 0.058], high: [0.01, 0.015, 0.03], pale: [0.075, 0.088, 0.115], dark: [0.012, 0.015, 0.022], glow: [0.16, 0.2, 0.28], ground: [0.012, 0.011, 0.01], bounce: 0.09, cover: -0.05, stars: 1 },
    beams: [0.05, 0.065, 0.095], fireGlow: 0.03, torch: 30, torchReach: 30, daylight: 0.12, lamps: 1, dust: [0.13, 0.1, 0.075],
  },
  {
    ...village, id: 'arena', name: 'Colosseum', desc: 'Dry sand, hard sun and full stands.',
    haze: 0xb9a482, fog: [40, 190], sun: 0xffdca4, sunPower: 3.6, above: 0x9dbbe0, below: 0x7a5c3a, skyPower: 0.2, ambient: 0.5, exposure: 0.84,
    sky: { low: [0.5, 0.58, 0.64], high: [0.1, 0.23, 0.48], pale: [0.85, 0.83, 0.8], dark: [0.42, 0.42, 0.44], glow: [1.3, 1.08, 0.75], ground: [0.3, 0.23, 0.15], bounce: 1, cover: -0.36, stars: 0 },
    beams: [0.2, 0.17, 0.12], torch: 2.2, earth: 'sand', puddles: 0, stone: true, dust: [0.5, 0.39, 0.25],
  },
];

/** How much snow lies on things, 0 to 1. */
const SNOW = { value: 0 };
export const setSnow = (much: number) => { SNOW.value = much; };

/** Let snow settle on whatever faces the sky, though not under the roofs of the pens. */
export function snowy<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.onBeforeCompile = (s) => {
    s.uniforms.snow = SNOW;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float snow;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (snow > 0.0) {
          vec3 spot = cameraPosition - vViewPosition * mat3(viewMatrix);
          float roofed = step(abs(spot.x), 3.95) * step(11.7, abs(spot.z)) * step(spot.y, 3.84 - abs(spot.x) * 0.3125);
          float lies = snow * (1.0 - roofed) * smoothstep(0.3, 0.6, dot(nonPerturbedNormal, viewMatrix[1].xyz) + 0.25 * (dot(diffuseColor.rgb, vec3(1.0)) - 0.4));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.6, 0.65), lies);
        }`);
  };
  return m;
}
