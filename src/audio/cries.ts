import type { BeastKind } from '../beasts/beastshapes';
import { curve, rand } from '../core/maths';
import { finish, hiss, make, mode, RATE } from './sounds';

/** `roar` is each animal's loudest call (a wolf howls), `lunge` a short one as it springs, `snarl` goes with a bite or a blow, `breath` is what you hear while it waits. */
export type Cry = 'growl' | 'roar' | 'snarl' | 'yelp' | 'dying' | 'breath' | 'lunge';

type Along = (u: number) => number;
interface Voice {
  /** Read along the cry, 0 to 1: how fast the folds beat, how loud, how wide the mouth is. */
  pitch: Along; loud: Along; open: Along;
  /** How unevenly the folds beat, and how much breath rushes through. */
  rough: number; air: number;
  /** Length of throat and mouth: above 1 is bigger and deeper. */
  size: number;
  /** 0 a rattle, 1 a clear sung note. */
  clean?: number;
  /** Lips or tongue trembling: times a second, and how deep. */
  tremble?: readonly [number, number];
}

/** An animal's throat: folds slapping together, heard through a mouth that opens and shuts. Added to `out` from `from` seconds. */
function call(out: Float32Array, from: number, dur: number, v: Voice, amp = 1) {
  const n = Math.ceil(dur * RATE), start = Math.floor(from * RATE), low = [0, 0, 0, 0], band = [0, 0, 0, 0], clean = v.clean ?? 0;
  let phase = 0, beat = 1, odd = 0, wander = 0, breath = 0, slow = 1, stray = 1;
  for (let i = 0; i < n && start + i < out.length; i++) {
    const u = i / n;
    wander += (Math.random() - 0.5) * 0.004 - wander * 0.0004;
    phase += (v.pitch(u) * stray * (1 + wander * v.rough * 6)) / RATE;
    if (phase >= 1) {
      phase -= 1;
      odd ^= 1;
      stray = 1 + (Math.random() - 0.5) * 0.3 * v.rough * v.rough; // a hoarse throat never beats evenly
      beat = (odd ? 1 : 1 - 0.75 * v.rough) * (1 - v.rough * 0.5 * Math.random()); // every other beat is weaker
    }
    // Shut most of the time, then a sharp puff; or, sung, close to a plain wave.
    const puff = phase < 0.45 ? Math.sin((phase / 0.45) * Math.PI) ** 2 * (1 - phase) : -0.12;
    const w = phase * Math.PI * 2, sung = 0.5 * Math.sin(w) + 0.2 * Math.sin(2 * w) + 0.07 * Math.sin(3 * w);
    breath += (Math.random() * 2 - 1 - breath) * 0.55;
    slow += (0.6 + 0.8 * Math.random() - slow) * 0.0008;
    const push = (puff + (sung - puff) * clean) * beat + breath * v.air * (0.35 + 0.65 * Math.max(0, puff)), o = v.open(u);
    let s = push * 0.25;
    const at = [230 + 330 * o, 620 + 620 * o, 1500 + 700 * o, 2900 + 500 * o], gain = [1, 0.8, 0.32 + 0.3 * o, 0.12 + 0.16 * o], wide = [0.32, 0.26, 0.3, 0.4];
    for (let k = 0; k < 4; k++) {
      const g = 2 * Math.sin((Math.PI * at[k]) / v.size / RATE), high = push - low[k] - wide[k] * band[k];
      band[k] += g * high;
      low[k] += g * band[k];
      s += band[k] * wide[k] * gain[k] * 2.2;
    }
    const shiver = v.tremble ? 1 - v.tremble[1] * (0.5 + 0.5 * Math.sin((i / RATE) * v.tremble[0] * Math.PI * 2)) : 1;
    out[start + i] += s * v.loud(u) * slow * shiver * amp;
  }
}

/** A roar is more than one note: the folds also beat a little apart from each other, and an octave down, over a rumble in the ribs. */
function bigVoice(out: Float32Array, from: number, dur: number, v: Voice) {
  call(out, from, dur, v);
  call(out, from, dur, { ...v, pitch: (u) => v.pitch(u) * 1.09, rough: 1 }, 0.55);
  call(out, from, dur, { ...v, pitch: (u) => v.pitch(u) / 2, rough: 1, size: v.size * 1.15 }, 0.6);
  call(out, from, dur, { ...v, pitch: (u) => v.pitch(u) / 2, open: () => 0, rough: 0.3, air: 0, size: v.size * 1.8, clean: 0.8 }, 0.16);
}

const hump = (u: number, rise: number, fall: number) => Math.min(1, u / rise) * Math.min(1, (1 - u) / fall);
const arch = (u: number, k = 1) => Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) ** k;
/** A big chest keeps the low notes and swallows the hiss: everything above `hz` falls away. */
function deepen(out: Float32Array, hz: number) {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / RATE);
  for (let i = 0, one = 0, two = 0; i < out.length; i++) {
    one += (out[i] - one) * k;
    two += (one - two) * k;
    out[i] = two + 0.12 * (one - two);
  }
}
/** One cry in one breath. */
const single = (dur: number, v: Voice, peak = 0.9, drive = 1.8) => {
  const out = make(dur + 0.05);
  call(out, 0, dur, v);
  return finish(out, peak, drive);
};

// ---------------------------------------------------------------- tiger: slow rattle, rasp and spit

/** So slow that every beat is heard on its own, like a stick along a fence. */
const tigerGrowl = () => {
  const f = rand(25, 31);
  return single(rand(1.5, 2.1), { pitch: (u) => f * (1 + 0.25 * arch(u)), loud: (u) => hump(u, 0.2, 0.4), open: (u) => 0.2 + 0.2 * arch(u), rough: 0.45, air: 0.9, size: 1.2 }, 0.85, 1.7);
};
/** "Rrr-AAAA-ooungh": gathers in the chest, bursts wide open, then shuts and sinks to a grunt. */
const tigerRoar = () => {
  const dur = rand(2.3, 2.7), f = rand(128, 148), out = make(dur + 0.4);
  const pitch = (u: number) => f * curve([[0, 0.5], [0.13, 0.8], [0.22, 1.2], [0.5, 1.08], [0.8, 0.7], [1, 0.45]], u);
  const loud = (u: number) => curve([[0, 0], [0.05, 0.25], [0.13, 0.4], [0.2, 1], [0.5, 0.95], [0.75, 0.5], [1, 0]], u);
  const open = (u: number) => curve([[0, 0.1], [0.13, 0.2], [0.22, 1], [0.5, 0.9], [0.75, 0.3], [1, 0.05]], u);
  bigVoice(out, 0, dur, { pitch, loud, open, rough: 0.8, air: 0.5, size: 1.3 });
  call(out, dur - 0.12, 0.42, { pitch: (u) => f * (0.62 - 0.25 * u), loud: (u) => hump(u, 0.15, 0.7), open: (u) => 0.4 - 0.35 * u, rough: 0.8, air: 0.6, size: 1.4 }, 0.6);
  deepen(out, 2600);
  return finish(out, 0.97, 2.6);
};
/** The burst alone, as it leaves the ground. */
const tigerLunge = () => {
  const dur = rand(0.95, 1.15), f = rand(150, 175), out = make(dur + 0.05);
  bigVoice(out, 0, dur, { pitch: (u) => f * curve([[0, 0.8], [0.15, 1.2], [1, 0.6]], u), loud: (u) => hump(u, 0.06, 0.6), open: (u) => curve([[0, 0.5], [0.12, 1], [0.6, 0.8], [1, 0.2]], u), rough: 0.85, air: 0.7, size: 1.2 });
  deepen(out, 3000);
  return finish(out, 0.97, 2.6);
};
/** Spat out through bared teeth. */
const tigerSnarl = () => {
  const dur = rand(0.42, 0.58), f = rand(105, 140), out = make(dur + 0.1);
  hiss(out, 0, dur * 0.8, 3400, 1300, 0.8, 0.5, 0.05, 0.35, 500);
  call(out, 0.02, dur, { pitch: (u) => f * (1.3 - 0.6 * u), loud: (u) => hump(u, 0.06, 0.7), open: (u) => 0.95 - 0.5 * u, rough: 0.95, air: 1.7, size: 1 });
  return finish(out, 0.88, 2.3);
};
const tigerYelp = () => {
  const f = rand(210, 250);
  return single(rand(0.42, 0.55), { pitch: (u) => f * (0.8 + 0.5 * arch(u * 1.5) - 0.35 * u), loud: (u) => hump(u, 0.05, 0.6), open: (u) => 0.3 + 0.7 * arch(u * 1.3), rough: 0.7, air: 1.3, size: 1 }, 0.88, 2.1);
};
const tigerDying = () => {
  const f = rand(80, 95);
  return single(2.2, { pitch: (u) => f * (1.15 - 0.85 * u), loud: (u) => hump(u, 0.05, 0.9), open: (u) => 0.75 * (1 - u), rough: 0.85, air: 1.5, size: 1.2 }, 0.85, 1.8);
};
/** Air chuffed out through the nose. */
const tigerBreath = () => {
  const out = make(0.62);
  for (let i = 0; i < 3; i++) hiss(out, 0.02 + i * rand(0.13, 0.16), 0.11, 620, 330, 0.7, 1 - i * 0.2, 0.25, 0.6, 60);
  return finish(out, 0.5, 1.2);
};

// ---------------------------------------------------------------- wolf: higher and tighter; barks, whines, howls

/** A steady buzz, lips trembling over the teeth. */
const wolfGrowl = () => {
  const f = rand(92, 112);
  return single(rand(1.2, 1.8), { pitch: (u) => f * (0.94 + 0.12 * u), loud: (u) => hump(u, 0.12, 0.3), open: (u) => 0.3 + 0.15 * Math.sin(u * 9), rough: 0.5, air: 0.8, size: 0.74, tremble: [rand(21, 27), 0.6] }, 0.8, 1.9);
};
/** The howl: climbs, breaks into a held note, and slides away. */
const wolfHowl = () => {
  const f = rand(430, 490), dur = 2.9;
  return single(dur, {
    pitch: (u) => f * (u < 0.13 ? 0.66 + 0.34 * Math.sin((u / 0.13) * Math.PI * 0.5) : u < 0.2 ? 1 + 0.1 * arch((u - 0.13) / 0.07) : 1 - 0.3 * Math.max(0, (u - 0.62) / 0.38) ** 1.6) * (1 + 0.008 * Math.sin(u * dur * 31)),
    loud: (u) => hump(u, 0.12, 0.4), open: (u) => 0.18 + 0.3 * arch(u), rough: 0.04, air: 0.07, size: 0.9, clean: 0.93,
  }, 0.8, 1.15);
};
/** A deep bark that breaks into a snarl. */
const wolfLunge = () => {
  const f = rand(190, 230), out = make(0.75);
  call(out, 0, 0.7, { pitch: (u) => f * curve([[0, 0.8], [0.12, 1.3], [0.3, 0.8], [1, 0.6]], u), loud: (u) => hump(u, 0.05, 0.5), open: (u) => curve([[0, 0.3], [0.12, 1], [0.35, 0.5], [1, 0.3]], u), rough: 0.8, air: 0.9, size: 0.85, tremble: [27, 0.4] });
  deepen(out, 2600);
  return finish(out, 0.92, 2.2);
};
/** Two barks, snapped off. */
const wolfSnarl = () => {
  const out = make(0.55), f = rand(260, 320);
  for (const [at, k] of [[0, 1], [rand(0.2, 0.25), 0.8]]) {
    call(out, at, rand(0.15, 0.19), { pitch: (u) => f * k * (0.75 + 0.5 * arch(u * 1.4) - 0.2 * u), loud: (u) => hump(u, 0.07, 0.6), open: (u) => 0.2 + 0.8 * arch(u, 0.7), rough: 0.6, air: 1.4, size: 0.72 }, k);
  }
  return finish(out, 0.88, 2.2);
};
const wolfYelp = () => {
  const f = rand(620, 760);
  return single(rand(0.22, 0.32), { pitch: (u) => f * (0.8 + 0.6 * arch(u * 1.3) - 0.35 * u), loud: (u) => hump(u, 0.05, 0.6), open: (u) => 0.4 + 0.5 * arch(u), rough: 0.15, air: 0.35, size: 0.72, clean: 0.75 }, 0.8, 1.5);
};
/** Whines, each shorter and weaker than the last. */
const wolfDying = () => {
  const out = make(2.1), f = rand(640, 720);
  [[0, 0.62, 1], [0.75, 0.5, 0.6], [1.4, 0.42, 0.32]].forEach(([at, dur, k], i) =>
    call(out, at, dur, { pitch: (u) => f * (1.1 - 0.45 * u - i * 0.1), loud: (u) => hump(u, 0.12, 0.7), open: () => 0.25, rough: 0.12, air: 0.3, size: 0.75, clean: 0.8 }, k));
  return finish(out, 0.75, 1.3);
};
/** Panting, in and out. */
const wolfBreath = () => {
  const out = make(0.95);
  for (let i = 0; i < 6; i++) hiss(out, i * 0.15, 0.13, i % 2 ? 1500 : 2300, i % 2 ? 1100 : 2500, 0.9, i % 2 ? 1 : 0.55, 0.3, 0.2, 90);
  return finish(out, 0.34, 1.1);
};

// ---------------------------------------------------------------- bear: huge chest; bellows, moans, huffs and snapping teeth

const bearGrowl = () => {
  const f = rand(50, 60);
  return single(rand(1.6, 2.2), { pitch: (u) => f * (1 + 0.16 * Math.sin(u * 8)), loud: (u) => hump(u, 0.25, 0.4), open: (u) => 0.1 + 0.2 * arch(u), rough: 0.6, air: 0.5, size: 1.65, clean: 0.2 }, 0.88, 1.9);
};
/** A hoarse bellow from the bottom of the chest that swells twice. */
const bearRoar = () => {
  const dur = rand(2.7, 3.1), f = rand(84, 98), out = make(dur + 0.05);
  const loud = (u: number) => curve([[0, 0], [0.1, 0.8], [0.25, 1], [0.42, 0.62], [0.58, 1], [0.75, 0.7], [1, 0]], u);
  bigVoice(out, 0, dur, { pitch: (u) => f * (0.72 + 0.4 * loud(u) - 0.12 * u), loud, open: (u) => 0.15 + 0.75 * loud(u), rough: 0.9, air: 0.6, size: 1.75 });
  deepen(out, 1900);
  return finish(out, 0.97, 2.8);
};
const bearLunge = () => {
  const dur = rand(1.0, 1.2), f = rand(95, 110), out = make(dur + 0.05);
  bigVoice(out, 0, dur, { pitch: (u) => f * (1.1 - 0.4 * u), loud: (u) => hump(u, 0.08, 0.5), open: (u) => 0.9 - 0.6 * u, rough: 0.95, air: 0.8, size: 1.6 });
  deepen(out, 2100);
  return finish(out, 0.97, 2.8);
};
/** A blast of breath and the teeth clapping shut. */
const bearSnarl = () => {
  const out = make(0.6), clap = rand(0.26, 0.32);
  hiss(out, 0, 0.27, 640, 260, 0.6, 1.1, 0.12, 0.4, 200);
  call(out, 0, 0.36, { pitch: (u) => 95 - 30 * u, loud: (u) => hump(u, 0.08, 0.6), open: (u) => 0.8 - 0.6 * u, rough: 1, air: 1.8, size: 1.45 });
  for (const [f, a] of [[780, 0.6], [1340, 0.5], [2150, 0.3]]) mode(out, clap, f * rand(0.95, 1.05), a, 0.03);
  return finish(out, 0.92, 2);
};
/** It bawls when hurt. */
const bearYelp = () => {
  const f = rand(165, 195);
  return single(rand(0.6, 0.8), { pitch: (u) => f * (1.1 - 0.4 * u), loud: (u) => hump(u, 0.08, 0.5), open: (u) => 0.75 - 0.4 * u, rough: 0.55, air: 0.9, size: 1.4, clean: 0.25 }, 0.9, 2);
};
const bearDying = () => {
  const f = rand(125, 145);
  return single(2.8, { pitch: (u) => f * (1.08 - 0.5 * u) * (1 + 0.04 * Math.sin(u * 40)), loud: (u) => hump(u, 0.12, 0.75), open: (u) => 0.45 * (1 - u), rough: 0.35, air: 0.7, size: 1.5, clean: 0.45 }, 0.88, 1.7);
};
const bearBreath = () => {
  const out = make(0.85);
  for (const at of [0, 0.42]) hiss(out, at, 0.32, 430, 190, 0.55, at ? 0.75 : 1, 0.2, 0.3, 90);
  return finish(out, 0.6, 1.4);
};

/** How to make each cry, and how many different takes to keep. */
export const CRIES = {
  'tiger-growl': [tigerGrowl, 3], 'tiger-roar': [tigerRoar, 2], 'tiger-lunge': [tigerLunge, 2], 'tiger-snarl': [tigerSnarl, 4], 'tiger-yelp': [tigerYelp, 3], 'tiger-dying': [tigerDying, 1], 'tiger-breath': [tigerBreath, 2],
  'wolf-growl': [wolfGrowl, 3], 'wolf-roar': [wolfHowl, 1], 'wolf-lunge': [wolfLunge, 2], 'wolf-snarl': [wolfSnarl, 4], 'wolf-yelp': [wolfYelp, 3], 'wolf-dying': [wolfDying, 1], 'wolf-breath': [wolfBreath, 2],
  'bear-growl': [bearGrowl, 3], 'bear-roar': [bearRoar, 2], 'bear-lunge': [bearLunge, 2], 'bear-snarl': [bearSnarl, 4], 'bear-yelp': [bearYelp, 3], 'bear-dying': [bearDying, 1], 'bear-breath': [bearBreath, 2],
} satisfies Record<`${BeastKind}-${Cry}`, [() => Float32Array, number]>;
