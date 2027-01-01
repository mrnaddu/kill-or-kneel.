import * as THREE from 'three';
import type { ArmorTier } from './loadout';
import { curve, smooth } from '../core/maths';
import { WRIST_TO_GRIP } from './layout';

/**
 * Turns the simple source model into a believable body: smooths its few hundred
 * vertices, then shapes thighs, knees, calves, arms and trunk to human contours.
 * Hands are built separately, closed round the weapon's grip.
 */

const bump = (x: number, centre: number, width: number) => Math.exp(-(((x - centre) / width) ** 2));

// ---------------------------------------------------------------- smoothing

/** Remove triangles that belong entirely to the given bones (feet and hands are rebuilt). */
/** Everything below the waist goes too: lowerbody.ts replaces it. `bare`: material slots where any touch of `whole` bones is enough, so no scrap of old skin shows beside the new head. */
export function dropBones(geo: THREE.BufferGeometry, bones: THREE.Bone[], match: RegExp, whole: RegExp, bare: number[]) {
  const drop = bones.map((b) => match.test(b.name));
  const { skinIndex, skinWeight } = geo.attributes;
  const index = geo.index!;
  const legs = bones.map((b) => /^(Body|Hips|UpperLeg|LowerLeg|Foot)/.test(b.name));
  const scrap = bones.map((b) => whole.test(b.name));
  const share = (v: number, on = drop) => {
    let w = 0;
    for (let k = 0; k < 4; k++) if (on[skinIndex.getComponent(v, k)]) w += skinWeight.getComponent(v, k);
    return w;
  };
  const out: number[] = [];
  const groups = geo.groups.map((g) => {
    const start = out.length;
    for (let k = g.start; k < g.start + g.count; k += 3) {
      const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      if (share(tri[0]) + share(tri[1]) + share(tri[2]) >= 2.4) continue;
      if (share(tri[0], legs) + share(tri[1], legs) + share(tri[2], legs) > 2.6) continue;
      if (bare.includes(g.materialIndex ?? 0) && tri.some((v) => share(v, scrap) > 0.05)) continue;
      out.push(...tri);
    }
    return { start, count: out.length - start, mat: g.materialIndex ?? 0 };
  });
  // What little is left of a hand or foot now belongs to the forearm or shin above it.
  const heir = bones.map((b, i) => {
    // The source rig hangs its feet off the root, so shins are found by name. Hands go by
    // parent, because the rig has its left and right thumbs named the wrong way round.
    let p: THREE.Object3D | null = b;
    if (b.name.startsWith('Foot') && match.test(b.name)) p = bones.find((q) => q.name === b.name.replace('Foot', 'LowerLeg')) ?? b;
    else while (p && match.test(p.name)) p = p.parent;
    const j = bones.indexOf(p as THREE.Bone);
    return j < 0 ? i : j;
  });
  for (let v = 0; v < skinIndex.count; v++) for (let k = 0; k < 4; k++) skinIndex.setComponent(v, k, heir[skinIndex.getComponent(v, k)]);
  geo.setIndex(out);
  geo.clearGroups();
  for (const g of groups) if (g.count) geo.addGroup(g.start, g.count, g.mat);
}

/** One round of Loop subdivision on a welded, skinned mesh. Material groups are kept. */
export function subdivide(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = geo.attributes.position;
  const index = geo.index!;
  const n = src.count;
  const pos: number[] = [];
  for (let i = 0; i < n; i++) pos.push(src.getX(i), src.getY(i), src.getZ(i));
  const skins: Map<number, number>[] = [];
  for (let i = 0; i < n; i++) {
    const m = new Map<number, number>();
    for (let k = 0; k < 4; k++) {
      const w = geo.attributes.skinWeight.getComponent(i, k);
      if (w > 0) m.set(geo.attributes.skinIndex.getComponent(i, k), (m.get(geo.attributes.skinIndex.getComponent(i, k)) ?? 0) + w);
    }
    skins.push(m);
  }
  interface Edge { a: number; b: number; opp: number[]; id: number }
  const edges = new Map<number, Edge>();
  const edge = (a: number, b: number) => edges.get(a < b ? a * n + b : b * n + a)!;
  for (let k = 0; k < index.count; k += 3) {
    const t = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    for (let e = 0; e < 3; e++) {
      const a = t[e], b = t[(e + 1) % 3], key = a < b ? a * n + b : b * n + a;
      const found = edges.get(key);
      if (found) found.opp.push(t[(e + 2) % 3]);
      else edges.set(key, { a, b, opp: [t[(e + 2) % 3]], id: 0 });
    }
  }
  const near: number[][] = Array.from({ length: n }, () => []);
  const rim: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges.values()) {
    near[e.a].push(e.b);
    near[e.b].push(e.a);
    if (e.opp.length === 1) {
      rim[e.a].push(e.b);
      rim[e.b].push(e.a);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const ring = rim[i].length ? rim[i] : near[i];
    const k = ring.length;
    const beta = rim[i].length ? (k === 2 ? 1 / 8 : 0) : k === 3 ? 3 / 16 : k ? 3 / (8 * k) : 0;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (const j of ring) sum += pos[j * 3 + c];
      out.push(pos[i * 3 + c] * (1 - k * beta) + sum * beta);
    }
  }
  let id = n;
  for (const e of edges.values()) {
    e.id = id++;
    const inner = e.opp.length === 2;
    for (let c = 0; c < 3; c++) {
      const ends = pos[e.a * 3 + c] + pos[e.b * 3 + c];
      out.push(inner ? ends * 0.375 + (pos[e.opp[0] * 3 + c] + pos[e.opp[1] * 3 + c]) * 0.125 : ends / 2);
    }
    const m = new Map<number, number>();
    for (const s of [skins[e.a], skins[e.b]]) for (const [bone, w] of s) m.set(bone, (m.get(bone) ?? 0) + w / 2);
    skins.push(m);
  }
  const idx: number[] = [];
  for (let k = 0; k < index.count; k += 3) {
    const a = index.getX(k), b = index.getX(k + 1), c = index.getX(k + 2);
    const ab = edge(a, b).id, bc = edge(b, c).id, ca = edge(c, a).id;
    idx.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }
  const si = new Uint16Array(id * 4), sw = new Float32Array(id * 4);
  skins.forEach((m, i) => {
    const top = [...m].sort((p, q) => q[1] - p[1]).slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0) || 1;
    top.forEach(([bone, w], k) => {
      si[i * 4 + k] = bone;
      sw[i * 4 + k] = w / total;
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(idx);
  for (const gr of geo.groups) g.addGroup(gr.start * 4, gr.count * 4, gr.materialIndex);
  return g;
}

// ---------------------------------------------------------------- shaping

/** Split every edge whose two ends both pass `near`, so that part of a skinned mesh can bend and crease finely. */
export function refineNear(geo: THREE.BufferGeometry, near: (i: number) => boolean): THREE.BufferGeometry {
  const { position, skinIndex, skinWeight } = geo.attributes, index = geo.index!, n = position.count;
  const on = Array.from({ length: n }, (_, i) => near(i));
  const pos = Array.from(position.array), si: number[] = Array.from(skinIndex.array), sw: number[] = Array.from(skinWeight.array);
  const halves = new Map<number, number>();
  const half = (a: number, b: number) => {
    if (!on[a] || !on[b]) return -1;
    const key = a < b ? a * n + b : b * n + a, had = halves.get(key);
    if (had !== undefined) return had;
    const id = pos.length / 3, share = new Map<number, number>();
    for (let c = 0; c < 3; c++) pos.push((pos[a * 3 + c] + pos[b * 3 + c]) / 2);
    for (const v of [a, b]) for (let k = 0; k < 4; k++) if (sw[v * 4 + k] > 0) share.set(si[v * 4 + k], (share.get(si[v * 4 + k]) ?? 0) + sw[v * 4 + k] / 2);
    const top = [...share].sort((p, q) => q[1] - p[1]).slice(0, 4), total = top.reduce((s, [, w]) => s + w, 0) || 1;
    for (let k = 0; k < 4; k++) {
      si.push(top[k]?.[0] ?? 0);
      sw.push((top[k]?.[1] ?? 0) / total);
    }
    halves.set(key, id);
    return id;
  };
  const out: number[] = [];
  const groups = geo.groups.map((g) => {
    const start = out.length;
    for (let k = g.start; k < g.start + g.count; k += 3) {
      let [a, b, c] = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      let ab = half(a, b), bc = half(b, c), ca = half(c, a);
      const cuts = +(ab >= 0) + +(bc >= 0) + +(ca >= 0);
      if (cuts === 3) out.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
      else if (cuts === 1) {
        while (ab < 0) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
        out.push(a, ab, c, ab, b, c);
      } else out.push(a, b, c); // two cuts cannot happen: they would mean all three corners are near
    }
    return { start, count: out.length - start, mat: g.materialIndex ?? 0 };
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(out);
  for (const q of groups) g.addGroup(q.start, q.count, q.mat);
  return g;
}

/** Give the triangles held by `match` bones the material most of them already have: sleeves reach the wrist. */
export function oneCloth(geo: THREE.BufferGeometry, bones: THREE.Bone[], match: RegExp) {
  const { skinIndex, skinWeight } = geo.attributes, index = geo.index!, on = bones.map((b) => match.test(b.name));
  const held = (v: number) => [0, 1, 2, 3].reduce((w, k) => w + (on[skinIndex.getComponent(v, k)] ? skinWeight.getComponent(v, k) : 0), 0);
  const lots = new Map<number, number[]>(), arm: number[] = [], votes = new Map<number, number>();
  for (const g of geo.groups) {
    const mat = g.materialIndex ?? 0, lot = lots.get(mat) ?? [];
    lots.set(mat, lot);
    for (let k = g.start; k < g.start + g.count; k += 3) {
      const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      if (held(tri[0]) + held(tri[1]) + held(tri[2]) < 2) { lot.push(...tri); continue; }
      arm.push(...tri);
      votes.set(mat, (votes.get(mat) ?? 0) + 1);
    }
  }
  const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (best !== undefined) lots.get(best)!.push(...arm);
  const all: number[] = [];
  geo.clearGroups();
  for (const [mat, lot] of lots) if (lot.length) {
    geo.addGroup(all.length, lot.length, mat);
    for (const i of lot) all.push(i);
  }
  geo.setIndex(all);
}

/** Arm radius from shoulder (0) through elbow (1) to wrist (2), including a sleeve. */
const ARM = [[0, 0.06], [0.2, 0.057], [0.5, 0.051], [0.84, 0.0425], [1, 0.041], [1.2, 0.0455], [1.32, 0.0452], [1.65, 0.038], [2, 0.031]] as const;
export const armRadius = (u: number) => curve(ARM, u);
/** Forearm radius from elbow (0) to wrist (1), for fitting sleeves and vambraces. */
export const forearmRadius = (q: number) => curve(ARM, 1 + q);
/** Trunk half-width and half-depth from the hips (0) to the base of the neck (1). */
const WIDTH = [[-0.2, 0.172], [0, 0.172], [0.15, 0.16], [0.3, 0.146], [0.5, 0.16], [0.72, 0.178], [0.9, 0.172]] as const;
const DEPTH = [[-0.2, 0.118], [0, 0.12], [0.15, 0.108], [0.3, 0.099], [0.5, 0.109], [0.72, 0.117], [0.9, 0.104]] as const;

/** Even out bumps: move each point part-way to the average of its neighbours, scaled by `amount`. */
function relax(index: THREE.BufferAttribute, pts: THREE.Vector3[], amount: number[], passes: number) {
  const near: Set<number>[] = pts.map(() => new Set());
  for (let k = 0; k < index.count; k += 3) {
    const a = index.getX(k), b = index.getX(k + 1), c = index.getX(k + 2);
    near[a].add(b).add(c);
    near[b].add(a).add(c);
    near[c].add(a).add(b);
  }
  for (let pass = 0; pass < passes; pass++) {
    const old = pts.map((p) => p.clone());
    const mean = new THREE.Vector3();
    pts.forEach((p, i) => {
      if (amount[i] < 0.02 || !near[i].size) return;
      mean.set(0, 0, 0);
      for (const j of near[i]) mean.add(old[j]);
      p.lerp(mean.divideScalar(near[i].size), 0.5 * amount[i]);
    });
  }
}

/** `toMetres` maps raw geometry into an upright frame in metres with the model facing +Z. */
export function sculpt(geo: THREE.BufferGeometry, bones: THREE.Bone[], toMetres: THREE.Matrix4, joint: (name: string) => THREE.Vector3) {
  const { position, skinIndex, skinWeight } = geo.attributes;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < position.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(toMetres));
  const weights = (match: RegExp) => {
    const on = bones.map((b) => match.test(b.name));
    return pts.map((_, i) => {
      let w = 0;
      for (let k = 0; k < 4; k++) if (on[skinIndex.getComponent(i, k)]) w += skinWeight.getComponent(i, k);
      return w;
    });
  };
  /** Share a vertex afresh among a limb's own bones: `shares` add up to 1, and other bones keep `others` of the hold they have on it. */
  const rebend = (i: number, limbBones: number[], shares: number[], others: number) => {
    let sum = 0;
    for (let k = 0; k < 4; k++) if (limbBones.includes(skinIndex.getComponent(i, k))) {
      sum += skinWeight.getComponent(i, k);
      skinWeight.setComponent(i, k, 0);
    } else {
      const w = skinWeight.getComponent(i, k);
      sum += w * (1 - others);
      skinWeight.setComponent(i, k, w * others);
    }
    const free = [0, 1, 2, 3].filter((k) => skinWeight.getComponent(i, k) === 0);
    const want = limbBones.map((bone, n) => ({ bone, w: shares[n] })).filter((q) => q.w > 0).sort((p, q) => q.w - p.w).slice(0, free.length);
    const total = want.reduce((t, q) => t + q.w, 0);
    want.forEach(({ bone, w }, n) => {
      skinIndex.setComponent(i, free[n], bone);
      skinWeight.setComponent(i, free[n], (sum * w) / total);
    });
  };
  const axis = new THREE.Vector3(), rel = new THREE.Vector3(), foot = new THREE.Vector3();
  /** Reshape a two-bone limb round its own centre line, and make it bend at the joint only. */
  /** Displacement at full bend for the right and left arm. */
  const armFlex = [new Float32Array(position.count), new Float32Array(position.count)];
  const limb = (w: number[], upper: string, lower: string, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, from: number, to: number, radius: (u: number, front: number, outer: number) => number) => {
    const iu = bones.findIndex((q) => q.name === upper), il = bones.findIndex((q) => q.name === lower), ie = bones.findIndex((q) => q.name === lower.replace('LowerArm', 'Elbow'));
    pts.forEach((p, i) => {
      if (w[i] < 0.02) return;
      const along = (s: THREE.Vector3, e: THREE.Vector3) => {
        axis.subVectors(e, s);
        return rel.subVectors(p, s).dot(axis) / axis.lengthSq();
      };
      let u = along(a, b);
      if (u > 1) u = 1 + Math.max(0, along(b, c));
      const [s, e, t] = u <= 1 ? [a, b, u] : [b, c, Math.min(1, u - 1)];
      const free = smooth(0.12, 0.38, u); // clear of the shoulder, the arm moves as one
      const over = 1 - smooth(0.8, 1, u), under = smooth(1, 1.2, u);
      rebend(i, [iu, ie, il], [over, 1 - over - under, under], 1 - free);
      foot.lerpVectors(s, e, t);
      rel.subVectors(p, foot);
      if (u > 2) { // past the wrist or ankle: finish in a clean ring
        axis.subVectors(e, s).normalize();
        rel.addScaledVector(axis, -rel.dot(axis));
      }
      const r = rel.length();
      if (r < 1e-5) return;
      rel.divideScalar(r);
      const k = (w[i] + (1 - w[i]) * free) * smooth(from, to, u);
      if (/Arm/.test(upper)) {
        const front = Math.max(0, rel.z), rear = Math.max(0, -rel.z);
        armFlex[upper.endsWith('R') ? 0 : 1][i] = k * (
          0.013 * front * bump(u, 0.52, 0.2) + 0.004 * rear * bump(u, 0.45, 0.2) + 0.006 * bump(u, 1.24, 0.16) // biceps, triceps, forearm
          + 0.013 * rear * rear * bump(u, 1, 0.075) - 0.003 * rear * bump(u, 0.83, 0.07) // the point of the elbow, and the tendon running flat into it
          - 0.007 * front * bump(u, 1, 0.055) // the crook
          + 0.0058 * bump(u, 1, 0.26) * Math.sin((u - 1) * 58 + rel.y * 2.2) * (0.2 + 0.8 * front)); // the sleeve bunching up in the crook
      }
      p.copy(foot).addScaledVector(rel, r + (radius(u, rel.z, rel.y) - r) * k);
    });
  };

  // Trunk first, so hips and shoulders blend into the finished limbs.
  const trunk = weights(/^(Body|Hips|Abdomen|Torso)$/);
  const y0 = joint('Hips').y, y1 = joint('Neck').y;
  const N = 24;
  const bins = Array.from({ length: N + 1 }, () => ({ x: 0, lo: 0, hi: 0 }));
  const at = (y: number) => Math.min(N, Math.max(0, (((y - y0) / (y1 - y0) + 0.2) / 1.2) * N));
  pts.forEach((p, i) => {
    if (trunk[i] < 0.6) return;
    const b = bins[Math.round(at(p.y))];
    b.x = Math.max(b.x, Math.abs(p.x));
    b.lo = Math.min(b.lo, p.z);
    b.hi = Math.max(b.hi, p.z);
  });
  for (let i = 0; i <= N; i++) if (!bins[i].x) bins[i] = { ...(bins.slice(0, i).reverse().find((b) => b.x) ?? bins.slice(i).find((b) => b.x) ?? { x: 0.15, lo: -0.1, hi: 0.1 }) };
  for (let pass = 0; pass < 2; pass++) {
    const old = bins.map((b) => ({ ...b }));
    for (let i = 1; i < N; i++) for (const k of ['x', 'lo', 'hi'] as const) bins[i][k] = (old[i - 1][k] + old[i][k] * 2 + old[i + 1][k]) / 4;
  }
  pts.forEach((p, i) => {
    if (trunk[i] < 0.02) return;
    const f = at(p.y), b = bins[Math.min(N - 1, Math.floor(f))], c = bins[Math.min(N, Math.floor(f) + 1)], t = f - Math.floor(f);
    const v = (p.y - y0) / (y1 - y0);
    const half = b.x + (c.x - b.x) * t, lo = b.lo + (c.lo - b.lo) * t, hi = b.hi + (c.hi - b.hi) * t;
    const k = trunk[i] * (1 - smooth(0.86, 1, v)) * smooth(-0.4, -0.12, v);
    const unit = (q: number) => (Math.abs(q) < 0.7 ? q : Math.sign(q) * (0.7 + 0.3 * Math.tanh((Math.abs(q) - 0.7) / 0.3)));
    const mid = (lo + hi) / 2;
    const x = unit(p.x / half) * curve(WIDTH, v);
    let z = unit((p.z - mid) / ((hi - lo) / 2)) * curve(DEPTH, v);
    // Chest, shoulder blades and seat.
    if (z > 0) z += 0.004 * bump(v, 0.74, 0.12) * bump(Math.abs(x), 0.075, 0.06);
    else z -= 0.007 * bump(v, 0.76, 0.12) * bump(Math.abs(x), 0.08, 0.05) + 0.01 * bump(v, -0.06, 0.14) * bump(Math.abs(x), 0.07, 0.06);
    p.x += (x - p.x) * k;
    p.z += (z - p.z) * k;
  });
  relax(geo.index!, pts, trunk, 5);
  // Below the belt the shirt runs inside the waist of the lower body.
  pts.forEach((p, i) => {
    const v = (p.y - y0) / (y1 - y0);
    if (v > 0.2 || trunk[i] < 0.3) return;
    const k = smooth(0.06, 0.2, v);
    p.x *= 0.8 + 0.2 * k;
    p.z = Math.max(-0.085, Math.min(0.085, p.z)) * (0.8 + 0.2 * k) * (1 - k) + p.z * k;
  });
  // Whatever is left lower down (shirt tail, scraps of the old legs) is never seen: collapse it so it cannot poke through the seat.
  const index = geo.index!;
  for (let k = 0; k < index.count; k += 3) {
    const tri = [0, 1, 2].map((n) => index.getX(k + n));
    if (tri.every((i) => (pts[i].y - y0) / (y1 - y0) < 0.17)) for (let n = 1; n < 3; n++) index.setX(k + n, tri[0]);
  }
  for (const s of ['L', 'R']) {
    limb(weights(new RegExp(`^(Upper|Lower)Arm${s}`)), `UpperArm${s}`, `LowerArm${s}`, joint(`UpperArm${s}`), joint(`LowerArm${s}`), joint(`Palm${s}`), -0.12, 0.14, (u, front, outer) =>
      curve(ARM, u)
      + Math.max(0, front) * 0.006 * bump(u, 0.55, 0.2) // biceps
      + Math.max(0, -front) * 0.005 * bump(u, 0.45, 0.22) // triceps
      + Math.max(0, -front) ** 3 * 0.005 * bump(u, 1, 0.07) + outer * outer * 0.003 * bump(u, 1, 0.09) // the three bony points of the elbow
      + Math.max(0, outer) * 0.004 * bump(u, 1.2, 0.17) // the muscle along the outside of the forearm
      - front * front * 0.0015 * smooth(1.5, 2, u)); // wrists are flat
  }
  const back = toMetres.clone().invert();
  pts.forEach((p, i) => {
    p.applyMatrix4(back);
    position.setXYZ(i, p.x, p.y, p.z);
  });
  position.needsUpdate = true;
  geo.computeVertexNormals();
  addFlexMap(geo, new THREE.Vector3().setFromMatrixScale(toMetres).x, (i) => [armFlex[0][i], armFlex[1][i], 0, 0]);
}

// ---------------------------------------------------------------- pose displacement

/**
 * A displacement map stored per vertex: how far the surface moves out (metres) when the right arm,
 * left arm, right leg or left leg is fully bent, plus the matching change of normal so it shades.
 * The shader scales it by how bent each limb is right now (see projectFabric in outfit.ts).
 */
export function addFlexMap(geo: THREE.BufferGeometry, metresPerUnit: number, depth: (i: number) => [number, number, number, number]) {
  const { position, normal } = geo.attributes;
  const n = position.count;
  const map = new Float32Array(n * 4), delta = new Float32Array(n * 3);
  const bent = geo.clone();
  const p = bent.attributes.position;
  for (let i = 0; i < n; i++) {
    const d = depth(i), sum = (d[0] + d[1] + d[2] + d[3]) / metresPerUnit;
    map.set(d, i * 4);
    p.setXYZ(i, p.getX(i) + normal.getX(i) * sum, p.getY(i) + normal.getY(i) * sum, p.getZ(i) + normal.getZ(i) * sum);
  }
  // Compare like with like: both sets of normals come from the same triangles.
  const flat = geo.clone();
  flat.computeVertexNormals();
  bent.computeVertexNormals();
  for (let i = 0; i < n * 3; i++) delta[i] = bent.attributes.normal.array[i] - flat.attributes.normal.array[i];
  geo.setAttribute('flexMap', new THREE.BufferAttribute(map, 4));
  geo.setAttribute('flexNormal', new THREE.BufferAttribute(delta, 3));
  flat.dispose();
  bent.dispose();
}

// ---------------------------------------------------------------- hands

/** Where the wrist sits in a fist's frame, up the grip and back from it, when the palm leans by `lean`. */
export function wristOf(lean: number): [number, number] {
  return Math.abs(lean) < 1e-3 ? [0, WRIST_TO_GRIP] : [(WRIST_TO_GRIP * (1 - Math.cos(lean))) / lean, (WRIST_TO_GRIP * Math.sin(lean)) / lean];
}

interface Bend { lean: number; parts: { pos: THREE.BufferAttribute; nor: THREE.BufferAttribute; p: Float32Array; n: Float32Array; at: number[] }[] }

/**
 * Lean the palm along the grip by `lean` radians toward the thumb, the way a handle lies slantwise across a real hand:
 * the fingers stay wrapped round it, and the palm curves from the knuckles to the wrist.
 */
export function bendHand(hand: THREE.Group, lean: number) {
  const bend: Bend = (hand.userData.bend ??= {
    lean: 0,
    parts: hand.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh).map((m) => {
      const pos = m.geometry.attributes.position as THREE.BufferAttribute, nor = m.geometry.attributes.normal as THREE.BufferAttribute;
      return { pos, nor, p: Float32Array.from(pos.array), n: Float32Array.from(nor.array), at: Array.from({ length: pos.count }, (_, i) => i).filter((i) => pos.getZ(i) > 0) };
    }),
  });
  if (Math.abs(bend.lean - lean) < 0.004) return;
  bend.lean = lean;
  const W = WRIST_TO_GRIP;
  for (const { pos, nor, p, n, at } of bend.parts) {
    for (const i of at) {
      const y = p[i * 3 + 1], z = p[i * 3 + 2], u = Math.min(z, W), a = (lean * u) / W, s = Math.sin(a), c = Math.cos(a);
      const flat = Math.abs(lean) < 1e-3, my = flat ? 0 : (W * (1 - c)) / lean, mz = flat ? u : (W * s) / lean;
      pos.setY(i, my + y * c + (z - u) * s);
      pos.setZ(i, mz - y * s + (z - u) * c);
      const ny = n[i * 3 + 1], nz = n[i * 3 + 2];
      nor.setY(i, ny * c + nz * s);
      nor.setZ(i, nz * c - ny * s);
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
}

interface HandMaterials { hand: THREE.Material; steel: THREE.Material }

/**
 * A hand closed round a grip. Local frame: the grip runs along +Y through the
 * origin with the thumb side up, the wrist is toward +Z. The back of a right hand
 * faces +X; the left hand is its mirror image. Plate wearers get a steel gauntlet.
 */
export function buildHand(side: 1 | -1, torso: ArmorTier, mats: HandMaterials): THREE.Group {
  const g = new THREE.Group();
  const plate = torso === 3;
  const glove = torso > 0 ? 0.0012 : 0;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    if (side < 0) {
      geo.scale(-1, 1, 1);
      const idx = geo.index!;
      for (let k = 0; k < idx.count; k += 3) {
        const a = idx.getX(k);
        idx.setX(k, idx.getX(k + 2));
        idx.setX(k + 2, a);
      }
    }
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  };
  const UP = new THREE.Vector3(0, 1, 0);
  /** Rounded segment tapering from a to b. */
  const segment = (a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, mat: THREE.Material) => {
    const d = b.clone().sub(a), len = d.length();
    const profile: THREE.Vector2[] = [];
    for (let i = 0; i <= 5; i++) profile.push(new THREE.Vector2(Math.max(1e-5, Math.sin((i / 5) * Math.PI * 0.5) * ra), -Math.cos((i / 5) * Math.PI * 0.5) * ra));
    for (let i = 0; i <= 5; i++) profile.push(new THREE.Vector2(Math.max(1e-5, Math.cos((i / 5) * Math.PI * 0.5) * rb), len + Math.sin((i / 5) * Math.PI * 0.5) * rb));
    const geo = new THREE.LatheGeometry(profile, 12);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
    geo.translate(a.x, a.y, a.z);
    add(geo, mat);
  };
  /** Rounded slab lofted through sections: centre (x, z), half thickness, half breadth along the grip. */
  const loft = (sections: [number, number, number, number, number][], grow: number, mat: THREE.Material, arc = Math.PI * 2, start = 0) => {
    const cols = 20, pos: number[] = [], idx: number[] = [];
    sections.forEach(([x, y, z, thick, broad], i) => {
      const n = sections[Math.min(sections.length - 1, i + 1)], p = sections[Math.max(0, i - 1)];
      // Thickness runs across the direction of travel in the X-Z plane.
      const dx = n[0] - p[0], dz = n[2] - p[2], l = Math.hypot(dx, dz) || 1;
      for (let j = 0; j <= cols; j++) {
        const a = start + (j / cols) * arc, c = Math.cos(a), s = Math.sin(a);
        const t = Math.sign(c) * Math.abs(c) ** 0.75 * (thick + grow), h = Math.sign(s) * Math.abs(s) ** 0.75 * (broad + grow);
        pos.push(x - (dz / l) * t, y + h, z + (dx / l) * t);
        if (i === sections.length - 1 || j === cols) continue;
        const q = i * (cols + 1) + j;
        idx.push(q, q + cols + 1, q + 1, q + 1, q + cols + 1, q + cols + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    add(geo, mat);
  };

  // Wrist, back of the hand and palm, ending at the knuckles.
  const W = WRIST_TO_GRIP;
  const palm: [number, number, number, number, number][] = [
    [0.002, 0, W + 0.016, 0.004, 0.006],
    [0.003, 0, W + 0.012, 0.0175, 0.0205],
    [0.005, 0, W, 0.021, 0.0255],
    [0.012, 0, W - 0.016, 0.0195, 0.0305],
    [0.02, 0.001, 0.042, 0.018, 0.038],
    [0.027, 0.001, 0.016, 0.0145, 0.041],
    [0.031, 0.001, -0.004, 0.0115, 0.0405],
    [0.03, 0.001, -0.013, 0.004, 0.034],
  ];
  loft(palm, glove, mats.hand);
  // Heel of the thumb.
  add(new THREE.SphereGeometry(1, 14, 10).scale(0.017, 0.025, 0.028).rotateX(0.5).translate(0.002, 0.018, 0.045), mats.hand);

  // Fingers: three bones each, wrapped round the grip; the little finger is shortest.
  const fingers: [number, number, number][] = [[0.0305, 0.0092, 1], [0.0105, 0.0096, 1.04], [-0.0095, 0.0091, 1], [-0.0285, 0.0079, 0.9]];
  for (const [y, r, k] of fingers) {
    const P = ([[0.031, -0.005], [0.0172, -0.0312], [-0.0142, -0.029], [-0.0262, -0.006]] as const)
      .map(([x, z], i) => new THREE.Vector3(x * (i ? 0.97 + (k - 1) * 0.4 : 1), y - i * 0.0008, z * (i ? k : 1)));
    segment(P[0], P[1], r * 1.08 + glove, r + glove, mats.hand);
    segment(P[1], P[2], r + glove, r * 0.93 + glove, mats.hand);
    segment(P[2], P[3], r * 0.93 + glove, r * 0.8 + glove, mats.hand);
    if (plate) {
      // Steel lames over the two outer bones, and a knuckle plate.
      const out = (p: THREE.Vector3, d: number) => p.clone().add(new THREE.Vector3(p.x, 0, p.z).normalize().multiplyScalar(d));
      segment(out(P[0], 0.003).lerp(out(P[1], 0.003), 0.12), out(P[0], 0.003).lerp(out(P[1], 0.003), 0.86), r * 1.08, r * 1.02, mats.steel);
      segment(out(P[1], 0.003).lerp(out(P[2], 0.003), 0.14), out(P[1], 0.003).lerp(out(P[2], 0.003), 0.86), r * 1.02, r * 0.96, mats.steel);
    }
  }
  // Thumb: over the grip and down across the index finger.
  const T = [new THREE.Vector3(0.004, 0.03, 0.044), new THREE.Vector3(-0.019, 0.043, 0.02), new THREE.Vector3(-0.0245, 0.044, -0.008), new THREE.Vector3(-0.013, 0.041, -0.027)];
  segment(T[0], T[1], 0.0135 + glove, 0.0112 + glove, mats.hand);
  segment(T[1], T[2], 0.0112 + glove, 0.0103 + glove, mats.hand);
  segment(T[2], T[3], 0.0103 + glove, 0.0088 + glove, mats.hand);

  if (plate) {
    // Plate over the back of the hand (its outer half only), and a flared cuff.
    loft(palm.slice(2, 7), 0.0045, mats.steel, Math.PI * 1.1, -Math.PI * 0.55);
    const cuff = new THREE.CylinderGeometry(0.034, 0.043, 0.045, 22, 1, true).rotateX(-Math.PI / 2);
    add(cuff.translate(0.006, 0, W + 0.006), mats.steel);
  }
  return g;
}
