/**
 * The crowd's voices, worked out from how throats and mouths make sound: a buzz from the vocal cords, coloured by the shape
 * of the mouth, and many people never quite together. No audio files. Every function returns a left and a right channel.
 */
import { lerp, rand } from '../core/maths';

export const VOICE_RATE = 22050;
type Stereo = [Float32Array, Float32Array];
const TAU = Math.PI * 2;
const stereo = (seconds: number): Stereo => [new Float32Array(Math.ceil(seconds * VOICE_RATE)), new Float32Array(Math.ceil(seconds * VOICE_RATE))];

/** Where the mouth rings for each vowel, in Hz, for a man; a woman's or child's mouth is smaller and rings higher. */
const VOWELS = { a: [730, 1150, 2500], e: [540, 1750, 2500], o: [500, 880, 2450], u: [340, 780, 2300], i: [320, 2150, 2850], y: [600, 1250, 2450] } as const;
type Vowel = keyof typeof VOWELS;

interface Cry {
  at: number; lasts: number; high: boolean;
  /** Pitch over the length of it (0 to 1), and the vowels it passes through. */
  pitch: (u: number) => number; from: Vowel; to: Vowel;
  /** Breath in the voice, and how hoarse it is, 0 to 1. */
  breath: number; rough: number;
  /** Share of its length spent swelling. */
  rise: number; loud: number;
  bright?: boolean;
}

/** One throat, added to both channels wherever it stands. */
function cry([left, right]: Stereo, c: Cry) {
  const from = Math.floor(c.at * VOICE_RATE), n = Math.min(Math.floor(c.lasts * VOICE_RATE), left.length - from);
  const mouth = c.high ? rand(1.12, 1.24) : rand(0.93, 1.06), pan = Math.random(), l = Math.cos(pan * 1.57) * c.loud, r = Math.sin(pan * 1.57) * c.loud;
  const a = VOWELS[c.from], b = VOWELS[c.to], wide = [90, 120, 190], level = c.bright ? [0.8, 1.5, 1.5] : [1, 1, 0.8]; // a raised voice carries in the upper rings
  const y1 = [0, 0, 0], y2 = [0, 0, 0], cos = [0, 0, 0], damp = [0, 0, 0], gain = [0, 0, 0];
  const wobble = rand(4.5, 6.5), off = rand(0, 6);
  let phase = Math.random(), shake = 0, last = 0, f0 = 0, env = 0, tilt = 0;
  for (let i = 0; i < n; i++) {
    if (i % 32 === 0) {
      const u = i / n, open = Math.min(1, u * 2.4);
      shake += (rand(-1, 1) - shake) * 0.16;
      f0 = c.pitch(u) * (1 + 0.045 * c.rough * shake + 0.012 * Math.sin((i / VOICE_RATE) * TAU * wobble + off));
      env = u < c.rise ? Math.sin((u / c.rise) * 1.57) : Math.cos(((u - c.rise) / (1 - c.rise)) * 1.57) ** 1.2;
      env *= 1 + 0.35 * c.rough * shake;
      for (let k = 0; k < 3; k++) {
        const f = Math.min(9500, lerp(a[k], b[k], open) * mouth), rad = Math.exp((-Math.PI * wide[k] * 1.4) / VOICE_RATE);
        cos[k] = 2 * rad * Math.cos((TAU * f) / VOICE_RATE);
        damp[k] = rad * rad;
        gain[k] = level[k] * (1 - rad) * 2.2;
      }
    }
    phase += f0 / VOICE_RATE;
    if (phase >= 1) phase -= 1;
    // The cords open slowly and shut fast; the ear hears the change in flow.
    const flow = phase < 0.6 ? Math.sin((phase / 0.6) * 1.57) ** 2 : phase < 0.76 ? Math.cos(((phase - 0.6) / 0.16) * 1.57) : 0;
    const puff = (Math.random() * 2 - 1) * c.breath * (0.35 + 0.65 * flow);
    tilt += (flow - last - tilt) * 0.62;
    last = flow;
    const x = (tilt * 5 * (1 - 0.6 * c.breath) + puff * 0.55) * env;
    let s = 0;
    for (let k = 0; k < 3; k++) {
      const y = gain[k] * x + cos[k] * y1[k] - damp[k] * y2[k];
      y2[k] = y1[k];
      y1[k] = y;
      s += y;
    }
    left[from + i] += s * l;
    right[from + i] += s * r;
  }
}

/** Two palms meeting. */
function clap([left, right]: Stereo, at: number, loud: number) {
  const from = Math.floor(at * VOICE_RATE), f = rand(750, 1700), pan = Math.random(), g = 2 * Math.sin((Math.PI * f) / VOICE_RATE), fall = rand(0.004, 0.009) * VOICE_RATE;
  let low = 0, band = 0;
  for (let i = 0; i < VOICE_RATE * 0.05 && from + i < left.length; i++) {
    const high = (Math.random() * 2 - 1) * Math.exp(-i / fall) - low - 0.8 * band;
    band += g * high;
    low += g * band;
    left[from + i] += band * loud * Math.cos(pan * 1.57);
    right[from + i] += band * loud * Math.sin(pan * 1.57);
  }
}

/** Feet on boards. */
function stamp([left, right]: Stereo, at: number, loud: number) {
  const from = Math.floor(at * VOICE_RATE), f = rand(68, 105), pan = rand(0.3, 0.7);
  let low = 0;
  for (let i = 0; i < VOICE_RATE * 0.16 && from + i < left.length; i++) {
    const t = i / VOICE_RATE;
    low += (Math.random() * 2 - 1 - low) * 0.06;
    const s = (Math.sin(TAU * f * t) * Math.exp(-t * 26) + low * 2.5 * Math.exp(-t * 40)) * Math.min(1, i / 40) * loud;
    left[from + i] += s * (1 - pan);
    right[from + i] += s * pan;
  }
}

/** Set the level, soften what sticks out, and take off what the damp air between would. */
function mix(out: Stereo, peak: number, air = 0.72): Stereo {
  let sum = 0, count = 0;
  for (const ch of out) {
    let y = 0, slow = 0;
    for (let i = 0; i < ch.length; i++) {
      y += (ch[i] - y) * air;
      slow += (y - slow) * 0.012;
      ch[i] = y - slow;
      if (Math.abs(ch[i]) > 1e-5) { sum += ch[i] * ch[i]; count++; }
    }
  }
  const k = 0.9 / (Math.sqrt(sum / Math.max(1, count)) * 2.6 || 1);
  for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] = Math.tanh(ch[i] * k) * peak * Math.min(1, (ch.length - i) / 900);
  return out;
}

const women = () => Math.random() < 0.34;
/** A pitch to shout at or to speak at. */
const shout = (high: boolean) => (high ? rand(330, 470) : rand(175, 300));
const speak = (high: boolean) => (high ? rand(190, 250) : rand(95, 150));

/** "Yeah!" and "aah!": most at once, some late, a few going on after the rest. */
function roar() {
  const out = stereo(3.2);
  for (let k = 0; k < 44; k++) {
    const high = women(), f = shout(high), lasts = rand(0.7, 2.1), top = rand(1.08, 1.3);
    cry(out, {
      at: Math.random() ** 1.8 * 0.95, lasts, high, bright: true, from: Math.random() < 0.55 ? 'e' : 'o', to: 'a', breath: rand(0.15, 0.45), rough: rand(0.4, 1), rise: rand(0.08, 0.25), loud: rand(0.35, 1),
      pitch: (u) => f * (u < 0.25 ? lerp(0.86, top, u * 4) : lerp(top, 0.78, (u - 0.25) / 0.75)),
    });
  }
  return mix(out, 0.8);
}
/** "Ooh": up as it lands, and down again. */
function ooh() {
  const out = stereo(1.7);
  for (let k = 0; k < 30; k++) {
    const high = women(), f = speak(high) * rand(1.15, 1.5);
    cry(out, {
      at: Math.random() ** 1.4 * 0.38, lasts: rand(0.55, 1.15), high, from: 'u', to: Math.random() < 0.7 ? 'o' : 'u', breath: rand(0.2, 0.4), rough: rand(0.15, 0.5), rise: rand(0.2, 0.4), loud: rand(0.4, 1),
      pitch: (u) => f * (u < 0.3 ? lerp(1, 1.24, u / 0.3) : lerp(1.24, 0.74, (u - 0.3) / 0.7)),
    });
  }
  return mix(out, 0.7);
}
/** "Aww": sinking. */
function groan() {
  const out = stereo(2.4);
  for (let k = 0; k < 34; k++) {
    const high = women(), f = speak(high) * rand(1.2, 1.7);
    cry(out, {
      at: Math.random() * 0.5, lasts: rand(0.9, 1.8), high, from: 'a', to: 'o', breath: rand(0.25, 0.5), rough: rand(0.3, 0.7), rise: rand(0.12, 0.25), loud: rand(0.4, 1),
      pitch: (u) => f * lerp(1.1, 0.6, u ** 0.8),
    });
  }
  return mix(out, 0.75);
}
/** Breath drawn in, a scream or two, then the noise breaking out. */
function gasp() {
  const out = stereo(2.9);
  for (let k = 0; k < 26; k++) cry(out, { at: Math.random() * 0.16, lasts: rand(0.25, 0.45), high: women(), bright: true, from: 'y', to: 'a', breath: 1, rough: 0.2, rise: 0.7, loud: rand(0.7, 1.4), pitch: () => 140 });
  for (let k = 0; k < 3; k++) {
    const f = rand(520, 700);
    cry(out, { at: rand(0.25, 0.7), lasts: rand(0.5, 1), high: true, from: 'e', to: 'a', breath: 0.3, rough: 0.8, rise: 0.12, loud: rand(0.3, 0.5), pitch: (u) => f * lerp(1.05, 0.8, u * u) });
  }
  for (let k = 0; k < 30; k++) {
    const high = women(), f = shout(high) * 0.86;
    cry(out, { at: rand(0.4, 1.3), lasts: rand(0.7, 1.5), high, bright: true, from: 'o', to: 'a', breath: rand(0.2, 0.5), rough: rand(0.4, 1), rise: 0.2, loud: rand(0.3, 0.9), pitch: (u) => f * lerp(1.15, 0.75, u) });
  }
  return mix(out, 0.8);
}
/** "Hey!", with a stamp and a clap, all together. */
function beat() {
  const out = stereo(0.6);
  for (let k = 0; k < 30; k++) {
    const high = women(), f = shout(high) * 0.8;
    cry(out, { at: Math.abs(rand(-0.035, 0.05)), lasts: rand(0.2, 0.34), high, bright: true, from: 'e', to: 'e', breath: rand(0.2, 0.4), rough: rand(0.3, 0.9), rise: 0.12, loud: rand(0.4, 1), pitch: (u) => f * lerp(1.12, 0.82, u) });
  }
  for (let k = 0; k < 16; k++) stamp(out, rand(0, 0.05), rand(0.12, 0.25));
  for (let k = 0; k < 14; k++) clap(out, rand(0, 0.045), rand(0.5, 1.1));
  return mix(out, 0.8);
}
function claps() {
  const out = stereo(4);
  for (let k = 0; k < 34; k++) {
    const pace = rand(0.17, 0.27), stop = rand(1.6, 3.7), loud = rand(0.3, 1);
    for (let t = rand(0, 0.7); t < stop; t += pace * rand(0.94, 1.06)) clap(out, t, loud * Math.min(1, (stop - t) * 1.5));
  }
  return mix(out, 0.55, 0.5);
}
/** Talk that never comes to words, wrapped end to start so that it can go round for ever. */
function murmur() {
  const seconds = 11, over = 1, long = stereo(seconds + over);
  for (let k = 0; k < 20; k++) {
    const high = women(), f = speak(high), loud = rand(0.35, 1), names = Object.keys(VOWELS) as Vowel[];
    for (let t = rand(0, 1.5); t < seconds + over - 0.4;) {
      // A few words in one breath, falling, and then listening.
      const words = Math.floor(rand(3, 11));
      for (let w = 0; w < words && t < seconds + over - 0.4; w++) {
        const lasts = rand(0.1, 0.24), g = f * (lerp(1.12, 0.88, w / words) + rand(-0.07, 0.07));
        cry(long, { at: t, lasts, high, from: names[Math.floor(Math.random() * 6)], to: names[Math.floor(Math.random() * 6)], breath: rand(0.15, 0.4), rough: 0.25, rise: 0.3, loud, pitch: (u) => g * (1 - 0.06 * u) });
        t += lasts * rand(0.8, 1.15);
      }
      t += rand(0.4, 2.8);
    }
  }
  const n = seconds * VOICE_RATE, lap = over * VOICE_RATE;
  return mix(long.map((ch) => {
    for (let i = 0; i < lap; i++) ch[i] = ch[i] * Math.sqrt(i / lap) + ch[n + i] * Math.sqrt(1 - i / lap);
    return ch.slice(0, n);
  }) as Stereo, 0.5, 0.5);
}

export const CRIES = { roar: [roar, 3], ooh: [ooh, 3], groan: [groan, 2], gasp: [gasp, 2], beat: [beat, 3], claps: [claps, 1], murmur: [murmur, 1] } satisfies Record<string, [() => Stereo, number]>;
export type CryName = keyof typeof CRIES;
