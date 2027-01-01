import { BEAST_SHAPES, type BeastKind, type BeastShape, type Joints } from './beastshapes';
import { clamp01, lerp, smooth } from '../core/maths';
import { field, wrap, type P3, type Skin } from './solid';

/** The skin of an animal and the bones it follows, as plain numbers: worked out in the background, so nothing here needs three.js. */
type Paired = 'Scap' | 'Upper' | 'Fore' | 'Paw' | 'Thigh' | 'Shin' | 'Foot' | 'Toes';
export type BoneName = 'Hips' | 'Spine' | 'Chest' | 'Neck' | 'Head' | 'Jaw' | `${Paired}${'L' | 'R'}` | `Tail${number}`;

export interface BoneSpec { name: BoneName; at: P3; to: P3; side: number; soft: number }

/** The length of bone each patch of skin follows, and how gradually it is shared with the next. */
function bonesOf(J: Joints): BoneSpec[] {
  const list: BoneSpec[] = [];
  const add = (name: BoneName, at: P3, to: P3, soft: number, side = 0) => list.push({ name, at, to, side, soft });
  add('Hips', J.hips, [0, J.hips[1], J.hips[2] + (J.mid[2] - J.hips[2]) * 0.35], 0.09);
  add('Spine', J.mid, [0, J.mid[1], J.mid[2] + 0.12], 0.1);
  add('Chest', J.chest, [0, J.chest[1], J.neck[2] - 0.1], 0.09);
  add('Neck', J.neck, J.head, 0.07);
  add('Head', J.head, J.nose, 0.04);
  add('Jaw', J.jaw, J.nose, 0.02);
  for (const [s, side] of [['L', -1], ['R', 1]] as const) {
    const m = (p: P3): P3 => [p[0] * side, p[1], p[2]];
    add(`Scap${s}`, m(J.withers), m(J.shoulder), 0.06, side);
    add(`Upper${s}`, m(J.shoulder), m(J.elbow), 0.045, side);
    add(`Fore${s}`, m(J.elbow), m(J.wrist), 0.03, side);
    add(`Paw${s}`, m(J.wrist), m(J.palm), 0.022, side);
    add(`Thigh${s}`, m(J.hip), m(J.knee), 0.05, side);
    add(`Shin${s}`, m(J.knee), m(J.hock), 0.03, side);
    add(`Foot${s}`, m(J.hock), m(J.toe), 0.022, side);
    add(`Toes${s}`, m(J.toe), [J.toe[0] * side, J.toe[1], J.toe[2] + 0.1], 0.02, side);
  }
  J.tail.slice(0, -1).forEach((p, i) => add(`Tail${i}`, p, J.tail[i + 1], 0.035));
  return list;
}

const distanceTo = (x: number, y: number, f: number, a: P3, b: P3) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], df = b[2] - a[2];
  const t = clamp01(((x - a[0]) * dx + (y - a[1]) * dy + (f - a[2]) * df) / (dx * dx + dy * dy + df * df || 1));
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t, f - a[2] - df * t);
};
/** 1 at or below `a`, 0 at or above `b`. */
const below = (a: number, b: number, v: number) => 1 - smooth(a, b, v);
const near = (x: number, y: number, f: number, at: P3, rx: number, ry: number, rf: number, edge = 0.25) => below(1 - edge, 1 + edge, Math.hypot((x - at[0]) / rx, (y - at[1]) / ry, (f - at[2]) / rf));

/** Everything the graphics card needs for the skin. */
export interface Hide { bones: BoneSpec[]; index: Uint32Array<ArrayBuffer>; attributes: Record<string, { array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>; size: number }> }

/**
 * For every point of the skin: its four bones; which way the hair lies; `tone` = how pale, how bare (nose, lips, pads), how
 * deep inside the mouth, and hair length; `mark` = position along the stripes and how strong they are.
 */
function clothe(skin: Skin, jawFrom: number, kind: BeastKind, shape: BeastShape, bones: BoneSpec[]): Hide['attributes'] {
  const { pos, nor } = skin, n = pos.length / 3, J = shape.joints;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), flow = new Float32Array(n * 3), tone = new Float32Array(n * 4), mark = new Float32Array(n * 2);
  const jaw = bones.findIndex((b) => b.name === 'Jaw'), headBone = bones.findIndex((b) => b.name === 'Head'), E = shape.eye.at;
  const trunk = bones.map((b) => /^(Hips|Spine|Chest)/.test(b.name)), front = bones.map((b) => /^(Neck|Head|Jaw)/.test(b.name));
  const thick = bones.map((b, j) => (trunk[j] ? 0.1 : b.name === 'Neck' ? 0.07 : b.name === 'Head' ? 0.05 : 0));
  const along = bones.map(({ at, to }) => {
    const v = [to[0] - at[0], to[1] - at[1], at[2] - to[2]], l = Math.hypot(...v);
    return v.map((c) => c / l);
  });
  const d = new Float32Array(bones.length);
  const belly = J.elbow[1], back = J.withers[1], chin = shape.jaw[1].at[1], k = kind === 'wolf' ? 0.7 : kind === 'bear' ? 1.1 : 1;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], f = -pos[i * 3 + 2], ax = Math.abs(x), nose = (f - J.head[2]) / (J.nose[2] - J.head[2]), lower = i >= jawFrom;
    const nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
    if (lower || nose > 0.28) {
      si[i * 4] = lower ? jaw : headBone;
      sw[i * 4] = 1;
    } else {
      let best = 0;
      bones.forEach((b, j) => {
        // The trunk is thick and the legs thin: measure from the skin each would have.
        const over = b.side ? Math.max(0, (b.at[2] > 0 ? 0.105 : 0.06) * k - b.side * x) : 0; // a limb lets go of the skin well before the breastbone
        d[j] = j === jaw || over > 0.15 ? 9 : Math.max(0, distanceTo(x, y, f, b.at, b.to) - thick[j]) + over * 1.6;
        if (d[j] < d[best]) best = j;
      });
      const w = [...d].map((v, j) => [Math.exp(-(v - d[best]) / (0.5 * (bones[j].soft + bones[best].soft))), j]).sort((a, b) => b[0] - a[0]).slice(0, 4);
      const sum = w.reduce((a, v) => a + v[0], 0);
      w.forEach(([v, j], c) => {
        si[i * 4 + c] = j;
        sw[i * 4 + c] = v / sum;
      });
    }
    // Hair lies back along the body, down the legs and away from the nose.
    let hx = 0, hy = 0, hz = 0;
    for (let c = 0; c < 4; c++) {
      const j = si[i * 4 + c], w = sw[i * 4 + c];
      if (!w) continue;
      const [vx, vy, vz] = trunk[j] ? [0, -0.35, 1] : front[j] ? [x * 3, (y - J.head[1]) * 1.5 - 0.2, 0.9] : along[j];
      hx += vx * w; hy += vy * w; hz += vz * w;
    }
    const off = hx * nx + hy * ny + hz * nz;
    hx -= nx * off; hy -= ny * off; hz -= nz * off;
    const l = Math.hypot(hx, hy, hz) || 1;
    flow.set([hx / l, hy / l, hz / l], i * 3);

    const head = lower ? 1 : clamp01(nose * 3 + 0.6), leg = clamp01((belly - y) / 0.12 + 0.6);
    const under = below(-0.75, 0.1, ny), inner = below(-0.5, 0.25, nx * Math.sign(x)), tail = f < J.tail[0][2] ? 1 : 0;
    // Pale below, inside the legs, round the mouth and over the eyes.
    let pale = Math.max(under * (1 - leg) * below(belly + 0.1, back - 0.12, y), inner * leg * 0.9, under * 0.6) * (1 - tail * 0.5);
    if (head > 0.6) {
      const muzzle = near(ax, y, f, [0, chin + 0.025, J.nose[2] - 0.05], 0.09 * k, 0.05 * k, 0.1 * k, 0.45);
      const brow = near(ax, y, f, [E[0] + 0.006, E[1] + 0.03 * k, E[2] - 0.01], 0.024 * k, 0.015 * k, 0.04 * k, 0.6);
      const cheek = near(ax, y, f, [0.1 * k, J.head[1] - 0.05, J.head[2] + 0.05], 0.05 * k, 0.075 * k, 0.09 * k, 0.6);
      pale = Math.max(pale, muzzle, kind === 'bear' ? 0 : brow * 0.6, cheek * (kind === 'bear' ? 0 : 0.8), lower ? 1 : 0);
    }
    const pad = near(ax, y, f, shape.pad.at, ...shape.pad.size);
    const rim = near(ax, y, f, [E[0] + 0.001, E[1], E[2] + 0.008], shape.eye.r * 1.4, shape.eye.r * 1.1, shape.eye.r * 1.6);
    // Inside the mouth: skin that faces the bite.
    const bite = shape.jaw[0].at[1] - 0.012 + (J.nose[2] - f) * 0.1;
    let inside = 0;
    if (lower) inside = smooth(0.35, 0.75, ny) * below(0.032, 0.05, ax / k) * smooth(J.jaw[2] - 0.03, J.jaw[2], f) * below(J.nose[2] - 0.055 * k, J.nose[2] - 0.035 * k, f);
    else if (f > J.jaw[2]) inside = below(-0.5, -0.1, ny) * below(bite + 0.018, bite + 0.032, y) * smooth(bite - 0.02, bite - 0.005, y) * below(0.034, 0.045, ax / k) * below(J.nose[2] - 0.06 * k, J.nose[2] - 0.04 * k, f);
    const lip = (nose > 0.25 && f > J.jaw[2] + 0.05 * k) || (lower && f > J.jaw[2] + 0.03 * k) ? (1 - inside) * below(0.006, 0.016, Math.abs(y - (lower ? chin + 0.017 * k : bite + 0.012))) * (kind === 'tiger' ? 0.6 : 0.8) : 0;
    const bare = Math.max(pad, rim, y < 0.012 ? 1 : 0, inside, lip);
    const long = (1 - bare) * (head > 0.6 && nose > 0.15 ? below(0.1, 1, nose) * 0.75 + 0.12 : 1) * (y < 0.14 ? 0.4 : 1) * (1 - 0.35 * leg);
    tone.set([pale, bare, inside, long], i * 4);

    // Bands run round the body, round each leg and round the tail; closer together on the face.
    const rear = f < J.mid[2], down = (rear ? J.hip[2] : J.elbow[2]) + (y - belly) * 1.35;
    const at = tail ? J.tail[0][2] - (J.tail[0][2] - f) * 1.3 - (J.tail[0][1] - y) * 0.9 : lerp(f, down, ax > 0.04 ? smooth(0.25, 1, leg) : 0) + Math.max(0, f - J.head[2]) * 1.1;
    let strong = 1 - 0.4 * pale;
    if (!tail && !rear && f > J.elbow[2] - 0.1 && head < 0.6) strong *= leg > 0.3 ? 0.3 : 0.7; // shoulders and forelegs are nearly plain
    if (head >= 0.6) strong *= below(0.35, 0.72, nose) * 0.95;
    mark.set([at, strong], i * 2);
  }
  return {
    position: { array: new Float32Array(pos), size: 3 }, normal: { array: new Float32Array(nor), size: 3 },
    skinIndex: { array: si, size: 4 }, skinWeight: { array: sw, size: 4 },
    flow: { array: flow, size: 3 }, tone: { array: tone, size: 4 }, mark: { array: mark, size: 2 },
  };
}

/** Work out an animal's skin. Takes a few seconds. */
export function sculpt(kind: BeastKind): Hide {
  const shape = BEAST_SHAPES[kind], J = shape.joints, bones = bonesOf(J), skin: Skin = { pos: [], nor: [], idx: [] };
  const rear = J.tail[J.tail.length - 1][2] - 0.08, front = J.nose[2] + 0.06, wide = J.shoulder[0] + 0.17, top = J.head[1] + 0.24;
  const cell = kind === 'wolf' ? 0.0125 : 0.0155, fine = kind === 'wolf' ? 0.0052 : 0.0066;
  const whole = field([...shape.body, ...shape.head]);
  wrap(whole, [-wide, -0.03, rear], [wide, top, shape.seam + cell], cell, skin);
  wrap(whole, [-0.26, J.head[1] - 0.26, shape.seam - fine], [0.26, top, front], fine, skin);
  const jawFrom = skin.pos.length / 3;
  wrap(field(shape.jaw), [-0.12, J.jaw[1] - 0.12, J.jaw[2] - 0.08], [0.12, J.jaw[1] + 0.06, front], fine, skin);
  return { bones, index: new Uint32Array(skin.idx), attributes: clothe(skin, jawFrom, kind, shape, bones) };
}
