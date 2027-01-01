import { clamp } from './maths';

/** Render settings from best to fastest; the game steps down until it holds ~60 fps. `soft` (shadow edges), `ao`, `fog` and `dof` are samples per pixel; `mirror` redraws puddle reflections every n-th frame. */
export const QUALITY = [
  { scale: 1.5, samples: 4, bloom: true, shadow: 4096, soft: 14, ao: 16, fog: 20, dof: 20, mirror: 1, blur: true },
  { scale: 1, samples: 4, bloom: true, shadow: 2048, soft: 12, ao: 16, fog: 16, dof: 16, mirror: 1, blur: true },
  { scale: 1, samples: 2, bloom: false, shadow: 2048, soft: 8, ao: 12, fog: 12, dof: 12, mirror: 2, blur: true },
  { scale: 0.75, samples: 2, bloom: false, shadow: 2048, soft: 4, ao: 8, fog: 8, dof: 8, mirror: 3, blur: true },
  { scale: 0.65, samples: 2, bloom: false, shadow: 1024, soft: 1, ao: 8, fog: 8, dof: 0, mirror: 0, blur: true },
] as const;
const QUALITY_KEY = 'steelbound.quality';
/** Average frame time (ms) above which quality drops. */
const SLOW_FRAME = 19.5;
/** The same over a longer stretch: just missing 60 fps the whole time is felt as judder. */
const STEADY_FRAME = 17.05;
const STEADY_COUNT = 300;

/** The level to start at: where it settled last time. Once a day one level higher, so a one-off slowdown doesn't stick forever. */
export function savedQuality() {
  let saved = 0, lift = 0;
  try {
    saved = Number(localStorage.getItem(QUALITY_KEY)) || 0;
    const today = new Date().toDateString();
    if (localStorage.getItem(QUALITY_KEY + '.tried') !== today) lift = 1;
    localStorage.setItem(QUALITY_KEY + '.tried', today);
  } catch { /* storage blocked */ }
  return clamp(Math.floor(saved) - lift, 0, QUALITY.length - 1);
}

export function saveQuality(level: number) {
  try {
    localStorage.setItem(QUALITY_KEY, String(level));
  } catch { /* storage blocked */ }
}

/** Watches how long frames take and says when this machine cannot keep up. */
export class FrameWatch {
  private readonly times: number[] = [];
  private settle = 30;
  private steadySum = 0;
  private steadyFrames = 0;

  /** Forget recent frame times: something slow just happened that says nothing about the graphics. */
  restart() {
    this.settle = 45;
    this.times.length = this.steadySum = this.steadyFrames = 0;
  }

  /** The graphics level changed: give it a few frames before judging it. */
  changed() {
    this.times.length = 0;
    this.settle = 10;
  }

  /** Add a frame. Returns the average frame time once it is too long, otherwise 0. `calm`: only step in if it crawls. */
  add(ms: number, calm: boolean): number {
    if (ms > 250) return 0;
    if (this.settle > 0) {
      this.settle--;
      return 0;
    }
    this.times.push(ms);
    this.steadySum += Math.min(ms, 34); // a single hitch counts as one missed frame
    this.steadyFrames++;
    if (this.times.length < 40) return 0;
    // Ignore the slowest few frames: one-off hitches are not a slow GPU.
    const kept = this.times.sort((a, b) => a - b).slice(0, 36);
    const avg = kept.reduce((a, b) => a + b, 0) / kept.length;
    this.times.length = 0;
    let steady = 0;
    if (this.steadyFrames >= STEADY_COUNT) {
      steady = this.steadySum / this.steadyFrames;
      this.steadySum = this.steadyFrames = 0;
    }
    if (calm ? avg <= 30 : avg <= SLOW_FRAME && steady <= STEADY_FRAME) return 0;
    this.steadySum = this.steadyFrames = 0;
    return avg;
  }
}
