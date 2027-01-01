import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * A spectator built for being drawn by the hundred: a body in simple pieces that the graphics card bends at the waist,
 * neck, shoulders and elbows from sixteen numbers a person. Faces are drawn in the shader. Front is -Z, height 1.75 m.
 */
const Joint = { Body: 0, UpperR: 1, ForeR: 2, UpperL: 3, ForeL: 4, Head: 5, Held: 6 } as const;
const Paint = { Cloth: 0, Skin: 1, Second: 2, Boots: 3, Leather: 4, Hair: 5, Wood: 6 } as const;

/** Half-widths across and front to back at a height, and how far the ring sits back or to the side. */
type Ring = [y: number, rx: number, rz: number, z?: number, x?: number];
interface Look { joint: number; paint: number; cols?: number; shade?: number; fold?: (a: number, y: number) => number; angles?: number[] }

/** A skin stretched over rings from top to bottom. */
function loft(rings: Ring[], { joint, paint, cols = 8, shade = 1, fold, angles }: Look, shape?: (p: THREE.Vector3) => void) {
  const n = angles?.length ?? cols, pos: number[] = [], part: number[] = [], idx: number[] = [], p = new THREE.Vector3();
  for (const [y, rx, rz, z = 0, x = 0] of rings) for (let j = 0; j < n; j++) {
    const a = angles?.[j] ?? (j / n) * Math.PI * 2, k = fold?.(a, y) ?? 1;
    p.set(x + Math.sin(a) * rx * k, y, z - Math.cos(a) * rz * k);
    shape?.(p);
    pos.push(p.x, p.y, p.z);
    part.push(joint, paint, shade * Math.min(1.12, Math.max(0.42, 1 + (k - 1) * 4.5))); // dark down in the folds
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + ((j + 1) % n);
    idx.push(a, b, a + n, b, b + n, a + n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const step = THREE.MathUtils.smoothstep;
const bump = (x: number, w: number) => Math.exp(-((x / w) ** 2));

const EYE_Y = 1.628;
function head() {
  // Close together at the front, where the face is.
  const half = [0.13, 0.33, 0.6, 0.95, 1.4, 1.95, 2.55], angles = [0, ...half, Math.PI, ...half.map((a) => Math.PI * 2 - a).reverse()];
  const rings = [0.118, 0.103, 0.07, 0.036, 0.018, 0.002, -0.018, -0.038, -0.047, -0.066, -0.084, -0.104, -0.114].map((dy): Ring => {
    const k = Math.sqrt(Math.max(0.0001, 1 - (dy / 0.1185) ** 2)), low = step(-dy, 0.01, 0.115);
    return [EYE_Y - 0.002 + dy, 0.077 * k ** (1 - 0.45 * low) * (1 - 0.2 * low), 0.098 * k ** (1 - 0.5 * low) * (1 - 0.12 * low), 0.006 - 0.01 * low];
  });
  const skull = loft(rings, { joint: Joint.Head, paint: Paint.Skin, angles }, (p) => {
    if (p.z > 0) return;
    const y = p.y - EYE_Y, x = Math.abs(p.x);
    p.z -= bump(x, 0.012) * 0.026 * step(y, -0.048, -0.036) * (1 - step(y, -0.036, 0.012)); // nose
    p.z += bump(x - 0.032, 0.014) * bump(y, 0.013) * 0.008; // eye sockets
    p.z -= bump(y - 0.018, 0.009) * bump(x - 0.02, 0.03) * 0.004; // brow
    p.z -= bump(y + 0.066, 0.01) * bump(x, 0.022) * 0.004; // lips
    p.z -= bump(y + 0.1, 0.014) * bump(x, 0.02) * 0.007; // chin
  });
  const ears = [-1, 1].map((s) => loft([[1.652, 0.004, 0.006, 0.012, s * 0.077], [1.642, 0.011, 0.017, 0.012, s * 0.08], [1.612, 0.009, 0.012, 0.008, s * 0.079], [1.594, 0.003, 0.004, 0.004, s * 0.074]], { joint: Joint.Head, paint: Paint.Skin, cols: 5, shade: 0.85 }));
  return [skull, ...ears, loft([[1.575, 0.05, 0.052, 0.012], [1.51, 0.05, 0.052, 0.014], [1.45, 0.066, 0.06, 0.012]], { joint: Joint.Body, paint: Paint.Skin, shade: 0.72 })];
}

/** Each arm hangs straight down from its own shoulder or elbow at the origin; the shader puts it in place. */
function arms(s: number) {
  return ([[Joint.UpperR, Joint.ForeR, 1], [Joint.UpperL, Joint.ForeL, -1]] as const).flatMap(([joint, fore, side]) => {
    const sleeve = { paint: Paint.Cloth, cols: 7 };
    return [
      loft([[0.052, 0.003, 0.003], [0.036, 0.042, 0.044], [-0.01, 0.062 * s, 0.064 * s], [-0.14, 0.055 * s, 0.058 * s], [-0.28, 0.046 * s, 0.049 * s], [-0.325, 0.004, 0.004]], { ...sleeve, joint }),
      loft([[0.036, 0.004, 0.004], [0.002, 0.045 * s, 0.049 * s], [-0.1, 0.046 * s, 0.047 * s], [-0.215, 0.043 * s, 0.042 * s], [-0.213, 0.028, 0.026]], { ...sleeve, joint: fore }),
      loft([[-0.2, 0.025, 0.021], [-0.25, 0.025, 0.02], [-0.275, 0.037, 0.019], [-0.32, 0.041, 0.017], [-0.36, 0.037, 0.014], [-0.39, 0.026, 0.01], [-0.395, 0.002, 0.002]], { joint: fore, paint: Paint.Skin, cols: 6 }),
      loft([[-0.262, 0.008, 0.009, -0.004, -side * 0.026], [-0.295, 0.013, 0.011, -0.012, -side * 0.044], [-0.33, 0.008, 0.008, -0.016, -side * 0.05]], { joint: fore, paint: Paint.Skin, cols: 4 }),
    ];
  });
}

function legs() {
  return [-1, 1].flatMap((s) => {
    const x = s * 0.088;
    return [
      loft([[0.66, 0.078, 0.085, 0, x], [0.48, 0.056, 0.062, -0.006, x], [0.34, 0.054, 0.062, 0.012, x], [0.15, 0.036, 0.041, 0.012, x]], { joint: Joint.Body, paint: Paint.Second, cols: 7, shade: 0.85 }),
      loft([[0.27, 0.053, 0.058, 0.012, x], [0.12, 0.046, 0.054, 0.008, x], [0.07, 0.046, 0.092, -0.03, x], [0.03, 0.05, 0.128, -0.055, x], [0, 0.05, 0.13, -0.056, x]], { joint: Joint.Body, paint: Paint.Boots, cols: 7 }),
    ];
  });
}

/** Cloth falls in folds from the waist. */
const folds = (count: number, from: number, to: number, deep: number, turn: number) => (a: number, y: number) =>
  1 + deep * step(from - y, 0, from - to) * (0.65 * Math.sin(a * count + turn) + 0.35 * Math.sin(a * (count - 2) + turn * 2.3));
const SHOULDERS: Ring[] = [[1.487, 0.06, 0.058, 0.012], [1.462, 0.09, 0.074, 0.01], [1.435, 0.15, 0.092, 0.006], [1.395, 0.187, 0.104, 0.004]];

export type Figure = 'tunic' | 'coat' | 'gown';
export function figure(kind: Figure): THREE.BufferGeometry {
  const cloth = { joint: Joint.Body, paint: Paint.Cloth, cols: 18 };
  let body: THREE.BufferGeometry[];
  if (kind === 'tunic') body = [
    loft([...SHOULDERS, [1.29, 0.186, 0.122], [1.16, 0.172, 0.125, -0.006], [1.05, 0.166, 0.127, -0.008], [1.0, 0.163, 0.123, -0.004], [0.93, 0.18, 0.136], [0.74, 0.2, 0.155], [0.53, 0.226, 0.182], [0.52, 0.19, 0.15]], { ...cloth, fold: folds(6, 1, 0.55, 0.13, 1) }),
    loft([[1.026, 0.166, 0.127], [1.02, 0.173, 0.134], [0.98, 0.174, 0.135], [0.974, 0.166, 0.127]], { joint: Joint.Body, paint: Paint.Leather, cols: 12 }),
    ...legs(), ...arms(1),
  ];
  else if (kind === 'coat') body = [
    loft([...SHOULDERS, [1.28, 0.196, 0.132], [1.12, 0.196, 0.142, -0.006], [0.95, 0.2, 0.15], [0.65, 0.224, 0.178], [0.3, 0.258, 0.215], [0.29, 0.22, 0.18]], { ...cloth, fold: folds(5, 1.25, 0.4, 0.1, 2) }),
    // A short cape over the shoulders.
    loft([[1.5, 0.068, 0.066, 0.012], [1.47, 0.11, 0.09, 0.01], [1.43, 0.19, 0.118, 0.006], [1.36, 0.238, 0.136, 0.004], [1.24, 0.256, 0.158, 0.004], [1.235, 0.22, 0.14, 0.004]], { ...cloth, paint: Paint.Second, fold: folds(8, 1.42, 1.24, 0.07, 0.5) }),
    ...legs(), ...arms(1.12),
  ];
  else body = [
    loft([...SHOULDERS.map(([y, x, z, b]): Ring => [y - 0.012, x * 0.9, z * 0.96, b]), [1.29, 0.166, 0.134, -0.016], [1.17, 0.143, 0.114, -0.004], [1.07, 0.138, 0.112], [0.96, 0.17, 0.138], [0.72, 0.212, 0.182], [0.38, 0.262, 0.236], [0.05, 0.318, 0.292], [0.05, 0.27, 0.25]], { ...cloth, fold: folds(7, 1.02, 0.3, 0.13, 0.6) }),
    ...arms(0.88),
  ];
  return mergeGeometries([...body, ...head()]);
}

/** A shell round the head reaching down to a different height at each angle: hair, coif or hood. */
function shell(out: number, front: number, back: number, ragged = 0, paint: number = Paint.Hair) {
  const rows = 5, rings = Array.from({ length: rows + 1 }, (_, i): Ring => [i / rows, 1, 1]);
  return loft(rings, { joint: Joint.Head, paint, cols: 14 }, (p) => {
    const a = Math.atan2(p.x, -p.z), k = step(Math.abs(a), 0.7, 1.3), u = p.y;
    const el = (THREE.MathUtils.lerp(front, back, k) + (u === 1 ? (Math.random() - 0.5) * 2 * ragged : 0)) * Math.max(u, 0.02) * (Math.PI / 180);
    const low = step(el, 1.75, 2.7), r = Math.sin(Math.min(el, 1.75)) * (1 - 0.06 * low); // hangs rather than curling in under the jaw
    p.set(Math.sin(a) * r * (0.079 + out), EYE_Y + Math.cos(el) * (0.119 + out), -Math.cos(a) * r * (0.1 + out) + 0.008);
  });
}
const crown = (rings: Ring[]) => loft(rings, { joint: Joint.Head, paint: Paint.Hair, cols: 14 });
/** What is worn on heads, in the colour of the hat (painted as hair) over the wearer's own hair (painted as cloth). */
export const HEADGEAR = {
  short: () => shell(0.012, 61, 112, 7),
  long: () => mergeGeometries([shell(0.015, 60, 160, 7), loft([[1.56, 0.06, 0.03, 0.09], [1.42, 0.075, 0.032, 0.118], [1.3, 0.045, 0.02, 0.13]], { joint: Joint.Head, paint: Paint.Hair, cols: 7 })]),
  hood: () => mergeGeometries([
    shell(0.024, 57, 140),
    loft([[1.57, 0.085, 0.09, 0.02], [1.5, 0.12, 0.105, 0.014], [1.445, 0.19, 0.122, 0.008], [1.37, 0.236, 0.14, 0.006], [1.3, 0.24, 0.146, 0.006]], { joint: Joint.Body, paint: Paint.Hair, cols: 14, fold: folds(7, 1.45, 1.3, 0.06, 1) }),
  ]),
  coif: () => shell(0.008, 56, 128),
  veil: () => mergeGeometries([shell(0.014, 54, 125), loft([[1.7, 0.09, 0.1, 0.014], [1.6, 0.1, 0.1, 0.03], [1.48, 0.13, 0.1, 0.05], [1.36, 0.17, 0.1, 0.062]], { joint: Joint.Body, paint: Paint.Hair, angles: [1.25, 1.7, 2.2, 2.7, Math.PI, 3.58, 4.08, 4.58, 5.03, 4.4, Math.PI, 1.9] })]),
  straw: () => mergeGeometries([shell(0.01, 62, 108, 6, Paint.Cloth), crown([[1.8, 0.004, 0.004, 0.006], [1.795, 0.062, 0.07, 0.006], [1.72, 0.094, 0.112, 0.006], [1.712, 0.12, 0.138, 0.004], [1.69, 0.225, 0.24, 0], [1.686, 0.222, 0.237, 0], [1.705, 0.1, 0.115, 0.006]])]),
  cap: () => mergeGeometries([shell(0.01, 62, 112, 6, Paint.Cloth), crown([[1.79, 0.004, 0.004, 0.02], [1.782, 0.075, 0.085, 0.02], [1.745, 0.104, 0.122, 0.012], [1.705, 0.094, 0.115, 0.004], [1.688, 0.092, 0.113, 0.004]])]),
};
export type Headgear = keyof typeof HEADGEAR;

/** Things in the right hand, which is at the origin. */
export const HELD = {
  /** A strip of cloth on a stick. */
  pennant: () => {
    const cols = 7, pos: number[] = [], part: number[] = [], idx: number[] = [];
    for (let j = 0; j <= cols; j++) for (const s of [1, -1]) {
      const u = j / cols;
      pos.push(0.012 + u * 0.55, 0.74 + s * 0.15 * (1 - 0.8 * u), 0);
      part.push(Joint.Held, Paint.Cloth, 1);
    }
    for (let j = 0; j < cols; j++) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2);
    const side = (flip: boolean) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('part', new THREE.Float32BufferAttribute(part, 3));
      g.setIndex(flip ? idx.slice().reverse() : idx);
      g.computeVertexNormals();
      return g;
    };
    return mergeGeometries([side(false), side(true), loft([[0.93, 0.002, 0.002], [0.92, 0.011, 0.011], [-0.28, 0.013, 0.013], [-0.285, 0.002, 0.002]], { joint: Joint.Held, paint: Paint.Wood, cols: 5 })]);
  },
  mug: () => loft([[0.075, 0.03, 0.03, -0.05], [0.08, 0.043, 0.043, -0.05], [-0.05, 0.047, 0.047, -0.05], [-0.055, 0.002, 0.002, -0.05]], { joint: Joint.Held, paint: Paint.Wood, cols: 9 }),
};

const VERTEX = /* glsl */ `
  attribute vec3 part, aCloth, aSkin, aHair;
  attribute vec4 aHR, aHL, aB, aS, aLook;
  uniform float uTime;
  varying vec3 vRest, vTint, vHair;
  varying vec4 vWho; // joint, paint, mouth, seed
  varying vec2 vMore; // beard, shade
  varying vec2 vApron; // whether, and how pale
  mat3 aboutX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
  mat3 aboutY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
  mat3 aboutZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
  // Feet stay put; the hips shift, the knees give, and the trunk bends and turns above the waist.
  void trunk(inout vec3 p, inout vec3 n) {
    float w = smoothstep(.86, 1.24, p.y), low = smoothstep(.04, .95, p.y), knee = (p.y - .5) / .22;
    mat3 m = aboutY(aB.z * w) * aboutX(-aB.w * w);
    p = vec3(0., .95, 0.) + m * (p - vec3(0., .95, 0.));
    n = m * n;
    p.x += aS.x * low;
    p.y -= aS.z * .1 * low;
    p.z -= aS.z * .15 * exp(-knee * knee) - aS.z * .05 * low;
  }
  mat3 along(vec3 up, vec3 hint) {
    up = normalize(up);
    vec3 z = normalize(hint - up * dot(hint, up));
    return mat3(cross(up, z), up, z);
  }`;
const POSE = /* glsl */ `
  vec3 crowdP = position, objectNormal = normal;
  float joint = part.x;
  if (joint < .5) trunk(crowdP, objectNormal);
  else if (joint > 4.5 && joint < 5.5) {
    vec3 neck = vec3(0., 1.5, .012), at = neck, spare = vec3(0.);
    trunk(at, spare);
    #ifdef HEADGEAR
      crowdP.y += aHL.w; // thrown in the air
    #else
      crowdP.y -= aHR.w * .017 * (1. - smoothstep(${(EYE_Y - 0.075).toFixed(3)}, ${(EYE_Y - 0.045).toFixed(3)}, position.y)) * step(position.z, .02);
    #endif
    mat3 m = aboutY(aB.x) * aboutX(-aB.y) * aboutZ(aS.w);
    crowdP = at + m * (crowdP - neck);
    objectNormal = m * objectNormal;
  } else {
    float side = joint < 2.5 || joint > 5.5 ? 1. : -1.;
    vec3 S = vec3(side * .178, 1.392, .006), H = side > 0. ? aHR.xyz : aHL.xyz, spare = vec3(0.);
    trunk(S, spare);
    trunk(H, spare);
    vec3 d = H - S;
    float D = clamp(length(d), .13, .588);
    d = normalize(d);
    float x = (.29 * .29 - .305 * .305 + D * D) / (2. * D), h = sqrt(max(0., .29 * .29 - x * x)), high = smoothstep(-.2, .5, d.y);
    vec3 pole = vec3(side * (.5 + .6 * high), -.8 + .7 * high, .5 - .25 * high);
    pole = normalize(pole - d * dot(pole, d));
    vec3 E = S + d * x + pole * h;
    H = S + d * D;
    if (joint > 5.5) {
      mat3 m = along(mix(normalize(H - E), vec3(0., 1., 0.), .55), vec3(0., .1, 1.));
      #ifdef PENNANT
        crowdP.z += sin(uTime * 9. + aLook.x * 40. - position.x * 11.) * .09 * smoothstep(0., .5, position.x);
        crowdP.y -= max(0., position.x - .02) * .22;
      #endif
      crowdP = H + m * crowdP;
      objectNormal = m * objectNormal;
    } else {
      bool upper = joint < 1.5 || (joint > 2.5 && joint < 3.5);
      if (!upper && position.y < -.3) { // fingers closing
        float fist = clamp(aHL.w, 0., 1.);
        crowdP.y = -.3 + (position.y + .3) * (1. - .72 * fist);
        crowdP.z *= 1. + 1.2 * fist;
      }
      mat3 m = upper ? along(S - E, pole) : along(E - H, pole);
      crowdP = (upper ? S : E) + m * crowdP;
      objectNormal = m * objectNormal;
    }
  }
  crowdP.y += aS.y;
  float k = part.y;
  vTint = k < .5 ? aCloth : k < 1.5 ? aSkin : k < 2.5 ? mix(vec3(.05, .036, .026), vec3(.2, .17, .125), aLook.z) : k < 3.5 ? vec3(.03, .019, .012) : k < 4.5 ? vec3(.045, .024, .012) : k < 5.5 ? aHair : vec3(.12, .075, .042);
  vRest = position;
  vHair = aHair;
  vWho = vec4(part.x, part.y, clamp(aHR.w, 0., 1.), aLook.x);
  vApron = aLook.wz;
  // What the sky does not reach: undersides, the ribs behind the arms, the legs among so many others.
  float lit = .62 + .38 * smoothstep(-.8, .5, objectNormal.y);
  if (joint < .5) lit *= (.5 + .5 * smoothstep(.1, 1.25, position.y)) * (1. - .35 * smoothstep(.12, .19, abs(position.x)) * smoothstep(.95, 1.1, position.y) * smoothstep(1.4, 1.25, position.y));
  else if (joint < 4.5) lit *= .84 + .16 * smoothstep(-.3, 0., position.y);
  vMore = vec2(aLook.y, part.z * lit);`;

const FRAGMENT = /* glsl */ `
  varying vec3 vRest, vTint, vHair;
  varying vec4 vWho;
  varying vec2 vMore, vApron;
  float speck(vec3 p) { p = fract(p * .3183 + .1) * 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float mottle(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f *= f * (3. - 2. * f);
    vec2 e = vec2(0., 1.);
    return mix(mix(mix(speck(i), speck(i + e.yxx), f.x), mix(speck(i + e.xyx), speck(i + e.yyx), f.x), f.y),
      mix(mix(speck(i + e.xxy), speck(i + e.yxy), f.x), mix(speck(i + e.xyy), speck(i + e.yyy), f.x), f.y), f.z);
  }
  float spot(vec2 p, vec2 r, float edge) { return 1. - smoothstep(-edge, edge, (length(p / r) - 1.) * r.y); }
  float ridge(float x) { return exp(-x * x); }`;
const COLOUR = /* glsl */ `
  float edge = fwidth(vRest.y) + 1e-4;
  vec3 tint = vTint * vMore.y;
  float kind = vWho.y;
  if (kind > .5 && kind < 1.5) {
    tint *= .9 + .2 * mottle(vRest * 60. + vWho.w * 30.);
    if (vWho.x > 4.5 && vRest.z < .02) {
      vec2 q = vRest.xy - vec2(0., ${EYE_Y.toFixed(3)}), e = vec2(abs(q.x) - .0305, q.y), c = vec2(abs(q.x) - .036, q.y + .034);
      float old = fract(vWho.w * 7.3), open = vWho.z, narrow = 1. - .3 * open;
      tint *= vec3(1.) + vec3(.22, -.03, -.06) * exp(-dot(c, c) * 2400.); // cheeks
      tint *= 1. - .34 * exp(-dot(e * vec2(1., 1.5), e * vec2(1., 1.5)) * 3600.); // eye sockets
      tint *= 1. - .3 * ridge((abs(q.x) - .0125) * 190.) * smoothstep(-.044, -.03, q.y) * (1. - smoothstep(-.01, .012, q.y)); // sides of the nose
      tint *= 1. + .12 * ridge(q.x * 170.) * smoothstep(-.046, -.036, q.y) * (1. - smoothstep(-.01, .02, q.y));
      tint *= 1. - .3 * smoothstep(-.06, -.115, q.y); // below the jaw
      tint *= 1. - .3 * ridge((q.y + .049) * 130.) * (1. - smoothstep(.006, .02, abs(q.x))); // under the nose
      tint *= 1. - .22 * old * ridge((abs(q.x) - .03 + (.04 + q.y) * .45) * 260.) * smoothstep(-.075, -.05, q.y) * (1. - smoothstep(-.045, -.03, q.y)); // lines beside the mouth
      float grown = vMore.x * (1. - smoothstep(-.05, -.036, q.y + .3 * max(0., .03 - abs(q.x)) * step(-.055, q.y))) * smoothstep(.15, .5, mottle(vRest * 260.) + vMore.x * .55);
      grown = max(grown, vMore.x * smoothstep(.052, .066, abs(q.x)) * (1. - smoothstep(-.02, .02, q.y)) * .9);
      vec2 m = vec2(q.x, q.y + .068 + .008 * open);
      tint = mix(tint, vHair * .85, grown * .92);
      tint = mix(tint, vTint * vec3(.72, .42, .38), spot(m, vec2(.024, .0048 + .013 * open), edge) * .8);
      tint = mix(tint, vec3(.022, .006, .005), spot(m, vec2(.019, .0011 + .0125 * open), edge));
      tint = mix(tint, vec3(.34, .29, .2), spot(m - vec2(0., .0085 * open), vec2(.013, .0026), edge) * step(.25, open)); // teeth
      tint = mix(tint, vHair * .6, spot(e - vec2(.002, .0185 + .12 * abs(e.x)), vec2(.0175, .0034), edge) * .85); // brows
      tint = mix(tint, vec3(.015), spot(e - vec2(0., .001), vec2(.0155, .0068 * narrow), edge) * .8);
      tint = mix(tint, vec3(.44, .41, .36), spot(e, vec2(.0132, .0052 * narrow), edge));
      tint = mix(tint, vec3(.028, .017, .01), spot(e, vec2(.0052, .0052 * narrow), edge));
    } else if (vWho.x < 4.5 && vRest.y < -.315) tint *= 1. - .45 * smoothstep(.55, .95, abs(sin(vRest.x * 150.))); // between the fingers
  } else {
    // Weave, wear, and mud splashed up from the ground.
    if (vApron.x > .5 && kind < .5 && vWho.x < .5 && vRest.z < 0.) {
      float side = abs(vRest.x) / -vRest.z - .62, on = (1. - smoothstep(0., .05, side)) * step(vRest.y, 1.06) * step(.3, vRest.y);
      tint = mix(tint, mix(vec3(.09, .072, .05), vec3(.3, .27, .21), vApron.y) * vMore.y, on);
      tint *= 1. - .4 * on * smoothstep(-.09, -.02, side);
    }
    float worn = mottle(vRest * 9. + vWho.w * 50.), fine = mottle(vRest * vec3(150., 40., 150.) + vWho.w * 9.);
    tint = mix(vec3(dot(tint, vec3(.3, .55, .15))), tint, .74); // old dye
    tint *= (.68 + .55 * worn) * (.84 + .32 * fine);
    if (vWho.x < .5) {
      tint *= 1. - .3 * ridge((vRest.y - .97) * 9.);
      tint = mix(tint, vec3(.07, .05, .032), .75 * (1. - smoothstep(.02, .5, vRest.y + .3 * worn - .1)));
    }
  }
  diffuseColor.rgb = tint;`;

export const crowdTime = { value: 0 };
/** One material for everything they are and wear. */
export function crowdMaterial(define?: 'HEADGEAR' | 'PENNANT') {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.88 });
  m.defines = { ...m.defines, ...(define ? { [define]: 1 } : {}) };
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = crowdTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX}`)
      .replace('#include <beginnormal_vertex>', POSE).replace('#include <begin_vertex>', 'vec3 transformed = crowdP;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT}`).replace('#include <color_fragment>', COLOUR);
  };
  m.customProgramCacheKey = () => `crowd-${define ?? ''}`;
  return m;
}
