import { clamp01 } from './maths';

/**
 * Sculpting with blended shapes: a body is a list of eggs and tapering rods that melt into each other, turned into one
 * smooth skin. Shapes are given for the right half and mirrored. Points are [right, up, forward] in metres.
 */
export type P3 = readonly [number, number, number];
export interface Shape {
  /** An egg at `at` with these half sizes, or a rod from `at` to `to` this thick at either end. */
  at: P3; size?: P3; to?: P3; thick?: readonly [number, number];
  /** Eggs: nose tipped down by this many radians. */
  tip?: number;
  /** Eggs: front end turned outward by this many radians. */
  turn?: number;
  /** Width over height of a rod. */
  flat?: number;
  /** How far it melts into what came before. */
  blend?: number;
  /** Carve it out instead. */
  cut?: boolean;
}
export type Field = (x: number, y: number, f: number) => number;

const { abs, max, min, sqrt, hypot, sin, cos } = Math;

export function field(shapes: readonly Shape[]): Field {
  const all = shapes.map((s) => {
    const k = s.blend ?? 0.05, [ax, ay, af] = s.at;
    if (s.size) {
      const [rx, ry, rf] = s.size, ct = cos(s.tip ?? 0), st = sin(s.tip ?? 0), cy = cos(s.turn ?? 0), sy = sin(s.turn ?? 0);
      const d: Field = (x, y, f) => {
        let px = x - ax, py = y - ay, pf = f - af;
        if (sy) [px, pf] = [px * cy - pf * sy, px * sy + pf * cy];
        if (st) [py, pf] = [py * ct + pf * st, pf * ct - py * st];
        px /= rx; py /= ry; pf /= rf;
        const k0 = sqrt(px * px + py * py + pf * pf), k1 = sqrt((px / rx) ** 2 + (py / ry) ** 2 + (pf / rf) ** 2);
        return k1 < 1e-6 ? -min(rx, ry, rf) : (k0 * (k0 - 1)) / k1;
      };
      return { d, k, cut: !!s.cut, c: s.at, r: max(rx, ry, rf) };
    }
    const [bx, by, bf] = s.to!, [ra, rb] = s.thick!, w = s.flat ?? 1;
    const dx = bx - ax, dy = by - ay, df = bf - af, ll = dx * dx + dy * dy + df * df;
    const d: Field = (x, y, f) => {
      const t = clamp01(((x - ax) * dx + (y - ay) * dy + (f - af) * df) / ll);
      return (hypot((x - ax - dx * t) / w, y - ay - dy * t, f - af - df * t) - (ra + (rb - ra) * t)) * min(1, w);
    };
    return { d, k, cut: !!s.cut, c: [(ax + bx) / 2, (ay + by) / 2, (af + bf) / 2] as P3, r: sqrt(ll) / 2 + max(ra, rb) * max(1, w) };
  });
  return (xs, y, f) => {
    const x = abs(xs);
    let d = 1e3;
    for (const s of all) {
      const far = hypot(x - s.c[0], y - s.c[1], f - s.c[2]) - s.r; // too far off to matter?
      if (s.cut) {
        if (far > -d + s.k) continue;
        const e = -s.d(x, y, f), h = max(s.k - abs(d - e), 0) / s.k;
        d = max(d, e) + h * h * s.k * 0.25;
      } else {
        if (far > d + s.k) continue;
        const e = s.d(x, y, f), h = max(s.k - abs(d - e), 0) / s.k;
        d = min(d, e) - h * h * s.k * 0.25;
      }
    }
    return d;
  };
}

export interface Skin { pos: number[]; nor: number[]; idx: number[] }

/**
 * The surface of a field inside a box, as an even net of small squares (each `cell` across). Only looks closely where the
 * surface can be. Positions come out in the fighter frame, where forward is -z.
 */
export function wrap(d: Field, lo: P3, hi: P3, cell: number, into: Skin = { pos: [], nor: [], idx: [] }): Skin {
  const B = 6, n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / cell / B) * B + 1), [nx, ny, nf] = n;
  const v = new Float32Array(nx * ny * nf).fill(1), at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const half = (B * cell) / 2, reach = half * 1.75 + cell;
  for (let k0 = 0; k0 < nf - 1; k0 += B) for (let j0 = 0; j0 < ny - 1; j0 += B) for (let i0 = 0; i0 < nx - 1; i0 += B) {
    const c = d(lo[0] + i0 * cell + half, lo[1] + j0 * cell + half, lo[2] + k0 * cell + half);
    if (abs(c) > reach * 1.3) {
      if (c < 0) for (let k = k0; k <= k0 + B; k++) for (let j = j0; j <= j0 + B; j++) for (let i = i0; i <= i0 + B; i++) if (v[at(i, j, k)] === 1) v[at(i, j, k)] = -1;
      continue;
    }
    for (let k = k0; k <= k0 + B; k++) for (let j = j0; j <= j0 + B; j++) for (let i = i0; i <= i0 + B; i++) {
      v[at(i, j, k)] = d(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
    }
  }
  const { pos, nor, idx } = into, id = new Int32Array(v.length).fill(-1), e = 0.0025;
  for (let k = 0; k < nf - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let x = 0, y = 0, f = 0, hits = 0;
    const edge = (a: number, b: number, ox: number, oy: number, of: number, axis: number) => {
      const p = v[a], q = v[b];
      if (p < 0 === q < 0) return;
      const t = p / (p - q);
      x += ox + (axis === 0 ? t : 0);
      y += oy + (axis === 1 ? t : 0);
      f += of + (axis === 2 ? t : 0);
      hits++;
    };
    for (let s = 0; s < 4; s++) {
      const a = s & 1, b = s >> 1;
      edge(at(i, j + a, k + b), at(i + 1, j + a, k + b), 0, a, b, 0);
      edge(at(i + a, j, k + b), at(i + a, j + 1, k + b), a, 0, b, 1);
      edge(at(i + a, j + b, k), at(i + a, j + b, k + 1), a, b, 0, 2);
    }
    if (!hits) continue;
    let px = lo[0] + (i + x / hits) * cell, py = lo[1] + (j + y / hits) * cell, pf = lo[2] + (k + f / hits) * cell;
    let gx = 0, gy = 0, gf = 0;
    for (let r = 0; r < 2; r++) { // settle onto the true surface
      gx = d(px + e, py, pf) - d(px - e, py, pf);
      gy = d(px, py + e, pf) - d(px, py - e, pf);
      gf = d(px, py, pf + e) - d(px, py, pf - e);
      const l = hypot(gx, gy, gf) || 1, s = max(-cell, min(cell, d(px, py, pf)));
      gx /= l; gy /= l; gf /= l;
      if (r) break;
      px -= gx * s; py -= gy * s; pf -= gf * s;
    }
    id[at(i, j, k)] = pos.length / 3;
    pos.push(px, py, -pf);
    nor.push(gx, gy, -gf);
  }
  const quad = (a: number, b: number, c: number, q: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || q < 0) return;
    if (flip) idx.push(a, b, c, a, c, q);
    else idx.push(a, c, b, a, q, c);
  };
  for (let k = 1; k < nf - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const p = v[at(i, j, k)] < 0;
    if (p !== v[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !p);
    if (p !== v[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !p);
    if (p !== v[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !p);
  }
  return into;
}
