import * as THREE from 'three';

/** Seamlessly repeating fractal noise, about 0 to 1: big shapes with ever smaller ones on top. `ridge` folds it into creases. */
export function fractal(size: number, cells: number, octaves: number, ridge = false): Float32Array {
  const out = new Float32Array(size * size);
  let total = 0;
  for (let k = 0, n = cells, a = 1; k < octaves && n <= size; k++, n *= 2, a *= 0.55) {
    const lattice = Float32Array.from({ length: n * n }, Math.random);
    // Where each column falls in the lattice is the same on every row.
    const i0 = new Int32Array(size), i1 = new Int32Array(size), f = new Float32Array(size);
    for (let x = 0; x < size; x++) {
      const u = (x / size) * n, i = Math.floor(u), t = u - i;
      i0[x] = i;
      i1[x] = (i + 1) % n;
      f[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0; y < size; y++) {
      const r0 = i0[y] * n, r1 = i1[y] * n, fy = f[y];
      for (let x = 0; x < size; x++) {
        const a0 = lattice[r0 + i0[x]], b0 = lattice[r0 + i1[x]], a1 = lattice[r1 + i0[x]], b1 = lattice[r1 + i1[x]], fx = f[x];
        const top = a0 + (b0 - a0) * fx, v = top + (a1 + (b1 - a1) * fx - top) * fy;
        out[y * size + x] += a * (ridge ? 1 - Math.abs(v * 2 - 1) : v);
      }
    }
    total += a;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** The canvas behind a texture made in code. */
const canvasOf = (t: THREE.Texture) => t.image as HTMLCanvasElement;

/** Brightness of a painted texture as a height, 0 to 1. */
export function heightsOf(t: THREE.Texture): Float32Array {
  const c = canvasOf(t), d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, h = new Float32Array(c.width * c.height);
  for (let i = 0; i < h.length; i++) h[i] = d[i * 4 + 1] / 255;
  return h;
}

/**
 * Normal map: which way every spot of a surface faces, worked out from its height. `steep` is the height of
 * the relief in pixels. Repeats exactly like `like`, the colour map it lies under.
 */
export function normalMap(h: Float32Array, steep: number, like: THREE.Texture): THREE.CanvasTexture {
  const { width: w, height: n } = canvasOf(like), c = document.createElement('canvas');
  c.width = w;
  c.height = n;
  const g = c.getContext('2d')!, img = g.createImageData(w, n), d = img.data;
  for (let y = 0; y < n; y++) {
    const up = ((y + n - 1) % n) * w, at = y * w, down = ((y + 1) % n) * w;
    for (let x = 0; x < w; x++) {
      const l = (x + w - 1) % w, r = (x + 1) % w;
      // Sobel: each slope measured over three rows, which keeps single-pixel specks from sparkling.
      const sx = (h[up + r] - h[up + l] + 2 * (h[at + r] - h[at + l]) + h[down + r] - h[down + l]) * 0.125 * steep;
      const sy = (h[up + l] - h[down + l] + 2 * (h[up + x] - h[down + x]) + h[up + r] - h[down + r]) * 0.125 * steep;
      const k = 127.5 / Math.sqrt(sx * sx + sy * sy + 1), o = (at + x) * 4;
      d[o] = 127.5 - sx * k;
      d[o + 1] = 127.5 - sy * k;
      d[o + 2] = 127.5 + k;
      d[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.copy(like.repeat);
  t.anisotropy = 4;
  return t;
}
