/**
 * The sounds of a fight, worked out from how the things in it ring, tear and thump: no audio files. Every function
 * returns one take of a sound; takes differ a little, as real blows do.
 */
export const RATE = 44100;
const TAU = Math.PI * 2;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const make = (seconds: number) => new Float32Array(Math.ceil(seconds * RATE));

/** One way a struck thing vibrates: a pitch dying away, 60 dB down after `ring` seconds. */
export function mode(out: Float32Array, at: number, freq: number, amp: number, ring: number) {
  if (freq > 17000 || amp < 1e-4) return;
  const w = (TAU * freq) / RATE, r = Math.exp(-6.9 / (ring * RATE)), k = 2 * r * Math.cos(w), rr = r * r;
  let a = 0, b = amp * Math.sin(w);
  const from = Math.floor(at * RATE), to = Math.min(out.length, from + Math.ceil(ring * 1.2 * RATE));
  for (let i = from; i < to; i++) {
    out[i] += b;
    const c = k * b - rr * a;
    a = b;
    b = c;
  }
}

/** Rushing noise round a pitch gliding from `f0` to `f1`. `rough` (0 to 1) breaks it up, as cloth tearing or steel grating. */
export function hiss(out: Float32Array, at: number, dur: number, f0: number, f1: number, width: number, amp: number, rise = 0.1, rough = 0, grain = 180) {
  const from = Math.floor(at * RATE), n = Math.floor(dur * RATE);
  let low = 0, band = 0, tear = 1, goal = 1;
  for (let i = 0; i < n && from + i < out.length; i++) {
    const u = i / n, f = f0 * Math.pow(f1 / f0, u), g = 2 * Math.sin((Math.PI * Math.min(f, RATE / 7)) / RATE);
    if (Math.random() < grain / RATE) goal = 1 - rough * Math.random();
    tear += (goal - tear) * 0.02;
    const high = Math.random() * 2 - 1 - low - width * band;
    band += g * high;
    low += g * band;
    const env = u < rise ? u / rise : Math.pow(1 - (u - rise) / (1 - rise), 2);
    out[from + i] += band * width * env * tear * amp;
  }
}

/** Something heavy and soft: a falling note, driven hard enough that small speakers still give its upper half. */
export function thump(out: Float32Array, at: number, f0: number, f1: number, dur: number, amp: number) {
  const from = Math.floor(at * RATE), n = Math.floor(dur * RATE);
  let phase = 0;
  for (let i = 0; i < n && from + i < out.length; i++) {
    const u = i / n;
    phase += (TAU * (f1 + (f0 - f1) * Math.exp(-u * 6))) / RATE;
    const s = Math.sin(phase);
    out[from + i] += (s * 0.6 + Math.tanh(s * 3 + 0.6) * 0.4) * Math.min(1, i / 60) * Math.pow(1 - u, 2.2) * amp;
  }
}

/** Flesh and gristle giving way: short, dry, dull tears close together. Noise only, since anything with a pitch sounds like water. */
function gristle(out: Float32Array, at: number, dur: number, count: number, amp: number) {
  for (let k = 0; k < count; k++) {
    const u = (k + Math.random()) / count, f = rand(480, 1250);
    hiss(out, at + dur * u, rand(0.008, 0.022), f * 1.5, f * 0.7, 1.1, amp * rand(0.4, 1) * (1 - 0.6 * u), 0.06, 0.5, 900);
  }
  hiss(out, at, dur * 1.2, 760, 330, 1.1, amp * 0.8, 0.05, 0.7, 500);
}

/** Bring the loudest moment to `peak`, rounding off spikes, and let the end fade. */
export function finish(out: Float32Array, peak = 0.9, drive = 1.4) {
  let max = 0;
  for (const v of out) max = Math.max(max, Math.abs(v));
  const k = drive / (max || 1), top = peak / Math.tanh(drive), fade = Math.min(out.length, 1200);
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * k) * top * Math.min(1, (out.length - i) / fade);
  return out;
}

/** A sword blade struck: a long bar held at one end, bending and twisting in dozens of ways at once. */
function blade(out: Float32Array, at: number, amp: number, hard: number, ring: number) {
  const f1 = rand(52, 72), twist = rand(430, 560), where = rand(0.2, 0.8);
  const voice = (f: number, a: number) => {
    // A short, hard contact wakes the high notes; the hands on the grip choke the low ones.
    const lively = Math.exp(-Math.pow(f / (4200 + 5200 * hard), 2)) * Math.min(1, Math.pow(f / 1500, 1.3));
    const t = ring * (0.25 + 0.95 / (1 + Math.pow(f / 3200, 1.4))) * rand(0.7, 1.3);
    mode(out, at, f, a * lively, t);
    mode(out, at, f * rand(1.0015, 1.006), a * lively * 0.6, t * 0.8); // the two edges are never quite alike, so it shimmers
  };
  for (let n = 4; n < 24; n++) voice(f1 * Math.pow((2 * n + 1) / 3.011, 2) * rand(0.985, 1.015), amp * (0.35 + 0.65 * Math.abs(Math.sin(n * Math.PI * where))) * rand(0.6, 1));
  for (let n = 2; n < 16; n++) voice(twist * n * rand(0.98, 1.02), amp * 0.45 * Math.abs(Math.cos(n * Math.PI * where)) * rand(0.5, 1));
}

/** Steel on steel, edge to edge. They meet, bounce apart and meet again within a few hundredths of a second. */
function clash() {
  const out = make(1.5);
  let t = 0.001, a = 1;
  for (let k = 0; k < 3; k++) {
    blade(out, t, a * 0.5, 0.9 * a, 0.95);
    blade(out, t, a * 0.42, 0.8 * a, 0.7);
    hiss(out, t, 0.012, 5200, 2600, 1.2, a * 5, 0.02);
    t += rand(0.012, 0.04);
    a *= rand(0.22, 0.5);
  }
  thump(out, 0, 210, 120, 0.05, 1.6);
  if (Math.random() < 0.6) hiss(out, 0.03, rand(0.12, 0.26), rand(3600, 5200), rand(5200, 7600), 0.35, 1.5, 0.25, 0.8, 420);
  return finish(out);
}

/** Blades touching and sliding along each other. */
function scrape() {
  const out = make(0.6), dur = rand(0.18, 0.36);
  blade(out, 0.001, 0.12, 0.5, 0.35);
  hiss(out, 0, dur, rand(2600, 3600), rand(4800, 7200), 0.22, 1, 0.35, 0.85, 520);
  hiss(out, 0, dur, rand(6500, 8200), rand(5200, 6200), 0.4, 0.5, 0.3, 0.8, 700);
  return finish(out, 0.8, 1);
}

/** A weapon's steel on a breastplate: a curved sheet with a padded body behind it, so it clanks rather than rings. */
function plate(helm: boolean) {
  const out = make(helm ? 1 : 0.7), low = helm ? rand(480, 640) : rand(250, 340), ring = helm ? 0.62 : 0.27;
  for (let k = 0; k < 34; k++) {
    const f = low * Math.pow(22, Math.pow(k / 34, 0.85)) * rand(0.96, 1.04);
    mode(out, 0.001, f, rand(0.35, 1) * Math.pow(1 - k / 40, 0.9), ring * rand(0.6, 1.3) / (1 + f / 4500));
  }
  hiss(out, 0, 0.014, 3600, 1500, 1.2, 9, 0.03);
  thump(out, 0, helm ? 240 : 170, helm ? 130 : 68, helm ? 0.07 : 0.13, helm ? 2 : 2.4);
  // Straps and loose plates settle.
  for (let k = 0; k < (helm ? 2 : 6); k++) {
    const t = rand(0.03, 0.2), f = rand(900, 2600);
    for (const r of [1, 1.58, 2.31, 3.4]) mode(out, t, f * r * rand(0.97, 1.03), rand(0.2, 0.6) / r, 0.05);
  }
  return finish(out);
}

/** A blow on mail: hundreds of small rings thrown against each other over a padded coat. */
function mail() {
  const out = make(0.5);
  for (let k = 0; k < 130; k++) {
    const late = Math.random() < 0.25, t = late ? rand(0.05, 0.28) : -Math.log(1 - Math.random() * 0.98) * 0.017;
    const f = rand(2700, 9800), a = rand(0.15, 0.7) * Math.exp(-t * 8);
    mode(out, t, f, a, rand(0.018, 0.05));
    mode(out, t, f * rand(1.4, 1.75), a * 0.5, 0.02);
  }
  hiss(out, 0, 0.09, 1700, 700, 1, 2.6, 0.05);
  thump(out, 0, 150, 70, 0.12, 0.75);
  return finish(out);
}

/** A cut going through cloth and into the body. */
function slice(deep: boolean) {
  const out = make(deep ? 0.36 : 0.26), dur = deep ? 0.15 : 0.1;
  hiss(out, 0, dur, rand(6000, 7200), rand(1700, 2300), 0.6, 1.4, 0.12, 0.45, 600); // the edge
  hiss(out, 0.004, dur * 0.85, 2600, 1100, 0.8, 1.4, 0.1, 0.95, 330); // cloth and skin parting
  thump(out, 0.006, 190, 85, 0.1, deep ? 0.8 : 0.55);
  gristle(out, 0.012, deep ? 0.12 : 0.06, deep ? 9 : 5, deep ? 1.5 : 1.1);
  return finish(out);
}

/** A point punching through cloth and into the body: a tick, a rip and a dull stop. */
function stab() {
  const out = make(0.3);
  hiss(out, 0, 0.022, rand(4800, 6000), 2200, 0.8, 2, 0.06, 0.3, 700);
  hiss(out, 0.006, 0.055, 2500, 900, 0.9, 1.9, 0.08, 0.9, 420);
  thump(out, 0.01, 185, 80, 0.11, 0.55);
  thump(out, 0.01, 340, 170, 0.045, 0.5);
  gristle(out, 0.014, 0.07, 6, 1.7);
  return finish(out);
}

/** Bone giving way. */
function crack() {
  const out = make(0.22);
  for (let k = 0, t = 0.001; k < 6; k++, t += rand(0.002, 0.013)) {
    const f = rand(700, 1500), a = k === 0 ? 1 : rand(0.3, 0.9);
    for (const r of [1, 1.72, 2.6, 3.9]) mode(out, t, f * r * rand(0.95, 1.05), a / Math.sqrt(r), rand(0.014, 0.034));
    hiss(out, t, 0.005, 4200, 2600, 1.2, a * 3, 0.05);
  }
  thump(out, 0, 230, 110, 0.05, 0.9);
  return finish(out);
}

/** A heavy blow to the body: meat, breath and ribs. */
function thud(padded: boolean) {
  const out = make(0.4);
  thump(out, 0, padded ? 130 : 160, padded ? 55 : 64, 0.2, 1);
  thump(out, 0.002, padded ? 300 : 390, 170, 0.07, padded ? 0.7 : 1);
  hiss(out, 0, padded ? 0.1 : 0.06, padded ? 900 : 1900, 380, 1, padded ? 3 : 3.4, 0.04, 0.3);
  if (padded) hiss(out, 0.01, 0.13, 2300, 1100, 0.8, 0.22, 0.2, 0.8, 300); // the quilting shifts
  return finish(out);
}

/** The flat of a blade across the body. */
function slap() {
  const out = make(0.35);
  hiss(out, 0, 0.03, 2600, 1100, 0.9, 2.6, 0.03);
  thump(out, 0, 260, 130, 0.06, 0.6);
  blade(out, 0.001, 0.12, 0.4, 0.3);
  return finish(out);
}

/** A wooden shaft: a dry, hollow knock. */
function wood() {
  const out = make(0.3), f = rand(310, 430);
  for (const [r, a, t] of [[1, 1, 0.11], [2.24, 0.8, 0.075], [3.1, 0.5, 0.055], [4.7, 0.42, 0.04], [6.9, 0.25, 0.028], [9.6, 0.15, 0.02]]) mode(out, 0.001, f * r * rand(0.97, 1.03), a, t * rand(0.8, 1.2));
  hiss(out, 0, 0.007, 3000, 1500, 1.2, 1.6, 0.05);
  thump(out, 0, 180, 105, 0.05, 0.7);
  return finish(out);
}

/** What there is, how to make it, and how many different takes to keep. */
export const TAKES = {
  clash: [clash, 6],
  scrape: [scrape, 4],
  plate: [() => plate(false), 5],
  helm: [() => plate(true), 3],
  mail: [mail, 4],
  slice: [() => slice(false), 4],
  gash: [() => slice(true), 4],
  stab: [stab, 4],
  crack: [crack, 3],
  thud: [() => thud(false), 4],
  padded: [() => thud(true), 4],
  slap: [slap, 3],
  wood: [wood, 4],
} satisfies Record<string, [() => Float32Array, number]>;
