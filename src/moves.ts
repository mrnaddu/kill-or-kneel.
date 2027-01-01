/**
 * Whole-body movements that happen on or near the ground, as poses to pass through: getting up from the front or the
 * back, and going down onto the knees or the seat for the last time. Fighter pushes the ragdoll from one to the next.
 * Metres for a body of height 1, in the frame the body lies in (front -Z, ground 0); angles in radians, + leans back.
 */
const CHANNELS = [
  /** Hips: height, back, and across toward the leading leg. */
  'y', 'z', 'x',
  /** Pitch of hips, chest and head, and roll toward the free hand. */
  'hips', 'chest', 'head', 'roll',
  /** Each foot: back, up, and heel lifted. The leading one is the foot they stand up on. */
  'leadZ', 'leadUp', 'leadTip', 'trailZ', 'trailUp', 'trailTip',
  /** Knees pointing up (1) or ahead (0), and the trailing one swung outward. */
  'kneesUp', 'trailOut',
  /** The free hand and the weapon hand (x outward), and how steeply the weapon points up. */
  'handX', 'handY', 'handZ', 'gripX', 'gripY', 'gripZ', 'blade',
  /** Hands where these say (1), or back in guard (0). */
  'hold',
] as const;
type Channel = (typeof CHANNELS)[number];
export type Pose = Record<Channel, number>;
export type Move = { times: number[]; poses: Pose[]; slopes: Pose[]; end: number };

const REST: Pose = {
  y: 0.86, z: 0, x: 0, hips: 0, chest: 0, head: 0, roll: 0, leadZ: -0.2, leadUp: 0, leadTip: 0, trailZ: 0.15, trailUp: 0, trailTip: 0,
  kneesUp: 0, trailOut: 0, handX: 0.24, handY: 0.05, handZ: -0.4, gripX: 0.24, gripY: 0.07, gripZ: -0.4, blade: 0.05, hold: 1,
};

/** Each pose names only what changes from the one before. */
function move(...keys: ({ t: number } & Partial<Pose>)[]): Move {
  const poses: Pose[] = [];
  for (const { t: _, ...k } of keys) poses.push({ ...(poses.at(-1) ?? REST), ...k });
  const times = keys.map((k) => k.t);
  // Smooth through every pose without running past it.
  const slopes = poses.map((p, i) => {
    const out = { ...p };
    for (const c of CHANNELS) {
      if (i === 0 || i === poses.length - 1) { out[c] = 0; continue; }
      const a = (p[c] - poses[i - 1][c]) / (times[i] - times[i - 1]), b = (poses[i + 1][c] - p[c]) / (times[i + 1] - times[i]);
      out[c] = a * b <= 0 ? 0 : (2 * a * b) / (a + b);
    }
    return out;
  });
  return { times, poses, slopes, end: times[times.length - 1] };
}

export function sample(m: Move, t: number, out: Pose): Pose {
  let i = 0;
  while (i < m.times.length - 2 && t > m.times[i + 1]) i++;
  const span = m.times[i + 1] - m.times[i], u = Math.min(1, Math.max(0, (t - m.times[i]) / span)), v = 1 - u;
  const a = m.poses[i], b = m.poses[i + 1], sa = m.slopes[i], sb = m.slopes[i + 1];
  for (const c of CHANNELS) out[c] = (1 + 2 * u) * v * v * a[c] + u * v * v * span * sa[c] + u * u * (3 - 2 * u) * b[c] - u * u * v * span * sb[c];
  return out;
}
export const newPose = (): Pose => ({ ...REST });

/** From one knee to standing, starting at `t`; `z` is where the leading foot is planted. */
const fromKnee = (t: number, z: number) => [
  { t: t + 0.45, y: 0.67, z: z + 0.2, hips: -0.3, chest: -0.68, head: -0.25, roll: 0, trailTip: 1.05, gripY: 0.5, gripZ: z - 0.12 },
  { t: t + 0.68, y: 0.79, z: z + 0.19, hips: -0.18, chest: -0.42, trailZ: z + 0.52, trailUp: 0.07, trailTip: 0.5, hold: 0.6 },
  { t: t + 0.95, y: 0.855, z: z + 0.2, hips: -0.04, chest: -0.14, head: -0.08, trailZ: z + 0.38, trailUp: 0, trailTip: 0, hold: 0 },
];

/** Face down: hands under the shoulders, push up, onto all fours, a foot forward, and up. */
export const RISE_FRONT = move(
  { t: 0.5, y: 0.2, z: 0.05, hips: -1.3, chest: -1.02, head: -0.45, leadZ: 0.8, leadTip: 1.3, trailZ: 0.56, trailTip: 1.3, trailOut: 0.5, handX: 0.25, handZ: -0.42, gripX: 0.27, gripZ: -0.42 },
  { t: 0.95, y: 0.46, z: 0.1, hips: -1.15, chest: -1.25, head: -0.7, leadZ: 0.5, leadTip: 1.2, trailZ: 0.5, trailTip: 1.2, trailOut: 0 },
  { t: 1.32, y: 0.52, z: 0.1, hips: -0.75, chest: -1.0, head: -0.45, leadZ: 0.08, leadUp: 0.1, leadTip: 0.35, roll: -0.08 },
  { t: 1.75, y: 0.5, z: 0.06, hips: -0.12, chest: -0.48, head: -0.15, roll: 0, leadZ: -0.3, leadUp: 0, leadTip: 0, trailZ: 0.46, handX: 0.12, handY: 0.55, handZ: -0.27, gripX: 0.27, gripY: 0.36, gripZ: -0.4, blade: 0.3 },
  ...fromKnee(1.75, -0.3),
);

/** On the back: sit up, a hand behind on the ground, hips off it, one leg back under the body, and up. */
export const RISE_BACK = move(
  { t: 0.5, y: 0.14, hips: 0.85, chest: 0.5, head: 0.15, leadZ: -0.5, trailZ: -0.42, kneesUp: 1, handX: 0.3, handZ: 0.34, gripX: 0.36, gripY: 0.24, gripZ: -0.1, blade: 0.35 },
  { t: 0.9, y: 0.15, z: -0.02, hips: 0.35, chest: -0.3, head: -0.05, leadZ: -0.4, trailZ: -0.24 },
  { t: 1.3, y: 0.34, z: -0.08, x: 0.05, hips: 0, chest: -0.42, roll: 0.24, trailZ: 0.1, trailUp: 0.06, trailTip: 0.8, trailOut: 1.3, kneesUp: 0.35, gripY: 0.4, gripZ: -0.35 },
  { t: 1.72, y: 0.5, z: -0.04, x: 0, hips: -0.1, chest: -0.48, head: -0.12, roll: 0, trailZ: 0.36, trailUp: 0, trailTip: 1.2, trailOut: 0, kneesUp: 0, handX: -0.08, handY: 0.55, handZ: -0.36, gripX: 0.27, gripY: 0.36, gripZ: -0.48, blade: 0.3 },
  ...fromKnee(1.72, -0.4),
);

/** Legs give: one knee, then both, back onto the heels, and the head sinks. */
export const DIE_KNEES = move(
  { t: 0.42, y: 0.5, z: -0.13, hips: -0.12, chest: -0.42, head: -0.55, leadZ: -0.2, trailZ: 0.26, trailTip: 1.2 },
  { t: 0.85, y: 0.48, z: -0.13, hips: -0.05, chest: -0.22, head: -0.3, leadZ: 0.26, leadTip: 1.2 },
  { t: 1.35, y: 0.39, z: 0.09, hips: 0.12, chest: -0.38, head: -0.75 },
  { t: 2.0, y: 0.375, z: 0.11, chest: -0.6, head: -1.25 },
);

/** Knocked back: down onto the seat, held up for a moment, and the head sinks. */
export const DIE_SEAT = move(
  { t: 0.46, y: 0.14, z: 0.3, hips: 0.5, chest: 0.16, head: -0.1, leadZ: -0.3, trailZ: -0.16, kneesUp: 1 },
  { t: 0.95, y: 0.13, hips: 0.45, chest: -0.22, head: -0.6 },
  { t: 1.6, chest: 0.1, head: -0.75 },
);
