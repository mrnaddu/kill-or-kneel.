import * as THREE from 'three';
import { addFlexMap } from './anatomy';
import { HIP_X } from './layout';
import { clamp01, smooth } from '../core/maths';

/**
 * Waist to ankles as one continuous surface: pelvis, seat, thighs, knees and calves
 * blended in a distance field, so hips and legs flow into each other. Rest pose,
 * fighter frame, metres (front = -z).
 */

const { abs, max, min, sqrt, hypot, sin, cos } = Math;
const smin = (a: number, b: number, k: number) => {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
};
const egg = (x: number, y: number, f: number, cx: number, cy: number, cf: number, rx: number, ry: number, rf: number) => {
  const px = (x - cx) / rx, py = (y - cy) / ry, pf = (f - cf) / rf;
  const k0 = sqrt(px * px + py * py + pf * pf);
  const k1 = sqrt((px / rx) ** 2 + (py / ry) ** 2 + (pf / rf) ** 2);
  return k1 < 1e-6 ? -min(rx, ry, rf) : (k0 * (k0 - 1)) / k1;
};
const rod = (x: number, y: number, f: number, ax: number, ay: number, af: number, bx: number, by: number, bf: number, ra: number, rb: number) => {
  const dx = bx - ax, dy = by - ay, df = bf - af;
  const t = clamp01(((x - ax) * dx + (y - ay) * dy + (f - af) * df) / (dx * dx + dy * dy + df * df));
  return hypot(x - ax - dx * t, y - ay - dy * t, f - af - df * t) - (ra + (rb - ra) * t);
};

const H = HIP_X;
/** Signed distance; `f` is forward. */
function bodyAt(xs: number, y: number, f: number) {
  const x = abs(xs);
  let d = egg(x, y, f, 0, 1.08, 0, 0.143, 0.19, 0.099); // waist
  d = smin(d, egg(x, y, f, 0, 0.925, -0.004, 0.152, 0.115, 0.1), 0.06); // pelvis
  d = smin(d, egg(x, y, f, 0.062, 0.89, -0.05, 0.064, 0.07, 0.052), 0.045); // seat
  d = smin(d, rod(x, y, f, H - 0.006, 0.86, -0.004, H, 0.5, 0.004, 0.083, 0.055), 0.045); // thigh
  d = smin(d, egg(x, y, f, H + 0.004, 0.7, 0.024, 0.058, 0.17, 0.049), 0.04); // front of the thigh
  d = smin(d, egg(x, y, f, H - 0.002, 0.69, -0.027, 0.05, 0.15, 0.043), 0.04); // hamstrings
  d = smin(d, egg(x, y, f, H + 0.002, 0.474, 0.017, 0.046, 0.045, 0.041), 0.03); // knee
  d = smin(d, rod(x, y, f, H, 0.45, 0.002, H, 0.09, -0.008, 0.05, 0.036), 0.03); // shin
  d = smin(d, egg(x, y, f, H + 0.004, 0.34, -0.028, 0.045, 0.088, 0.038), 0.035); // calf
  d = smin(d, egg(x, y, f, H - 0.01, 0.325, -0.021, 0.041, 0.08, 0.036), 0.03);
  return d;
}

/** Distance from a vertical axis at (cx, 0) to the outermost skin, looking along angle a (0 = front, + toward the right). */
export function lowerBodyRadius(cx: number, y: number, a: number, side = 0) {
  const dx = sin(a), df = cos(a);
  let t = 0.34;
  for (let k = 0; k < 48 && t > 0.01; k++) {
    let d = bodyAt(cx + dx * t, y, df * t);
    // For a single leg, keep to its own side of the body.
    if (side) d = max(d, -(cx + dx * t) * side);
    if (d < 0.0002) break;
    t -= d * 0.9;
  }
  return t;
}

/** Bones the surface follows, in the order `lowerBodyWeights` returns them. */
export const LOWER_BONES = ['Hips', 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR'];
export function lowerBodyWeights(p: THREE.Vector3): number[] {
  const thigh = 1 - smooth(0.76, 0.96, p.y), right = smooth(-0.03, 0.03, p.x);
  const shin = 1 - smooth(0.415, 0.53, p.y);
  return [1 - thigh, thigh * (1 - shin) * (1 - right), thigh * (1 - shin) * right, thigh * shin * (1 - right), thigh * shin * right];
}

const BOOT_TOP = 0.4;
let built: { hose: THREE.BufferGeometry; boots: THREE.BufferGeometry } | null = null;
/** The surface as hose above the boot line and boot shafts below it. The caller owns the copies. */
export function buildLowerBody() {
  built ??= polygonise();
  return { hose: built.hose.clone(), boots: built.boots.clone() };
}

/** Surface nets: one vertex per grid cell the skin passes through. The waist and ankles are left open. */
function polygonise() {
  const S = 0.0135, x0 = -0.2, y0 = 0.075, z0 = -0.15;
  const nx = Math.ceil(0.4 / S), ny = Math.ceil((1.06 - y0) / S), nz = Math.ceil(0.31 / S);
  const val = new Float32Array((nx + 1) * (ny + 1) * (nz + 1));
  const at = (i: number, j: number, k: number) => i + (nx + 1) * (j + (ny + 1) * k);
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) val[at(i, j, k)] = bodyAt(x0 + i * S, y0 + j * S, -(z0 + k * S));
  const pos: number[] = [], nor: number[] = [];
  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const cid = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const g = [0, 0, 0];
  const grad = (x: number, y: number, z: number) => {
    const e = 0.0015;
    g[0] = bodyAt(x + e, y, -z) - bodyAt(x - e, y, -z);
    g[1] = bodyAt(x, y + e, -z) - bodyAt(x, y - e, -z);
    g[2] = bodyAt(x, y, -z - e) - bodyAt(x, y, -z + e);
    const l = hypot(g[0], g[1], g[2]) || 1;
    g[0] /= l;
    g[1] /= l;
    g[2] /= l;
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let n = 0, x = 0, y = 0, z = 0;
    const edge = (a: number[], b: number[]) => {
      const va = val[at(i + a[0], j + a[1], k + a[2])], vb = val[at(i + b[0], j + b[1], k + b[2])];
      if (va < 0 === vb < 0) return;
      const t = va / (va - vb);
      x += a[0] + (b[0] - a[0]) * t;
      y += a[1] + (b[1] - a[1]) * t;
      z += a[2] + (b[2] - a[2]) * t;
      n++;
    };
    for (const u of [0, 1]) for (const v of [0, 1]) {
      edge([0, u, v], [1, u, v]);
      edge([u, 0, v], [u, 1, v]);
      edge([u, v, 0], [u, v, 1]);
    }
    if (!n) continue;
    x = x0 + (i + x / n) * S;
    y = y0 + (j + y / n) * S;
    z = z0 + (k + z / n) * S;
    for (let pass = 0; pass < 2; pass++) { // settle exactly onto the skin
      const d = bodyAt(x, y, -z);
      grad(x, y, z);
      x -= g[0] * d;
      y -= g[1] * d;
      z -= g[2] * d;
    }
    cell[cid(i, j, k)] = pos.length / 3;
    pos.push(x, y, z);
    nor.push(g[0], g[1], g[2]);
  }
  const hose: number[] = [], boots: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, inside: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const y = (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1] + pos[d * 3 + 1]) / 4;
    (y < BOOT_TOP ? boots : hose).push(...(inside ? [a, b, c, a, c, d] : [a, c, b, a, d, c]));
  };
  for (let k = 1; k < nz; k++) for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) {
    const v = val[at(i, j, k)] < 0;
    if (v !== val[at(i + 1, j, k)] < 0) quad(cell[cid(i, j - 1, k - 1)], cell[cid(i, j, k - 1)], cell[cid(i, j, k)], cell[cid(i, j - 1, k)], v);
    if (v !== val[at(i, j + 1, k)] < 0) quad(cell[cid(i - 1, j, k - 1)], cell[cid(i - 1, j, k)], cell[cid(i, j, k)], cell[cid(i, j, k - 1)], v);
    if (v !== val[at(i, j, k + 1)] < 0) quad(cell[cid(i - 1, j - 1, k)], cell[cid(i, j - 1, k)], cell[cid(i, j, k)], cell[cid(i - 1, j, k)], v);
  }
  const make = (idx: number[]) => {
    // Keep only the vertices this part uses.
    const map = new Map<number, number>(), p: number[] = [], n: number[] = [];
    const index = idx.map((v) => {
      let m = map.get(v);
      if (m === undefined) {
        map.set(v, (m = map.size));
        p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        n.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]);
      }
      return m;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    geo.setIndex(index);
    // Bent leg: thigh and calf bunch up, cloth creases behind the knee and across the groin.
    const near = (y: number, c: number, w: number) => Math.exp(-(((y - c) / w) ** 2));
    addFlexMap(geo, 1, (i) => {
      const x = p[i * 3], y = p[i * 3 + 1], nf = -n[i * 3 + 2];
      const front = max(0, nf), rear = max(0, -nf);
      const d = 0.009 * front * near(y, 0.68, 0.11) + 0.006 * rear * near(y, 0.66, 0.1) + 0.01 * rear * near(y, 0.335, 0.06)
        + 0.0075 * near(y, 0.475, 0.075) * sin(y * 165 + x * 14) * (0.2 + 0.8 * rear)
        + 0.006 * near(y, 0.83, 0.06) * sin(y * 150 + abs(x) * 60) * front;
      const right = smooth(-0.02, 0.02, x);
      return [0, 0, d * right, d * (1 - right)];
    });
    return geo;
  };
  return { hose: make(hose), boots: make(boots) };
}
