import * as THREE from 'three';
import { clamp01, lerp, smooth } from '../core/maths';

/**
 * Sculpted human heads. The skull, brow, sockets, nose, lips and jaw are blended
 * from simple volumes in a distance field, which is then wrapped with a dense skin
 * whose colour follows the anatomy: flushed nose and cheeks, tired eyes, stubble, grime.
 *
 * Head frame, metres: x right, y up, f forward; the origin is the head's physics body.
 * Geometry comes out in the fighter frame, where forward is -z.
 */

const { PI, sin, cos, abs, min, max, sqrt, hypot, exp } = Math;

/** Bottom and top of the skull in the head frame. */
export const CHIN = -0.11;
export const CROWN = 0.13;

// ---------------------------------------------------------------- the sculpt

/** How one man's face differs from the next. */
interface Build { jaw: number; chin: number; noseW: number; noseL: number; hump: number; brow: number; cheek: number; lips: number; age: number }
const BUILDS: Build[] = [
  { jaw: 0.003, chin: 0.002, noseW: 1, noseL: 0.002, hump: 0.003, brow: 1.1, cheek: 1, lips: 0.9, age: 0.7 },
  { jaw: -0.003, chin: 0, noseW: 0.9, noseL: 0, hump: 0, brow: 0.8, cheek: 1.05, lips: 1.05, age: 0.15 },
  { jaw: 0.006, chin: 0.003, noseW: 1.22, noseL: -0.001, hump: 0.001, brow: 1.3, cheek: 0.9, lips: 0.85, age: 1 },
  { jaw: 0, chin: -0.001, noseW: 1.05, noseL: 0.004, hump: 0.005, brow: 1, cheek: 1.15, lips: 0.8, age: 0.5 },
];

const smin = (a: number, b: number, k: number) => {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
};
/** Carve b out of a. */
const carve = (a: number, b: number, k: number) => -smin(-a, b, k);
const ball = (x: number, y: number, f: number, cx: number, cy: number, cf: number, r: number) => hypot(x - cx, y - cy, f - cf) - r;
const egg = (x: number, y: number, f: number, cx: number, cy: number, cf: number, rx: number, ry: number, rf: number) => {
  const px = (x - cx) / rx, py = (y - cy) / ry, pf = (f - cf) / rf;
  const k0 = sqrt(px * px + py * py + pf * pf);
  const k1 = sqrt((px / rx) ** 2 + (py / ry) ** 2 + (pf / rf) ** 2);
  return k1 < 1e-6 ? -min(rx, ry, rf) : (k0 * (k0 - 1)) / k1;
};
/** Rod from a to b whose radius runs from ra to rb. */
const rod = (x: number, y: number, f: number, ax: number, ay: number, af: number, bx: number, by: number, bf: number, ra: number, rb: number) => {
  const dx = bx - ax, dy = by - ay, df = bf - af;
  const t = clamp01(((x - ax) * dx + (y - ay) * dy + (f - af) * df) / (dx * dx + dy * dy + df * df));
  return hypot(x - ax - dx * t, y - ay - dy * t, f - af - df * t) - lerp(ra, rb, t);
};

/** Signed distance to the head; symmetric, so x is taken as |x|. */
function sculptAt(b: Build, xs: number, y: number, f: number) {
  const x = abs(xs);
  let d = egg(x, y, f, 0, 0.042, -0.008, 0.076, 0.088, 0.098); // cranium
  d = smin(d, egg(x, y, f, 0, -0.022, 0.02, 0.058, 0.084, 0.066), 0.03); // face
  d = smin(d, rod(x, y, f, 0.047 + b.jaw, -0.06, 0.004, 0.013, -0.093, 0.065, 0.015, 0.013), 0.02); // jawbone
  d = smin(d, egg(x, y, f, 0.047 + b.jaw, -0.044, 0.016, 0.013, 0.03, 0.022), 0.022); // chewing muscle
  d = smin(d, rod(x, y, f, 0, -0.092, 0.0715 + b.chin, 0.009, -0.092, 0.0685 + b.chin, 0.0155, 0.0145), 0.016); // chin
  d = smin(d, egg(x, y, f, 0.0405, -0.012, 0.051, 0.021 * b.cheek, 0.013, 0.02), 0.028); // cheekbone
  d = smin(d, rod(x, y, f, 0.008, 0.029, 0.083, 0.045, 0.031, 0.063, 0.0085 * b.brow, 0.008), 0.014); // brow ridge
  d = smin(d, egg(x, y, f, 0, -0.056, 0.064, 0.03, 0.024, 0.0245), 0.015); // muzzle
  // Hollows: temples, cheeks, eye sockets.
  d = carve(d, egg(x, y, f, 0.088, 0.032, 0.044, 0.013, 0.026, 0.026), 0.024);
  d = carve(d, egg(x, y, f, 0.0765, -0.046, 0.05, 0.015 + b.age * 0.003, 0.024, 0.022), 0.026);
  d = carve(d, egg(x, y, f, 0.032, 0.0125, 0.095, 0.0215, 0.0132, 0.0225), 0.012);
  d = carve(d, rod(x, y, f, 0.017, -0.03, 0.095, 0.031, -0.058, 0.081, 0.0018 + b.age * 0.0008, 0.0016), 0.008); // smile fold
  // Nose.
  d = smin(d, rod(x, y, f, 0, 0.024, 0.084, 0, -0.02, 0.102, 0.0075, 0.0095 * b.noseW), 0.01);
  d = smin(d, ball(x, y, f, 0, 0.004, 0.09 + b.hump, 0.008), 0.008);
  d = smin(d, ball(x, y, f, 0, -0.025 - b.noseL, 0.1035, 0.0105 * sqrt(b.noseW)), 0.006);
  d = smin(d, egg(x, y, f, 0.012 * b.noseW, -0.0295 - b.noseL * 0.5, 0.0915, 0.0075 * b.noseW, 0.0072, 0.0095), 0.005);
  d = carve(d, egg(x, y, f, 0.0064 * b.noseW, -0.0395 - b.noseL * 0.7, 0.097, 0.0036, 0.0055, 0.0058), 0.003);
  // Lips.
  d = carve(d, rod(x, y, f, 0, -0.041, 0.0945, 0, -0.049, 0.0935, 0.0022, 0.003), 0.004);
  d = smin(d, rod(x, y, f, 0.003, -0.0545, 0.0868, 0.023, -0.0592, 0.0765, 0.0052 * b.lips, 0.002), 0.004);
  d = smin(d, rod(x, y, f, 0, -0.0655, 0.0855, 0.02, -0.062, 0.0765, 0.0062 * b.lips, 0.002), 0.004);
  d = carve(d, rod(x, y, f, 0, -0.0602, 0.0945, 0.026, -0.0608, 0.082, 0.0014, 0.001), 0.0025);
  d = carve(d, egg(x, y, f, 0, -0.077, 0.0965, 0.017, 0.0048, 0.009), 0.007);
  // Neck: column, the two straps from ear to collarbone, Adam's apple.
  d = smin(d, rod(x, y, f, 0, -0.06, -0.02, 0, -0.22, -0.026, 0.052, 0.057), 0.02);
  d = smin(d, rod(x, y, f, 0.05, -0.05, -0.02, 0.014, -0.19, 0.026, 0.011, 0.01), 0.012);
  d = smin(d, ball(x, y, f, 0, -0.128, 0.029, 0.0105), 0.01);
  return max(d, -(y + 0.2));
}

// ---------------------------------------------------------------- wrapping it

const ROWS = 116, HALF = 62, COLS = HALF * 2;
/** Rows crowd between brow and chin, columns crowd on the face: that is where the detail is. */
const ELEV = (() => {
  const w: number[] = [0];
  for (let i = 0; i < 720; i++) {
    const el = -90 + (i + 0.5) / 4;
    w.push(w[i] + 1 + 2.4 * exp(-(((el + 13) / 30) ** 2)));
  }
  const out = new Float32Array(ROWS + 1);
  for (let r = 0, i = 0; r <= ROWS; r++) {
    const want = (r / ROWS) * w[720];
    while (i < 719 && w[i + 1] < want) i++;
    out[r] = ((-90 + (i + (want - w[i]) / (w[i + 1] - w[i])) / 4) * PI) / 180;
  }
  return out;
})();
const AZIM = Float32Array.from({ length: HALF + 1 }, (_, j) => PI * (0.42 * (j / HALF) + 0.58 * (j / HALF) ** 2.3));

/** `ao`: 0 in creases, 1 in the open. */
interface Sculpt { build: Build; r: Float32Array; ao: Float32Array }
const sculpts: Sculpt[] = [];
/** Shape every head up front, so a new opponent doesn't cause a hitch. */
export function prepareFaces() {
  BUILDS.forEach((_, i) => sculpt(i));
}
function sculpt(i: number): Sculpt {
  if (sculpts[i]) return sculpts[i];
  const build = BUILDS[i];
  const r = new Float32Array((ROWS + 1) * (HALF + 1)), ao = new Float32Array(r.length);
  for (let row = 0; row <= ROWS; row++) for (let j = 0; j <= HALF; j++) {
    const c = cos(ELEV[row]), dx = sin(AZIM[j]) * c, dy = sin(ELEV[row]), df = cos(AZIM[j]) * c;
    // March inward from outside until the skin.
    let t = 0.225;
    for (let k = 0; k < 40; k++) {
      const d = sculptAt(build, dx * t, dy * t, df * t);
      if (d < 0.00008) break;
      t -= d * 0.92;
      if (t < 0.03) break;
    }
    r[row * (HALF + 1) + j] = t;
    // Open space just above the skin means no shadow; crowded space means a crease.
    const probe = (n: number) => clamp01(sculptAt(build, dx * (t + n), dy * (t + n), df * (t + n)) / (n * 0.91));
    ao[row * (HALF + 1) + j] = 0.5 * probe(0.005) + 0.5 * probe(0.014);
  }
  return (sculpts[i] = { build, r, ao });
}

const find = (table: Float32Array, x: number) => {
  let lo = 0, hi = table.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lo + clamp01((x - table[lo]) / (table[hi] - table[lo]));
};
function radius(s: Sculpt, el: number, a: number) {
  const w = abs(Math.atan2(sin(a), cos(a)));
  const fi = min(ROWS - 1e-4, find(ELEV, el)), fj = min(HALF - 1e-4, find(AZIM, w));
  const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j, W = HALF + 1;
  return lerp(lerp(s.r[i * W + j], s.r[i * W + j + 1], v), lerp(s.r[(i + 1) * W + j], s.r[(i + 1) * W + j + 1], v), u);
}
/** Head surface used to fit helmets, caps and coifs: distance from the head centre by elevation and angle (0 = front). */
export const headRadius = (el: number, a: number) => min(radius(sculpt(0), el, a), el < -0.9 ? 0.128 : 1);

// ---------------------------------------------------------------- noise and curves

const hash = (x: number, y: number, z: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function noise(x: number, y: number, z: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const u = smooth(0, 1, x - i), v = smooth(0, 1, y - j), w = smooth(0, 1, z - k);
  const c = (a: number, b: number, d: number) => hash(i + a, j + b, k + d);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const along = (keys: number[][], x: number) => {
  for (let i = 1; i < keys.length; i++) if (x <= keys[i][0]) return lerp(keys[i - 1][1], keys[i][1], smooth(keys[i - 1][0], keys[i][0], x));
  return keys[keys.length - 1][1];
};
const near = (x: number, y: number, f: number, cx: number, cy: number, cf: number, r: number) =>
  exp(-((x - cx) ** 2 + (y - cy) ** 2 + (f - cf) ** 2) / (r * r));

/** Where a beard grows, 0 to 1. */
function beardAt(x: number, y: number, f: number) {
  const ax = abs(x);
  const top = along([[0, -0.0415], [0.016, -0.043], [0.03, -0.058], [0.044, -0.053], [0.055, -0.04], [0.063, 0.0]], ax);
  const lips = 1 - smooth(0.75, 1.15, hypot(ax / 0.024, (y + 0.0605) / 0.0085));
  return smooth(top + 0.003, top - 0.005, y) * smooth(-0.126, -0.112, y) * smooth(-0.004, 0.01, f) * (1 - lips) * (1 - smooth(-0.046, -0.036, y) * smooth(0.024, 0.034, f) * smooth(0.03, 0.04, ax));
}

/** Lowest elevation of the hair at an angle round the head. */
function hairline(style: number, a: number) {
  const w = abs(Math.atan2(sin(a), cos(a)));
  const [front, temple, side, rear] = style === 0 ? [48, 33, 6, -30] : style === 2 ? [46, 32, -2, -36] : [47, 30, -6, -44];
  const v = along([[0, front], [0.55, front - 2], [1.05, temple], [1.42, side], [1.75, style === 0 ? 16 : side], [2.3, rear], [PI, rear - 2]], w);
  return ((v + (noise(a * 9 + 40, 3, 7) - 0.5) * 5) * PI) / 180;
}

// ---------------------------------------------------------------- textures

/** Pores and fine creases; used for both colour and relief. */
let pores: THREE.CanvasTexture | null = null;
function poreMap() {
  if (pores) return pores;
  const s = 256, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.fillStyle = '#dcdcdc';
  g.fillRect(0, 0, s, s);
  const rnd = random(7);
  const wrapped = (x: number, y: number, r: number, style: string) => {
    g.fillStyle = style;
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
      if (x + ox + r < 0 || x + ox - r > s || y + oy + r < 0 || y + oy - r > s) continue;
      g.beginPath();
      g.arc(x + ox, y + oy, r, 0, PI * 2);
      g.fill();
    }
  };
  for (let i = 0; i < 260; i++) wrapped(rnd() * s, rnd() * s, 6 + rnd() * 16, rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(90,60,50,0.05)');
  for (let i = 0; i < 2600; i++) wrapped(rnd() * s, rnd() * s, 0.6 + rnd() * 0.9, `rgba(60,40,34,${0.06 + rnd() * 0.11})`);
  for (let i = 0; i < 900; i++) wrapped(rnd() * s, rnd() * s, 0.8 + rnd(), 'rgba(255,255,255,0.14)');
  pores = new THREE.CanvasTexture(c);
  pores.wrapS = pores.wrapT = THREE.RepeatWrapping;
  pores.colorSpace = THREE.SRGBColorSpace;
  pores.anisotropy = 8;
  return pores;
}
const PORE_TILE = 0.045;

const irises = new Map<string, THREE.CanvasTexture>();
/** A whole eye seen from the front: the edge of the picture is 100 degrees round the eyeball. */
function eyeMap(colour: string) {
  const had = irises.get(colour);
  if (had) return had;
  const s = 256, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!, m = s / 2, rnd = random(3);
  const disc = (r: number, style: string | CanvasGradient) => {
    g.fillStyle = style;
    g.beginPath();
    g.arc(m, m, r, 0, PI * 2);
    g.fill();
  };
  const white = g.createRadialGradient(m, m, s * 0.14, m, m, s * 0.36);
  white.addColorStop(0, '#c9beb0');
  white.addColorStop(0.6, '#b8a596');
  white.addColorStop(1, '#8f5f52');
  g.fillStyle = white;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 46; i++) { // veins
    const a = rnd() * PI * 2;
    g.strokeStyle = `rgba(150,48,40,${0.1 + rnd() * 0.22})`;
    g.lineWidth = 0.6 + rnd() * 0.6;
    g.beginPath();
    let r = s * 0.36, b = a;
    g.moveTo(m + cos(b) * r, m + sin(b) * r);
    while (r > s * (0.17 + rnd() * 0.06)) {
      r -= 5;
      b += (rnd() - 0.5) * 0.12;
      g.lineTo(m + cos(b) * r, m + sin(b) * r);
    }
    g.stroke();
  }
  const R = s * 0.146;
  disc(R * 1.06, 'rgba(18,14,12,0.85)');
  disc(R * 0.95, colour);
  for (let i = 0; i < 150; i++) {
    const a = rnd() * PI * 2, r0 = R * 0.4, r1 = R * (0.7 + rnd() * 0.25);
    g.strokeStyle = rnd() < 0.55 ? `rgba(255,235,190,${rnd() * 0.2})` : `rgba(0,0,0,${rnd() * 0.3})`;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(m + cos(a) * r0, m + sin(a) * r0);
    g.lineTo(m + cos(a) * r1, m + sin(a) * r1);
    g.stroke();
  }
  disc(R * 0.4, '#050404');
  // Shadow of the upper lid.
  const shade = g.createLinearGradient(0, m - s * 0.17, 0, m + s * 0.02);
  shade.addColorStop(0, 'rgba(12,6,4,0.85)');
  shade.addColorStop(1, 'rgba(12,6,4,0)');
  g.fillStyle = shade;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  irises.set(colour, t);
  return t;
}

/** Everything too fine to sculpt, painted over the whole head: `tint` multiplies the skin colour (mid grey changes nothing), `relief` holds height in red and roughness in green. */
interface FaceMaps { tint: THREE.CanvasTexture; relief: THREE.CanvasTexture }

function paintFace(look: FaceLook, s: Sculpt, rnd: () => number): FaceMaps {
  const N = 1024, b = s.build;
  const sheet = (fill: string) => {
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d')!;
    g.fillStyle = fill;
    g.fillRect(0, 0, N, N);
    g.lineCap = g.lineJoin = 'round';
    return g;
  };
  const tint = sheet('#808080'), deep = sheet('#808000');
  /** Where a point on the front of the head lands in the picture. */
  const place = (x: number, y: number): [number, number] => {
    const ax = abs(x);
    let f = 0.08;
    for (let k = 0; k < 9; k++) f *= 0.5 + 0.5 * (radius(s, Math.atan2(y, hypot(ax, f)), Math.atan2(ax, f)) / hypot(ax, y, f));
    const u = find(AZIM, Math.atan2(ax, f)) / COLS, v = find(ELEV, Math.atan2(y, hypot(ax, f))) / ROWS;
    return [(0.5 + (x < 0 ? -u : u)) * N, (1 - v) * N];
  };
  // Looked up from a grid: it is asked for tens of thousands of times.
  const GX = 48, GY = 96, SPAN = 0.105, LOW = -0.16, TALL = 0.29, gridded = new Float32Array((GX + 1) * (GY + 1) * 2);
  for (let i = 0; i <= GY; i++) for (let j = 0; j <= GX; j++) gridded.set(place((j / GX) * SPAN, LOW + (i / GY) * TALL), (i * (GX + 1) + j) * 2);
  const at = (x: number, y: number): [number, number] => {
    const u = min(GX - 1e-3, (abs(x) / SPAN) * GX), v = min(GY - 1e-3, max(0, ((y - LOW) / TALL) * GY));
    const j = Math.floor(u), i = Math.floor(v), p = (i * (GX + 1) + j) * 2, q = p + (GX + 1) * 2;
    const mix = (k: number) => lerp(lerp(gridded[p + k], gridded[p + 2 + k], u - j), lerp(gridded[q + k], gridded[q + 2 + k], u - j), v - i);
    return [x < 0 ? N - mix(0) : mix(0), mix(1)];
  };
  const PX = 4.4; // about this many pixels to a millimetre on the front of the face
  const line = (g: CanvasRenderingContext2D, pts: number[][], mm: number, style: string) => {
    g.strokeStyle = style;
    g.lineWidth = mm * PX;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(...at(x, y)) : g.moveTo(...at(x, y))));
    g.stroke();
  };
  const blob = (g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rgb: string, a: number, turn = 0) => {
    const [px, py] = at(x, y);
    g.save();
    g.translate(px, py);
    g.rotate(turn);
    g.scale(rx * PX, ry * PX * 1.5);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, `rgba(${rgb},${a})`);
    grad.addColorStop(0.5, `rgba(${rgb},${a * 0.6})`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  };
  const curve = (n: number, fn: (t: number) => number[]) => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
  /** A fold: shaded and red in the middle, with the skin swelling either side of it. */
  const fold = (pts: number[][], mm: number, k: number) => {
    line(tint, pts, mm * 2.6, `rgba(96,52,42,${0.16 * k})`);
    line(tint, pts, mm, `rgba(52,20,14,${0.42 * k})`);
    deep.globalCompositeOperation = 'screen';
    line(deep, pts, mm * 3.6, `rgba(60,0,0,${0.5 * k})`);
    deep.globalCompositeOperation = 'multiply';
    line(deep, pts, mm * 1.3, `rgba(70,255,255,${0.85 * k})`);
  };
  const jit = (k: number) => (rnd() - 0.5) * k;

  // Broken veins and freckles.
  for (let i = 0; i < 90; i++) {
    const e = i % 2 ? 1 : -1, nose = i % 5 === 0;
    let x = nose ? jit(0.024) : e * (0.043 + jit(0.024)), y = nose ? -0.022 + jit(0.014) : -0.019 + jit(0.024);
    const pts = [[x, y]];
    for (let k = 0; k < 4; k++) pts.push([(x += jit(0.004)), (y += jit(0.004))]);
    line(tint, pts, 0.25, `rgba(150,30,26,${0.12 + rnd() * 0.2})`);
  }
  for (let i = 0; i < 150; i++) blob(tint, jit(0.12), -0.012 + jit(0.06), 0.5 + rnd() * 0.9, 0.5 + rnd() * 0.7, '84,48,28', 0.2 + rnd() * 0.3);
  for (let i = 0; i < 4; i++) {
    const x = jit(0.12), y = 0.01 + jit(0.13), r = 0.8 + rnd() * 0.7;
    blob(tint, x, y, r, r, '40,22,16', 0.95);
    deep.globalCompositeOperation = 'screen';
    blob(deep, x, y, r, r, '150,0,0', 0.9);
  }
  // Pores: biggest on the nose and beside it.
  deep.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 3600; i++) {
    const wide = rnd(), x = jit(0.03 + wide * 0.11), y = -0.02 + jit(0.06 + wide * 0.13), r = (0.28 + rnd() * 0.3) * (1 - 0.4 * wide);
    const [px, py] = at(x, y);
    deep.fillStyle = `rgba(120,255,255,${0.35 + rnd() * 0.4})`;
    deep.beginPath();
    deep.ellipse(px, py, r * PX * 0.7, r * PX, 0, 0, PI * 2);
    deep.fill();
  }

  // Age and weather.
  const age = 0.4 + b.age * 0.6;
  [0.049, 0.0565, 0.0645, 0.0725].forEach((y, i) => {
    const w = 0.036 - i * 0.004, lean = jit(0.003), p = rnd() * 6;
    for (const [from, to] of rnd() < 0.5 ? [[-1, 1]] : [[-1, -0.1], [0.05, 1]]) {
      fold(curve(14, (t) => { const x = lerp(from, to, t) * w; return [x, y + 0.0014 * sin(x * 170 + p) + lean * (x / w) - x * x * 1.6]; }), 0.42, age * (0.55 + rnd() * 0.4));
    }
  });
  for (const e of [-1, 1]) {
    fold(curve(5, (t) => [e * lerp(0.0052, 0.0036, t), lerp(0.025, 0.041, t)]), 0.5, 0.5 + 0.5 * age);
    for (let i = 0; i < 5; i++) {
      const dir = 0.75 - i * 0.36, l = 0.011 + rnd() * 0.007;
      fold(curve(5, (t) => [e * (0.0505 + cos(dir) * l * t), 0.011 - i * 0.002 + sin(dir) * l * t - t * t * 0.001]), 0.32, age * 0.8);
    }
    for (const [drop, k] of [[0.0035, 0.75], [0.0085, 0.5]]) fold(curve(9, (t) => [e * lerp(0.0175, 0.047, t), 0.0005 - drop * (0.35 + sin(t * PI)) + 0.002 * t]), 0.4, age * k);
    fold(curve(8, (t) => [e * (lerp(0.0165, 0.0335, t ** 0.8)), lerp(-0.027, -0.061, t)]), 0.75, 0.4 + 0.5 * age);
    fold(curve(5, (t) => [e * (0.0285 + 0.002 * t), lerp(-0.063, -0.077, t)]), 0.5, age * 0.55);
    for (let i = 0; i < 9; i++) { // creases across a hollow, weathered cheek
      const x = 0.043 + jit(0.014), y = -0.03 + jit(0.03);
      fold(curve(4, (t) => [e * (x + 0.004 * t), y - 0.012 * t]), 0.22, age * 0.35);
    }
  }
  // Chapped lips.
  for (let i = 0; i < 44; i++) {
    const x = jit(0.042), up = i % 2;
    fold([[x, up ? -0.0592 : -0.0622], [x * 1.03 + jit(0.001), up ? -0.0548 : -0.0675]], 0.22, 0.3 + rnd() * 0.5);
  }

  // Stubble: separate hairs, also filling in round the edge of a beard.
  const dark = look.hair.clone().multiplyScalar(0.6).convertLinearToSRGB();
  const ink = `${Math.round(dark.r * 130)},${Math.round(dark.g * 130)},${Math.round(dark.b * 130)}`;
  tint.lineWidth = 0.95;
  for (let i = 0; i < 12000; i++) {
    const x = jit(0.15), y = -0.062 + jit(0.125);
    const [px, py] = at(x, y);
    const f = 0.03 + 0.05 * (1 - (x / 0.08) ** 2);
    if (rnd() > beardAt(x, y, f) * 1.1 + (y < -0.02 && y > -0.05 ? 0.03 : 0)) continue;
    const l = (look.beard ? 3.2 : 2.1) * (0.6 + rnd());
    tint.strokeStyle = `rgba(${ink},${0.4 + rnd() * 0.5})`;
    tint.beginPath();
    tint.moveTo(px, py);
    tint.lineTo(px + jit(2.4) - x * 14, py + l * 2.2);
    tint.stroke();
  }

  // Old wounds and new ones.
  const scarSide = look.seed % 2 ? 1 : -1;
  if (look.seed % 3 === 0) {
    const path = curve(22, (t) => [scarSide * (lerp(0.024, 0.047, t) + 0.0011 * sin(t * 17)), lerp(0.054, -0.04, t)]);
    line(tint, path, 3.2, 'rgba(150,62,52,0.4)');
    line(tint, path, 1.1, 'rgba(205,168,152,0.75)');
    deep.globalCompositeOperation = 'screen';
    line(deep, path, 2, 'rgba(120,0,0,0.6)');
    deep.globalCompositeOperation = 'multiply';
    line(deep, path, 0.5, 'rgba(60,255,120,0.8)');
    for (let i = 3; i < 22; i += 2) if (i < 7 || i > 13) { // where it was sewn
      const [x, y] = path[i];
      fold([[x - 0.0024, y - 0.0007], [x + 0.0024, y + 0.0007]], 0.35, 0.8);
    }
  }
  const cut2 = (pts: number[][], bleed: number) => {
    line(tint, pts, 3, 'rgba(110,18,14,0.45)');
    line(tint, pts, 1.1, 'rgba(58,3,3,0.95)');
    deep.globalCompositeOperation = 'multiply';
    line(deep, pts, 0.9, 'rgba(20,110,255,0.95)');
    const [x0, y0] = pts[pts.length >> 1];
    let x = x0;
    const run = curve(10, (t) => [(x += jit(0.0012) + Math.sign(x0) * 0.0006), y0 - bleed * t]);
    line(tint, run, 0.9, 'rgba(66,6,5,0.85)');
    line(deep, run, 1.1, 'rgba(255,90,255,0.9)');
  };
  if (look.seed % 4 !== 2) cut2([[-scarSide * 0.03, 0.047], [-scarSide * 0.036, 0.0445], [-scarSide * 0.0425, 0.043]], 0.024);
  if (look.seed % 5 < 2) cut2([[-0.0065, 0.004], [0, 0.0025], [0.006, 0.0035]], 0.012);
  if (look.seed % 7 < 3) cut2([[scarSide * 0.012, -0.0655], [scarSide * 0.0145, -0.062], [scarSide * 0.0155, -0.0585]], 0.022);
  if (look.seed % 4 === 1) blob(tint, scarSide * 0.043, -0.004, 14, 8, '74,34,62', 0.5); // a fading black eye

  // Mud and soot, then the shine of sweat.
  for (let i = 0; i < 24; i++) blob(tint, jit(0.15), 0.005 + jit(0.17), 4 + rnd() * 12, 2 + rnd() * 5, '58,42,28', 0.1 + rnd() * 0.25, jit(2));
  for (let i = 0; i < 260; i++) {
    const r = 0.25 + rnd() ** 4 * 1.5, x = jit(0.15), y = jit(0.2);
    blob(tint, x, y, r, r * 0.8, '46,32,20', 0.9);
  }
  deep.globalCompositeOperation = 'multiply';
  for (const [x, y, rx, ry, a] of [[0, 0.06, 34, 12, 0.5], [0, 0, 7, 16, 0.55], [0, -0.026, 9, 7, 0.6], [0.042, -0.012, 13, 8, 0.45], [-0.042, -0.012, 13, 8, 0.45], [0, -0.088, 11, 6, 0.35]]) blob(deep, x, y, rx, ry, '255,110,255', a);
  for (let i = 0; i < 26; i++) { // beads and trails
    const x = jit(0.09), y = 0.045 + jit(0.05);
    line(deep, curve(4, (t) => [x + jit(0.001), y - (0.004 + rnd() * 0.012) * t]), 0.8, 'rgba(255,60,255,0.6)');
  }

  const done = (g: CanvasRenderingContext2D) => {
    const t = new THREE.CanvasTexture(g.canvas);
    t.anisotropy = 4;
    return t;
  };
  return { tint: done(tint), relief: done(deep) };
}

/** Lay the painted detail over a skin material. */
export function detailSkin(m: THREE.MeshStandardMaterial, maps: FaceMaps) {
  m.onBeforeCompile = (s) => {
    s.uniforms.tFace = { value: maps.tint };
    s.uniforms.tRelief = { value: maps.relief };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 faceUv; varying vec2 vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = faceUv;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tFace, tRelief; varying vec2 vFace;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= texture2D(tFace, vFace).rgb * 2.0;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * texture2D(tRelief, vFace).g * 2.0, 0.2, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float h = texture2D(tRelief, vFace).r;
          vec2 rise = vec2(texture2D(tRelief, vFace + dFdx(vFace)).r - h, texture2D(tRelief, vFace + dFdy(vFace)).r - h) * 0.0021;
          rise /= vec2(length(dFdx(vViewPosition)), length(dFdy(vViewPosition))) + 1e-6;
          normal = perturbNormalArb(-vViewPosition, normal, rise, faceDirection);
        }`);
  };
  m.customProgramCacheKey = () => 'face';
  return m;
}

let fibres: THREE.CanvasTexture | null = null;
/** Four locks side by side, each a bundle of separate fibres that end at different lengths. Roots at the bottom. */
function fibreMap() {
  if (fibres) return fibres;
  const W = 256, L = 256, c = document.createElement('canvas'), rnd = random(21);
  c.width = W;
  c.height = L;
  const g = c.getContext('2d')!;
  for (let k = 0; k < 4; k++) for (let i = 0; i < 26; i++) {
    const x0 = k * 64 + 5 + rnd() * 54, mid = k * 64 + 32, end = L * (i < 9 ? rnd() * 0.12 : rnd() * 0.5), grey = Math.round(120 + rnd() * 135);
    g.strokeStyle = `rgb(${grey},${grey},${grey})`;
    g.lineWidth = 1.6 + rnd() * 2.2;
    g.beginPath();
    g.moveTo(x0, L);
    g.bezierCurveTo(x0 + (rnd() - 0.5) * 12, L * 0.66, lerp(x0, mid, 0.2) + (rnd() - 0.5) * 14, L * 0.4, lerp(x0, mid, 0.45) + (rnd() - 0.5) * 12, end);
    g.stroke();
  }
  g.fillStyle = '#fff'; // a solid strip, for lashes
  g.fillRect(W - 4, 0, 4, L);
  fibres = new THREE.CanvasTexture(c);
  fibres.colorSpace = THREE.SRGBColorSpace;
  fibres.anisotropy = 4;
  return fibres;
}

/** Hair shines along rings round each fibre: one sharp pale glint and one broad one in the hair's own colour. */
export function shineHair(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `
      #if NUM_DIR_LIGHTS > 0
      {
        vec3 along = dFdx(vViewPosition) * dFdy(vMapUv.x) - dFdy(vViewPosition) * dFdx(vMapUv.x);
        along /= length(along) + 1e-9;
        vec3 halfway = normalize(directionalLights[0].direction + normalize(vViewPosition));
        float stray = diffuseColor.g / max(vColor.g, 0.01) - 0.5;
        float a = dot(normalize(along + normal * (0.1 * stray - 0.05)), halfway), b = dot(normalize(along + normal * (0.2 * stray + 0.12)), halfway);
        float lit = min(1.6, dot(reflectedLight.directDiffuse, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 0.01));
        outgoingLight += lit * (vec3(0.1, 0.092, 0.08) * pow(max(0.0, 1.0 - a * a), 60.0) + (diffuseColor.rgb * 1.1 + 0.008) * pow(max(0.0, 1.0 - b * b), 9.0));
      }
      #endif
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'hair';
  return m;
}

// ---------------------------------------------------------------- mesh building

/** Collects vertices; takes head-frame points and writes the fighter frame. */
class Mesh {
  readonly pos: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly nor: number[] = [];
  /** Place in the painted face maps; only the skin has it. */
  readonly face: number[] = [];
  readonly idx: number[] = [];
  /** How well light gets through, 0 to 1, by vertex. */
  readonly thin = new Map<number, number>();
  add(x: number, y: number, f: number, c: THREE.Color, u = 0, v = 0) {
    this.pos.push(x, y, -f);
    this.col.push(c.r, c.g, c.b);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  /** Join a grid of rows x cols vertices that starts at `from`. */
  grid(from: number, rows: number, cols: number) {
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const a = from + i * (cols + 1) + j, c = a + cols + 1;
      this.idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    if (this.face.length) {
      while (this.face.length < (this.pos.length / 3) * 2) this.face.push(0.5, 0.004); // lids and ears: an untouched spot under the jaw
      g.setAttribute('faceUv', new THREE.Float32BufferAttribute(this.face, 2));
      g.setAttribute('thin', new THREE.Float32BufferAttribute(Array.from({ length: this.pos.length / 3 }, (_, i) => this.thin.get(i) ?? 0), 1));
    }
    if (this.nor.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    else g.computeVertexNormals();
    return g;
  }
}

interface FaceLook {
  /** Base skin and hair colours as they should render. */
  skin: THREE.Color;
  hair: THREE.Color;
  hairStyle: number;
  /** 0 stubble, 1 short, 2 full. */
  beard: number;
  /** Bare-headed: with hair and ears. Otherwise only what shows inside a helmet. */
  bare: boolean;
  seed: number;
}
interface FaceParts { skin: THREE.BufferGeometry; eyes: THREE.BufferGeometry; hair: THREE.BufferGeometry | null; eyeMap: THREE.Texture; poreMap: THREE.Texture; hairMap: THREE.Texture; maps: FaceMaps }

const EYE = { x: 0.032, y: 0.0095, f: 0.0662, r: 0.012 };

const faces = new Map<string, FaceParts>();
/** The caller owns the returned geometry; textures are shared. */
export function buildFace(look: FaceLook): FaceParts {
  const key = JSON.stringify([look.seed, look.skin.getHex(), look.hair.getHex(), look.hairStyle, look.beard, look.bare]);
  let had = faces.get(key);
  if (!had) {
    if (faces.size >= 10) {
      const oldest = faces.keys().next().value!, { maps } = faces.get(oldest)!;
      maps.tint.dispose(); // uploaded again by itself if someone is still wearing it
      maps.relief.dispose();
      faces.delete(oldest);
    }
    faces.set(key, (had = makeFace(look)));
  }
  return { ...had, skin: had.skin.clone(), eyes: had.eyes.clone(), hair: had.hair?.clone() ?? null };
}

function makeFace(look: FaceLook): FaceParts {
  const s = sculpt(look.seed % BUILDS.length), b = s.build;
  const rnd = random(look.seed * 7919 + 11);
  const off = (look.seed % 97) * 1.7;
  const m = new Mesh();
  const hairs = new Mesh();
  const C = new THREE.Color();
  const mulTo = (c: THREE.Color, r: number, g: number, bl: number, k: number) => c.setRGB(c.r * lerp(1, r, k), c.g * lerp(1, g, k), c.b * lerp(1, bl, k));
  /** Broken once and set badly. */
  const bend = [0.0022, 0.0004, -0.003, 0.0012][look.seed % BUILDS.length] * (look.seed % 2 ? 1 : -1);

  /** Skin colour at a point; `ao` is 0 in creases, 1 in the open. */
  const paint = (x: number, y: number, f: number, ao: number) => {
    const ax = abs(x);
    const c = C.copy(look.skin);
    const blotch = noise(x * 55 + off, y * 55, f * 55);
    mulTo(c, 1.06, 0.8, 0.74, 0.75 * near(ax, y, f, 0, -0.026, 0.105, 0.017) + 0.55 * near(ax, y, f, 0.044, -0.018, 0.062, 0.021) + 0.2 * blotch); // flushed nose and cheeks
    mulTo(c, 0.72, 0.56, 0.56, 0.5 * near(ax, y, f, 0.03, -0.0045, 0.075, 0.0095) + 0.5 * near(ax, y, f, 0.031, 0.013, 0.072, 0.015)); // tired eyes
    mulTo(c, 0.9, 0.86, 0.8, 0.5 * smooth(-0.1, -0.13, y));
    const lip = hypot(ax / 0.0235, (y + 0.0603) / (y > -0.0603 ? 0.0078 : 0.0092));
    if (f > 0.06) {
      mulTo(c, 0.9, 0.58, 0.54, 0.85 * (1 - smooth(0.78, 1.06, lip)));
      mulTo(c, 0.22, 0.12, 0.11, 0.9 * exp(-(((y + 0.0603) / 0.0011) ** 2)) * (1 - smooth(0.02, 0.025, ax)));
      mulTo(c, 0.12, 0.06, 0.05, near(ax, y, f, 0.0064 * b.noseW, -0.036 - b.noseL * 0.7, 0.0965, 0.0042));
      // Lines on the brow and at the corners of the eyes.
      const lines = max(0, cos((y + ax * ax * 3) * (PI * 2 / 0.0085))) ** 3 * smooth(0.04, 0.047, y) * smooth(0.074, 0.064, y) * smooth(0.042, 0.025, ax);
      const crow = max(0, cos((y - 0.008 - (ax - 0.05) * 0.4) * (PI * 2 / 0.006))) ** 3 * near(ax, y, 0, 0.053, 0.008, 0, 0.007);
      mulTo(c, 0.7, 0.58, 0.54, b.age * (lines * 0.6 + crow * 0.6));
    }
    mulTo(c, 0.42, 0.3, 0.27, (1 - ao) * 0.85);
    mulTo(c, 0.5, 0.42, 0.34, 0.42 * smooth(0.56, 0.82, noise(x * 26 + off, y * 26 + 9, f * 26) * 0.7 + noise(x * 90, y * 90, f * 90 + off) * 0.3)); // grime
    return c;
  };

  // ---- skin
  const style = look.hairStyle;
  const scalpAt = (el: number, a: number) => (look.bare ? smooth(-0.03, 0.07, el - hairline(style, a)) : 0);
  const thick = look.beard === 2 ? 0.0075 : look.beard === 1 ? 0.0028 : 0;
  const density = look.beard === 2 ? 0.95 : look.beard === 1 ? 0.85 : 0.34;
  const under = look.hair.clone().multiplyScalar(0.55);
  const stubble = look.hair.clone().lerp(new THREE.Color(0.05, 0.05, 0.055), 0.5);
  for (let i = 0; i <= ROWS; i++) for (let j = 0; j <= COLS; j++) {
    const h = j - HALF, a = Math.sign(h) * AZIM[abs(h)], el = ELEV[i];
    let r = s.r[i * (HALF + 1) + abs(h)];
    const ce = cos(el), dx = sin(a) * ce, dy = sin(el), df = cos(a) * ce;
    const x = dx * r, y = dy * r, f = df * r;
    const c = paint(x, y, f, s.ao[i * (HALF + 1) + abs(h)]);
    const beard = beardAt(x, y, f), grain = noise(x * 420, y * 420, f * 420);
    c.lerp(thick ? under : stubble, beard * density * (thick ? 1 : 0.55 + grain * 0.7));
    const scalp = scalpAt(el, a);
    c.lerp(under, scalp);
    r += beard * thick * (0.75 + grain * 0.5) + scalp * 0.0045;
    r += (noise(x * 130 + off, y * 130, f * 130) - 0.5) * 0.0006 * (1 - scalp); // nobody's skin is perfectly smooth
    // No face is the same on both sides, except close round the eyes.
    const calm = 1 - near(abs(x), y, f, EYE.x, EYE.y, 0.075, 0.03);
    r += (noise(x * 16 + off, y * 16 + 3, f * 16) - 0.5) * 0.0034 * calm * smooth(-0.02, 0.04, f);
    m.add(dx * r + bend * near(x, y, f, 0, -0.012, 0.1, 0.02), dy * r, df * r, c, (a * 0.085) / PORE_TILE, y / PORE_TILE);
    m.face.push(j / COLS, i / ROWS);
  }
  m.grid(0, ROWS, COLS);

  // ---- eyelids: shells over the eyeball that run out into the sockets
  const lash = look.hair.clone().multiplyScalar(0.25);
  for (const side of [-1, 1]) for (const upper of [true, false]) {
    const from = m.pos.length / 3, rows = 9, cols = 20;
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
      const q = (j / cols) * 2 - 1; // nose side to temple side
      const az = q * 1.12, tilt = 0.07 * q - 0.01;
      const edge = upper ? tilt + 0.28 * (1 - abs(q) ** 2.4) - (b.age * 0.045) * max(0, q) : tilt - 0.2 * (1 - abs(q) ** 2.2);
      const v = max(0, (i - 1) / (rows - 1));
      const el = lerp(edge, upper ? 1.3 : -1.25, v);
      const r = EYE.r + (i === 0 ? 0.0001 : 0.0009 + 0.0016 * smooth(0, 0.7, v));
      const x = EYE.x + sin(az) * cos(el) * r, y = EYE.y + sin(el) * r, f = EYE.f + cos(az) * cos(el) * r;
      const c = paint(x * side, y, f, 0.78 - (upper ? 0.4 * smooth(0.25, 0.6, v) : 0.12 * smooth(0.1, 0.5, v)));
      if (i <= 1) {
        if (upper) c.lerp(lash, 0.85);
        else mulTo(c, 1.0, 0.62, 0.58, 0.8); // wet red rim
      }
      m.add(x * side, y, f, c, (x * side) / PORE_TILE, y / PORE_TILE);
    }
    m.grid(from, rows, cols);
    // Lashes.
    for (let i = 0; i < (upper ? 26 : 16); i++) {
      const q = lerp(-0.85, 0.95, (i + rnd() * 0.7) / (upper ? 26 : 16)), az = q * 1.12, tilt = 0.07 * q - 0.01;
      const el = upper ? tilt + 0.28 * (1 - abs(q) ** 2.4) - b.age * 0.045 * max(0, q) : tilt - 0.2 * (1 - abs(q) ** 2.2), r = EYE.r + 0.0008;
      const x = EYE.x + sin(az) * cos(el) * r, y = EYE.y + sin(el) * r, f = EYE.f + cos(az) * cos(el) * r;
      const l = (upper ? 0.0052 : 0.003) * (0.7 + rnd() * 0.5), w = 0.00022, out = q * 0.75 + (rnd() - 0.5) * 0.3, k = hairs.pos.length / 3;
      hairs.add((x - w) * side, y, f, lash, 0.992, 0);
      hairs.add((x + w) * side, y, f, lash, 0.998, 0);
      hairs.add((x + out * l * 0.7) * side, y + (upper ? 0.55 : -0.5) * l, f + 0.75 * l, lash, 0.995, 1);
      for (let n = 0; n < 3; n++) hairs.nor.push(0, 0.4, -0.9);
      hairs.idx.push(k, k + 1, k + 2, k, k + 2, k + 1);
    }
  }

  // ---- ears: a folded rim round a hollow
  if (look.bare) for (const side of [-1, 1]) {
    const at = 1.7, ar = radius(s, -0.01, at);
    const ex = sin(at) * ar - 0.002, ef = cos(at) * ar;
    const from = m.pos.length / 3, rows = 14, cols = 30;
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
      const th = (j / cols) * PI * 2, back = i > 11;
      const q = back ? 1 - (i - 11) * 0.12 : i / 11;
      const fwd = cos(th), up = sin(th);
      const p = fwd * q * 0.0165 * (1 + 0.2 * up), v = up * q * 0.031 - (up < 0 ? 0.001 : 0);
      const rim = smooth(-0.95, -0.4, up + (1 - fwd) * 0.35); // the rim fades out into the lobe
      let h = 0.0045 + 0.0052 * exp(-(((q - 0.9) / 0.1) ** 2)) * rim + 0.0038 * exp(-(((q - 0.58) / 0.11) ** 2)) * smooth(0.3, -0.3, fwd);
      h -= 0.0085 * exp(-((q / 0.36) ** 2));
      h += 0.005 * exp(-(((fwd - 1) / 0.25) ** 2) - (((q - 0.62) / 0.2) ** 2) - (up / 0.35) ** 2);
      if (back) h = 0.0035 - (i - 11) * 0.004;
      const flare = 0.42;
      const x = ex + h + max(0, 0.0165 - p) * flare, f = ef + p, y = -0.001 + v - p * 0.18;
      const c = paint(0.2, y, f, clamp01(0.45 + h * 75));
      mulTo(c, 1.05, 0.78, 0.72, 0.5);
      m.thin.set(m.add(x * side, y, f, c, (p * side) / PORE_TILE, v / PORE_TILE), smooth(0.2, 0.75, q) * smooth(-0.012, 0.004, p));
    }
    m.grid(from, rows, cols);
  }

  // ---- eyeballs
  const eyes = new Mesh();
  const plain = new THREE.Color(1, 1, 1);
  for (const side of [-1, 1]) {
    const from = eyes.pos.length / 3, rows = 9, cols = 20;
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
      const th = (i / rows) * ((100 * PI) / 180), ph = (j / cols) * PI * 2;
      const u = sin(th) * cos(ph), v = sin(th) * sin(ph), w = cos(th);
      const bulge = 1 + 0.035 * smooth(0.55, 0.1, th); // cornea
      eyes.add(EYE.x * side + (u + 0.02 * -side) * EYE.r, EYE.y + v * EYE.r, EYE.f + w * EYE.r * bulge, plain, 0.5 + (cos(ph) * i) / rows / 2, 0.48 + (sin(ph) * i) / rows / 2);
    }
    eyes.grid(from, rows, cols);
  }

  // ---- hair, brows and beard: ribbons laid along the skin
  const skinPt = (el: number, a: number, lift: number) => {
    const r = radius(s, el, a) + lift, c = cos(el);
    return new THREE.Vector3(sin(a) * c * r, sin(el) * r, cos(a) * c * r);
  };
  const side = new THREE.Vector3(), nrm = new THREE.Vector3(), tint = new THREE.Color();
  /** `flow` gives the direction of growth; the strand is kept `lift` off the skin, and pulled back to it by `cling`. */
  const strand = (p: THREE.Vector3, len: number, width: number, steps: number, lift: (t: number) => number, cling: (p: THREE.Vector3) => number, flow: (p: THREE.Vector3, t: number) => THREE.Vector3, shade: number) => {
    const from = hairs.pos.length / 3;
    const cur = p.clone(), dir = new THREE.Vector3(), lock = Math.floor(rnd() * 4) / 4, grey = rnd() < b.age * 0.14 ? 0.1 + rnd() * 0.12 : 0;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      dir.copy(flow(cur, t)).normalize();
      nrm.set(cur.x / 0.0058, (cur.y - 0.02) / 0.0077, cur.z / 0.0085).normalize();
      side.crossVectors(nrm, dir).normalize();
      const w = width * (0.55 + 0.45 * sin(min(1, t * 2.2 + 0.25) * PI * 0.5)) * (1 - t ** 2.2 * 0.92) * 0.5;
      tint.copy(look.hair).lerp(ASH, grey).multiplyScalar(shade * (0.75 + 0.85 * t)); // dark at the root, sun-bleached at the tip
      for (const e of [-1, 1]) {
        hairs.add(cur.x + side.x * w * e, cur.y + side.y * w * e, cur.z + side.z * w * e, tint, lock + (e < 0 ? 0.01 : 0.235), t);
        // Slightly rounded across, so light breaks up into locks.
        hairs.nor.push(nrm.x + side.x * e * 0.45, nrm.y + side.y * e * 0.45, -(nrm.z + side.z * e * 0.45));
      }
      if (k === steps) break;
      const q = from + k * 2;
      hairs.idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); // z is mirrored on output, so wind the other way
      cur.addScaledVector(dir, len / steps);
      const r = cur.length(), el = Math.asin(min(1, max(-1, cur.y / r))), want = radius(s, el, Math.atan2(cur.x, cur.z)) + lift((k + 1) / steps);
      cur.multiplyScalar((r < want ? want : lerp(r, want, cling(cur))) / r);
    }
  };
  /** Points spread evenly over the whole head. */
  const spread = (n: number, visit: (el: number, a: number) => void) => {
    for (let i = 0; i < n; i++) {
      const el = Math.asin(1 - (2 * (i + 0.5)) / n) + (rnd() - 0.5) * 0.02;
      visit(max(-1.5, min(1.5, el)), Math.atan2(sin(i * 2.399963), cos(i * 2.399963)) + (rnd() - 0.5) * 0.03);
    }
  };
  const flowV = new THREE.Vector3();

  if (look.bare) {
    const len = [0.03, 0.062, 0.058, 0.1][style] ?? 0.05, vol = [0.006, 0.012, 0.012, 0.012][style] ?? 0.01;
    spread(style === 0 ? 4600 : 3800, (el, a) => {
      if (el < hairline(style, a) + 0.01) return;
      // Neighbours lean the same way, so hair gathers into locks.
      const lean = noise(sin(a) * 5 + off, el * 6, cos(a) * 5) - 0.5, wave = lean * 24 + rnd() * 0.8, stray = rnd() < 0.045;
      const wild = lean * 1.3 + (rnd() - 0.5) * (stray ? 1.6 : 0.3), l = len * (0.7 + rnd() * 0.6), rise = vol * (0.45 + rnd() * 0.75 + lean * 0.7 + (stray ? 0.9 : 0));
      const front = smooth(0.7, 1.2, 1.9 - abs(a));
      // Long hair keeps falling past the ears and gathers on the shoulders.
      const falls = style === 3 && (abs(a) > 1.05 || el > 1.1);
      const total = falls ? 0.17 + rnd() * 0.05 + max(0, sin(el)) * 0.09 : l;
      strand(skinPt(el, a, 0.003), total, (style === 0 ? 0.0058 : 0.0092) * (stray ? 0.25 : 1), falls ? 10 : style === 0 ? 3 : 4, (t) => 0.004 + rise * sin(min(1, t * 1.6) * PI * 0.5), (p) => (falls ? 0.85 * smooth(-0.03, 0.0, p.y) : 0.6), (p, t) => {
        if (falls) { // back over the ears, then straight down
          const down = smooth(0.03, -0.02, p.y);
          const curl = 0.3 * sin(t * 11 + wave) * smooth(0.15, 0.5, t);
          return flowV.set(p.x * 7 * (1 - down) + wild * 0.25 + curl * abs(cos(a)), -0.35 - down, -0.75 * (1 - down) * smooth(-0.07, 0.03, p.z) - 0.04 + wild * 0.15 + curl * abs(sin(a)));
        }
        flowV.set(p.x, p.y - 0.115, p.z + 0.035); // away from the whorl at the crown
        flowV.normalize();
        if (style === 1 || style === 3) flowV.lerp(tmp.set(p.x * 9, -0.25, -1), front * 0.9); // swept back off the brow
        else if (style === 2) flowV.x += 0.45 * front; // fringe combed across
        flowV.y -= 0.35 + 0.2 * t;
        flowV.x += (wild * (1 - t * 0.5) + 0.35 * sin(t * 7 + wave) * t) * abs(cos(a));
        flowV.z += wild * 0.7 * abs(sin(a));
        return flowV;
      }, 0.75 + rnd() * 0.5);
    });
  }
  if (look.beard > 0) {
    const long = look.beard === 2;
    spread(long ? 9500 : 11000, (el, a) => {
      const p = skinPt(el, a, 0.001);
      if (p.z < -0.005 || beardAt(p.x, p.y, p.z) < 0.55 || p.y < -0.122) return;
      const tash = p.y > -0.056 && abs(p.x) < 0.024;
      const l = (tash ? (long ? 0.02 : 0.011) : long ? 0.019 + 0.017 * smooth(-0.06, -0.1, p.y) : 0.0085) * (0.7 + rnd() * 0.6);
      const wild = rnd() - 0.5, sx = Math.sign(p.x) || 1;
      strand(p, l, long ? 0.0052 : 0.0034, 3, (t) => (long ? 0.0055 : 0.0022) + t * (long ? 0.004 : 0.0015), () => (long ? 0 : 0.5), (q) =>
        tash ? flowV.set(sx * (0.35 + abs(q.x) * 45), -0.75, 0.12) : flowV.set(-q.x * 3 + wild * 0.5, -1, 0.16 + wild * 0.25), 0.7 + rnd() * 0.55);
    });
  }
  // Brows: thick at the nose, thin toward the temple.
  for (const e of [-1, 1]) for (let i = 0; i < 230; i++) {
    const t = rnd(), w = lerp(0.0048, 0.0022, t);
    const x = lerp(0.0095, 0.05, t), y = along([[0, 0.0235], [0.55, 0.0318], [1, 0.0268]], t) + (rnd() - 0.5) * w * 1.6;
    let f = 0.085;
    for (let k = 0; k < 4; k++) f *= radius(s, Math.atan2(y, hypot(x, f)), Math.atan2(x, f)) / hypot(x, y, f) * 0.5 + 0.5;
    const el = Math.atan2(y, hypot(x, f)), a = Math.atan2(x, f) * e;
    strand(skinPt(el, a, 0.0008), 0.0095 * (0.7 + rnd() * 0.5), 0.0021, 2, (q) => 0.0014 + q * 0.0008, () => 0.8, () => flowV.set(e, lerp(0.9, -0.25, smooth(0, 0.6, t)) + (rnd() - 0.5) * 0.3, 0), 0.6 + rnd() * 0.4);
  }

  const maps = paintFace(look, s, rnd);
  const colour = look.seed % 5 === 0 ? '#5f7d8c' : look.seed % 5 === 1 ? '#6b6a42' : look.seed % 5 === 2 ? '#7a8478' : '#4a2c17';
  const skin = m.build();
  // Share normals across the seam at the back of the head.
  const n = skin.attributes.normal;
  for (let i = 0; i <= ROWS; i++) {
    const p = i * (COLS + 1), q = p + COLS;
    const x = n.getX(p) + n.getX(q), y = n.getY(p) + n.getY(q), z = n.getZ(p) + n.getZ(q), l = hypot(x, y, z) || 1;
    n.setXYZ(p, x / l, y / l, z / l);
    n.setXYZ(q, x / l, y / l, z / l);
  }
  return { skin, eyes: eyes.build(), hair: hairs.idx.length ? hairs.build() : null, eyeMap: eyeMap(colour), poreMap: poreMap(), hairMap: fibreMap(), maps };
}
const tmp = new THREE.Vector3();
const ASH = new THREE.Color(0.32, 0.31, 0.3);
