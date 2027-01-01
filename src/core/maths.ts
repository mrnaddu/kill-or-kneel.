/** Plain number helpers. Nothing here needs three.js, so the sound worker can use them too. */
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 to 1 with a gentle start and end. */
export const soften = (t: number) => t * t * (3 - 2 * t);
/** The same as x goes from a to b. */
export const smooth = (a: number, b: number, x: number) => soften(clamp01((x - a) / (b - a)));
/** Smooth curve through [position, value] keys. */
export function curve(keys: readonly (readonly [number, number])[], x: number) {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i];
    if (x <= x1) {
      const [x0, y0] = keys[i - 1];
      return y0 + (y1 - y0) * smooth(x0, x1, x);
    }
  }
  return keys[keys.length - 1][1];
}
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];
/** Frame-rate independent smoothing factor. */
export const expDamp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
