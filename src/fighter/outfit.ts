import * as THREE from 'three';
import { coated } from '../render/clearcoat';
import { fractal, heightsOf, normalMap } from '../render/relief';
import { scatter } from './skin';
import { armRadius, forearmRadius } from './anatomy';
import { buildFace, CHIN, CROWN, detailSkin, headRadius, shineHair } from './face';
import { HEAD_Y, HIP_X, SHOULDER_X, SHOULDER_Y, TORSO_Y } from './layout';
import { buildLowerBody, LOWER_BONES, lowerBodyRadius, lowerBodyWeights } from './lowerbody';
import type { KnightLook } from './model';
import { lerp, smooth } from '../core/maths';

/**
 * Clothes, armour, faces and hair for the rigged fighters. What a fighter wears
 * follows their armour tiers, so what you see is what your blade will meet:
 *   torso  0 wool tunic · 1 quilted gambeson · 2 mail hauberk · 3 plate
 *   legs   0 hose · 1 padded · 2 mail · 3 plate
 *   head   0 bare · 1 leather cap · 2 mail coif and nasal helm · 3 great helm
 * Every piece is shaped from the body's own measured surface, so it fits.
 */

// ---------------------------------------------------------------- textures (tile sizes in metres)

function texture(size: number, tile: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / tile, 1 / tile);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** `rough`: how rough each spot is, relative to the material's own roughness. */
interface Fabric { map: THREE.Texture; tile: number; normal: THREE.Texture; rough?: THREE.Texture }

/** Roughness worked out from a colour map's brightness: `dark` and `pale` are the roughness at each end. */
function roughnessOf(map: THREE.Texture, dark: number, pale: number) {
  const src = map.image as HTMLCanvasElement;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    lo = Math.min(lo, d[i + 1]);
    hi = Math.max(hi, d[i + 1]);
  }
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 * (dark + ((pale - dark) * (d[i + 1] - lo)) / Math.max(1, hi - lo));
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.copy(map.repeat);
  t.anisotropy = 4;
  return t;
}
interface Fabrics { wool: Fabric; quilt: Fabric; mail: Fabric; leather: Fabric; steel: Fabric }
let fabrics: Fabrics | null = null;
export function getFabrics(): Fabrics {
  if (fabrics) return fabrics;
  /** `steep`: height of the relief in pixels. `rough`: how much uneven noise lies over the pattern, made of lumps 1/`cells` across. */
  const mk = (size: number, tile: number, steep: number, rough: number, cells: number, draw: (g: CanvasRenderingContext2D, s: number) => void): Fabric => {
    const map = texture(size, tile, draw), h = heightsOf(map), n = fractal(size, cells, 5);
    for (let i = 0; i < h.length; i++) h[i] += (n[i] - 0.5) * rough;
    return { map, tile, normal: normalMap(h, steep, map) };
  };
  const blotches = (g: CanvasRenderingContext2D, s: number, n: number, alpha: number) => {
    for (let i = 0; i < n; i++) {
      const x = Math.random() * s, y = Math.random() * s, r = s * (0.06 + Math.random() * 0.14);
      // Drawn wrapped, so the tile has no visible edge.
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grad.addColorStop(0, `rgba(50,36,22,${alpha})`);
        grad.addColorStop(1, 'rgba(50,36,22,0)');
        g.fillStyle = grad;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  };
  fabrics = {
    wool: mk(256, 0.3, 3.2, 0.5, 8, (g, s) => {
      g.fillStyle = '#e6e2da';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < s; i += 4) {
        g.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.09})`;
        g.fillRect(0, i, s, 2);
        g.fillStyle = `rgba(0,0,0,${0.04 + Math.random() * 0.08})`;
        g.fillRect(i, 0, 2, s);
      }
      blotches(g, s, 12, 0.16);
    }),
    // Diamond quilting: puffy cells between stitched lines.
    quilt: mk(128, 0.085, 9, 0.12, 4, (g, s) => {
      const img = g.createImageData(s, s);
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        const u = (x + y) / s, v = (x - y) / s;
        const d = Math.min(Math.abs(u - Math.round(u)), Math.abs(v - Math.round(v))) * 2;
        const l = Math.round(255 * (0.5 + 0.48 * Math.pow(d, 0.45)));
        img.data.set([l, l, l, 255], (y * s + x) * 4);
      }
      g.putImageData(img, 0, 0);
    }),
    mail: mk(128, 0.07, 2.4, 0.1, 4, (g, s) => {
      g.fillStyle = '#2f3237';
      g.fillRect(0, 0, s, s);
      const n = 8, w = s / n;
      for (let row = -1; row <= n * 2; row++) for (let col = -1; col <= n; col++) {
        const x = (col + (row % 2 ? 0.5 : 0)) * w, y = row * (w / 2);
        g.lineWidth = w * 0.2;
        g.strokeStyle = '#8d949d';
        g.beginPath();
        g.arc(x, y, w * 0.42, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = '#f2f5f9';
        g.lineWidth = w * 0.1;
        g.beginPath();
        g.arc(x, y, w * 0.42, Math.PI * 1.1, Math.PI * 1.75);
        g.stroke();
      }
    }),
    leather: mk(128, 0.16, 3, 0.6, 8, (g, s) => {
      g.fillStyle = '#d8d2ca';
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 700; i++) {
        g.fillStyle = `rgba(0,0,0,${Math.random() * 0.13})`;
        g.beginPath();
        g.arc(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 0, Math.PI * 2);
        g.fill();
      }
      blotches(g, s, 8, 0.2);
    }),
    steel: mk(256, 0.4, 0.8, 2.2, 5, (g, s) => {
      g.fillStyle = '#e4e6e9';
      g.fillRect(0, 0, s, s);
      blotches(g, s, 14, 0.12);
      for (let i = 0; i < 130; i++) {
        const x = Math.random() * s, y = Math.random() * s, a = Math.random() * Math.PI, l = 4 + Math.random() * 20;
        g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(40,40,46,0.25)';
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        g.stroke();
      }
    }),
  };
  // Grime and rust are dull, bare metal is bright; creased leather is dry, its worn face is greasy.
  fabrics.steel.rough = roughnessOf(fabrics.steel.map, 1, 0.42);
  fabrics.leather.rough = roughnessOf(fabrics.leather.map, 1, 0.6);
  return fabrics;
}

/** How bent each limb is, 0 to 1: right arm, left arm, right leg, left leg. */
interface Flex { value: THREE.Vector4 }
/**
 * Texture the skinned body, which has no usable UVs, by projecting along its three axes.
 * With `flex`, muscles and creases also rise and fall with the pose (see addFlexMap).
 */
export function projectFabric(m: THREE.MeshStandardMaterial, fabric: Fabric, metresPerUnit: number, flex?: Flex) {
  m.customProgramCacheKey = () => (flex ? 'fabric-flex' : 'fabric');
  m.onBeforeCompile = (s) => {
    s.uniforms.tpMap = { value: fabric.map };
    s.uniforms.tpScale = { value: metresPerUnit / fabric.tile };
    s.uniforms.tpNormal = { value: fabric.normal };
    s.uniforms.tpTile = { value: fabric.tile };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float tpScale; varying vec3 vTp; varying vec3 vTpN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTp = position * tpScale; vTpN = normal;');
    if (flex) {
      s.uniforms.flex = flex;
      s.uniforms.flexUnit = { value: 1 / metresPerUnit };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 flex; uniform float flexUnit; attribute vec4 flexMap; attribute vec3 flexNormal;')
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          vec4 flexOn = step(vec4(1e-6), abs(flexMap)) * flex;
          objectNormal = normalize(objectNormal + flexNormal * max(max(flexOn.x, flexOn.y), max(flexOn.z, flexOn.w)));`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * dot(flexMap, flex) * flexUnit;');
    }
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tpMap, tpNormal; uniform float tpTile; varying vec3 vTp; varying vec3 vTpN;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 tpW = pow(abs(normalize(vTpN)), vec3(4.0));
        tpW /= tpW.x + tpW.y + tpW.z;
        diffuseColor.rgb *= texture2D(tpMap, vTp.zy).rgb * tpW.x + texture2D(tpMap, vTp.xz).rgb * tpW.y + texture2D(tpMap, vTp.xy).rgb * tpW.z;`)
      // Raised threads and rings are rubbed smoother than the gaps between them.
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * mix(1.2, 0.72, dot(diffuseColor.rgb / max(diffuse, vec3(0.02)), vec3(0.333))), 0.0, 1.0);')
      // The weave's normal map, laid on from the same three sides and turned into a slope across the screen.
      .replace('#include <normal_fragment_maps>', `{
          vec3 a = texture2D(tpNormal, vTp.zy).xyz * 2.0 - 1.0, b = texture2D(tpNormal, vTp.xz).xyz * 2.0 - 1.0, c = texture2D(tpNormal, vTp.xy).xyz * 2.0 - 1.0;
          a.xy *= -tpW.x / max(a.z, 0.2); b.xy *= -tpW.y / max(b.z, 0.2); c.xy *= -tpW.z / max(c.z, 0.2);
          vec3 slope = vec3(b.x + c.x, a.y + c.y, a.x + b.y) * tpTile;
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 r1 = cross(py, normal), r2 = cross(normal, px);
          float det = dot(px, r1);
          vec3 lean = sign(det) * (dot(slope, dFdx(vTp)) * r1 + dot(slope, dFdy(vTp)) * r2);
          normal = normalize(abs(det) * normal - lean + normal * 1e-12);
        }`);
  };
  return m;
}

/** The face, hair and beard that go with a fighter's looks. The same looks always give the same man. */
export function faceFor(look: { skin: number; hair?: number; hairStyle?: number; beard?: number; armor: { head: number } }) {
  return buildFace({
    skin: skinTone(look.skin), hair: new THREE.Color(look.hair ?? 0x2e2118), hairStyle: look.hairStyle ?? 0, beard: look.beard ?? 0, bare: look.armor.head === 0,
    seed: (Math.imul(look.skin ^ Math.imul(look.hair ?? 0, 31), 2654435761) >>> 8) + (look.hairStyle ?? 0) * 5 + (look.beard ?? 0) * 3 + look.armor.head,
  });
}

/** Skin colours are picked for flat light; the arena sun washes them out, so render them deeper. */
export const skinTone = (hex: number) => new THREE.Color(hex).multiply(new THREE.Color(0.72, 0.62, 0.56));
export const clothMaterial = (color: THREE.ColorRepresentation) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0 });
export const mailMaterial = () => new THREE.MeshStandardMaterial({ color: 0xaab0b8, roughness: 0.5, metalness: 0.55, envMapIntensity: 0.9 });

// ---------------------------------------------------------------- measuring the body

type Region = 'trunk';
/** Rest-pose triangles (9 numbers each, metres, fighter frame) by body region. */
export type BodyTris = Record<Region, number[]>;

/** Farthest hit of a ray through a triangle soup, or -1. */
function cast(t: number[], ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
  let best = -1;
  for (let i = 0; i < t.length; i += 9) {
    const e1x = t[i + 3] - t[i], e1y = t[i + 4] - t[i + 1], e1z = t[i + 5] - t[i + 2];
    const e2x = t[i + 6] - t[i], e2y = t[i + 7] - t[i + 1], e2z = t[i + 8] - t[i + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-10) continue;
    const sx = ox - t[i], sy = oy - t[i + 1], sz = oz - t[i + 2];
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const d = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (d > best) best = d;
  }
  return best;
}

const COLS = 48;
/** Radius of a body region by row (height, or elevation for the head) and angle round it (0 = front, + toward the right). */
class Profile {
  private readonly rows: Float32Array[] = [];
  private readonly lo: number;
  private readonly hi: number;
  constructor(lo: number, hi: number, n: number, sample: (row: number, a: number) => number) {
    this.lo = lo;
    this.hi = hi;
    for (let i = 0; i <= n; i++) {
      const row = new Float32Array(COLS);
      for (let j = 0; j < COLS; j++) row[j] = sample(lo + ((hi - lo) * i) / n, (j / COLS) * Math.PI * 2);
      this.rows.push(row);
    }
    // Rays that left through a hole (neck, armpit) take the average of the nearest hits in their row.
    for (const row of this.rows) {
      const src = row.slice();
      for (let j = 0; j < COLS; j++) {
        if (src[j] > 0) continue;
        let a = 0, b = 0;
        for (let k = 1; k < COLS && !(a && b); k++) {
          if (!a && src[(j + k) % COLS] > 0) a = src[(j + k) % COLS];
          if (!b && src[(j - k + COLS) % COLS] > 0) b = src[(j - k + COLS) % COLS];
        }
        row[j] = (a + b) / 2;
      }
    }
    for (let i = 0; i <= n; i++) {
      if (this.rows[i][0] > 0) continue;
      const near = this.rows.filter((r) => r[0] > 0).sort((p, q) => Math.abs(this.rows.indexOf(p) - i) - Math.abs(this.rows.indexOf(q) - i))[0];
      if (near) this.rows[i].set(near);
    }
  }
  at(y: number, a: number) {
    const n = this.rows.length - 1;
    const fy = Math.min(n, Math.max(0, ((y - this.lo) / (this.hi - this.lo)) * n));
    const fa = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * COLS;
    const i = Math.min(n - 1, Math.floor(fy)), j = Math.floor(fa) % COLS, k = (j + 1) % COLS;
    const ty = fy - i, ta = fa - Math.floor(fa);
    const r0 = this.rows[i], r1 = this.rows[i + 1];
    return (r0[j] * (1 - ta) + r0[k] * ta) * (1 - ty) + (r1[j] * (1 - ta) + r1[k] * ta) * ty;
  }
}

interface Body {
  trunk: Profile;
  head: Profile;
  headC: THREE.Vector3;
  /** Chin and crown heights. */
  chin: number;
  crown: number;
  legs: { x: number; z: number; p: Profile }[];
}
let measured: Body | null = null;
/** All fighters share one mesh and rest pose, so it is measured once. */
function measure(get: () => BodyTris): Body {
  if (measured) return measured;
  const tris = get();
  const leg = (side: 1 | -1) => ({ x: side * HIP_X, z: 0, p: new Profile(0.1, 0.8, 30, (y, a) => lowerBodyRadius(side * HIP_X, y, a, side)) });
  measured = {
    // The chest comes from the body mesh, everything from the waist down from the sculpted lower body.
    trunk: new Profile(0.6, 1.46, 36, (y, a) => Math.max(
      y < 1.05 ? lowerBodyRadius(0, y, a) : -1,
      y > 0.97 ? cast(tris.trunk, 0, y + 1e-4, 0, Math.sin(a), 0, -Math.cos(a)) : -1)),
    head: new Profile(-Math.PI / 2, Math.PI / 2, 40, headRadius),
    headC: new THREE.Vector3(0, HEAD_Y, 0),
    chin: HEAD_Y + CHIN,
    crown: HEAD_Y + CROWN,
    legs: [leg(-1), leg(1)],
  };
  return measured;
}

// ---------------------------------------------------------------- geometry

type P3 = [number, number, number];
const { PI } = Math;
const DEG = PI / 180;

/** Surface from a grid of points: t runs upward, u runs from the wearer's left round to the right. UVs are in metres. */
function surface(rows: number, cols: number, f: (t: number, u: number) => P3, closed = false) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const g: P3[][] = [];
  for (let i = 0; i <= rows; i++) {
    g.push([]);
    for (let j = 0; j <= cols; j++) g[i].push(f(i / rows, j / cols));
  }
  const dist = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const mid = g[rows >> 1];
  let w = 0, h = 0;
  for (let j = 0; j < cols; j++) w += dist(mid[j], mid[j + 1]);
  for (let i = 0; i < rows; i++) h += dist(g[i][cols >> 1], g[i + 1][cols >> 1]);
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
    pos.push(...g[i][j]);
    uv.push((j / cols) * w, (i / rows) * h);
    if (i === rows || j === cols) continue;
    const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  if (closed) {
    // Share normals across the seam so it doesn't show.
    const n = geo.attributes.normal;
    const v = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = 0; i <= rows; i++) {
      const a = i * (cols + 1), b = a + cols;
      v.fromBufferAttribute(n, a).add(q.fromBufferAttribute(n, b)).normalize();
      n.setXYZ(a, v.x, v.y, v.z);
      n.setXYZ(b, v.x, v.y, v.z);
    }
  }
  return geo;
}

function tube(points: P3[], radius: number, closed: boolean) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed);
  return new THREE.TubeGeometry(curve, points.length * 2, radius, 6, closed);
}

interface Tailor {
  look: KnightLook;
  tris: () => BodyTris;
  /** Attach geometry given in the rest-pose fighter frame to a bone. */
  glue: (bone: string, geo: THREE.BufferGeometry, mat: THREE.Material, at?: THREE.Vector3, rot?: THREE.Euler) => void;
  /** Register a material for disposal with the fighter. */
  own: (m: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial;
  joint: (bone: string) => THREE.Vector3 | null;
  /** Hang something flexible on several bones; `weights` gives each point's share of each (at most four above zero). */
  drape: (geo: THREE.BufferGeometry, mat: THREE.Material, weights: (p: THREE.Vector3) => number[], bones: string[]) => void;
  /** Materials for the legs above and below the boot line. */
  hose: THREE.Material;
  boots: THREE.Material;
}

export function dressFighter(t: Tailor) {
  const { look, glue } = t;
  const A = look.armor;
  const B = measure(t.tris);
  const F = getFabrics();
  const DS = THREE.DoubleSide;
  const own = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}, castShadow = true) =>
    t.own(new THREE.MeshStandardMaterial({ color, side: DS, roughness: 0.9, ...o, userData: { castShadow } }));
  const textured = (color: THREE.ColorRepresentation, f: Fabric, o: THREE.MeshStandardMaterialParameters = {}) =>
    own(color, { map: f.map, normalMap: f.normal, ...o });

  /** The same with a clear coat; the texture thins the coat where the surface is scratched or worn. */
  const glossy = (color: THREE.ColorRepresentation, coat: number, haze: number, o: THREE.MeshStandardMaterialParameters = {}, f?: Fabric) =>
    t.own(coated({ color, side: DS, ...(f && { map: f.map, normalMap: f.normal, clearcoatMap: f.map, roughnessMap: f.rough }), ...o }, coat, haze));

  const accent = new THREE.Color(look.trim ?? 0x8e1b1b);
  const clothCol = new THREE.Color(look.cloth);
  const wool = textured(clothCol, F.wool);
  const accentCloth = textured(accent, F.wool);
  const leather = glossy(0x5a3a24, 0.35, 0.42, { roughness: 0.92 }, F.leather);
  const steel = glossy(0x848a92, 0.8, 0.14, { roughness: 0.8, metalness: 0.88 }, F.steel);
  const brass = glossy(0xa8803a, 0.5, 0.2, { roughness: 0.4, metalness: 0.85 });
  const dark = own(0x0b0a0a, { roughness: 1 });
  const mail = textured(0xaab0b8, F.mail, { roughness: 0.5, metalness: 0.55 });

  // ---- point helpers
  const trunkPt = (y: number, a: number, off: number, r = B.trunk.at(y, a)): P3 => [Math.sin(a) * (r + off), y, -Math.cos(a) * (r + off)];
  const headPt = (el: number, a: number, off: number): P3 => {
    const r = B.head.at(el, a) + off, c = Math.cos(el);
    return [B.headC.x + Math.sin(a) * c * r, B.headC.y + Math.sin(el) * r, B.headC.z - Math.cos(a) * c * r];
  };
  const legPt = (i: number, y: number, a: number, off: number): P3 => {
    const l = B.legs[i], r = l.p.at(y, a) + off;
    return [l.x + Math.sin(a) * r, y, l.z - Math.cos(a) * r];
  };
  const circle = (n: number, f: (a: number) => P3) => Array.from({ length: n }, (_, i) => f((i / n) * PI * 2));
  const full = (u: number) => -PI + u * PI * 2;

  // ---- skirts, belts, torso shells
  /** Widest the body gets at or below the waist down to y, so cloth hangs from the hips instead of clinging. */
  const hang = (y: number, a: number) => {
    let r = 0;
    for (let yy = Math.max(0.8, Math.min(y, 1)); yy <= 1.02; yy += 0.03) r = Math.max(r, B.trunk.at(yy, a));
    return r;
  };
  const skirtPt = (y: number, a: number, off: number, folds: number): P3 => {
    const drop = (1.02 - y) / 0.36;
    return trunkPt(y, a, off + drop * (0.022 + 0.012 * Math.max(0, Math.cos(a))) + Math.sin(a * 11) * folds * drop, hang(y, a));
  };
  /** The lower the cloth, the more it is carried by the thigh under it. */
  const onThighs = (p: THREE.Vector3) => {
    const w = 0.94 * (1 - smooth(0.74, 0.99, p.y)), right = smooth(-0.08, 0.08, p.x);
    return [1 - w, w * (1 - right), w * right];
  };
  const skirt = (y0: number, mat: THREE.Material, off = 0.014, folds = 0.008) =>
    t.drape(surface(12, 72, (s, u) => skirtPt(lerp(y0, 1.02, s), full(u), off, folds), true), mat, onThighs, ['Hips', 'UpperLegL', 'UpperLegR']);
  const hem = (y: number, mat: THREE.Material, off = 0.016, folds = 0.008, rad = 0.007) =>
    t.drape(tube(circle(72, (a) => skirtPt(y, a, off, folds)), rad, true), mat, onThighs, ['Hips', 'UpperLegL', 'UpperLegR']);
  const belt = (off: number) => {
    glue('Hips', surface(2, 48, (s, u) => trunkPt(lerp(0.985, 1.028, s), full(u), off, hang(1, full(u))), true), leather);
    const z = -(hang(1, 0) + off);
    glue('Hips', new THREE.TorusGeometry(0.024, 0.005, 6, 4, PI * 2).rotateZ(PI / 4), brass, new THREE.Vector3(0, 1.007, z - 0.004));
  };
  /** A front or back panel that narrows between the shoulders to leave the arms free. */
  const panel = (centre: number, y0: number, y1: number, wide: number, narrow: number, off: (y: number, a: number) => number) =>
    surface(14, 28, (s, u) => {
      const y = lerp(y0, y1, s);
      const half = lerp(wide, narrow, smooth(1.2, 1.37, y));
      const a = (u * 2 - 1) * half;
      return trunkPt(y, centre + a, off(y, a));
    });

  // ================================================================ torso
  const surcoat = A.torso === 3 && A.head === 3;
  const cuffMat = A.torso >= 2 ? mail : A.torso === 1 ? textured(clothCol.clone().multiplyScalar(0.8), F.quilt) : wool;
  if (A.torso === 0) {
    skirt(0.62, wool);
    hem(0.62, wool);
    belt(0.03);
  } else if (A.torso === 1) {
    const quilt = textured(clothCol, F.quilt);
    skirt(0.6, quilt, 0.022, 0.004);
    hem(0.6, leather, 0.024, 0.004, 0.009);
    glue('Neck', surface(3, 32, (s, u) => {
      const a = full(u), r = lerp(0.1, 0.084, s);
      return [Math.sin(a) * r, lerp(1.405, 1.485, s), -Math.cos(a) * r + 0.004];
    }, true), quilt);
    // Laced front.
    for (let i = 0; i < 6; i++) {
      const y = 1.08 + i * 0.054;
      glue('Torso', new THREE.CapsuleGeometry(0.006, 0.05, 2, 6).rotateZ(PI / 2), leather, new THREE.Vector3(...trunkPt(y, 0, 0.008)));
    }
    belt(0.036);
  } else {
    if (A.torso === 2) skirt(0.6, mail, 0.014, 0.003); // under plate the cloth hides it
    // Mail collar rising into the helmet.
    glue('Neck', surface(4, 36, (s, u) => {
      const a = full(u), r = lerp(0.135, 0.085, smooth(0, 0.7, s));
      return [Math.sin(a) * r, lerp(1.385, A.head >= 2 ? 1.57 : 1.525, s), -Math.cos(a) * r * 0.95 + 0.005];
    }, true), mail);
  }
  if (A.torso === 2) {
    for (const c of [0, PI]) glue('Torso', panel(c, 1.0, 1.4, 42 * DEG, 30 * DEG, () => 0.012), wool);
    skirt(0.67, wool, 0.032);
    belt(0.036);
  }
  if (A.torso === 3) {
    // Breast- and backplate: a medial ridge in front, flaring slightly at the waist.
    const plate = (y: number, a: number) => 0.02 + 0.016 * Math.exp(-((a / 0.22) ** 2)) * smooth(1.03, 1.22, y) * (1 - smooth(1.29, 1.4, y)) + 0.012 * (1 - smooth(1.02, 1.08, y));
    const back = (y: number) => 0.018 + 0.012 * (1 - smooth(1.02, 1.08, y));
    glue('Torso', panel(0, 1.03, 1.405, 98 * DEG, 44 * DEG, plate), steel);
    glue('Torso', panel(PI, 1.03, 1.405, 92 * DEG, 46 * DEG, back), steel);
    if (surcoat) {
      for (const c of [0, PI]) glue('Torso', panel(c, 1.0, 1.41, 66 * DEG, 40 * DEG, (y, a) => (c ? back(y) : plate(y, a)) + 0.009), wool);
      skirt(0.54, wool, 0.03, 0.012);
      hem(0.54, accentCloth, 0.032, 0.012, 0.009);
      // Cross on the breast and back.
      for (const c of [0, PI]) {
        const strip = (y0: number, y1: number, half: number) => surface(8, 8, (s, u) => {
          const y = lerp(y0, y1, s), a = ((u * 2 - 1) * half) / B.trunk.at(y, c);
          return trunkPt(y, c + a, (c ? back(y) : plate(y, a)) + 0.013);
        });
        glue('Torso', strip(1.09, 1.36, 0.02), accentCloth);
        glue('Torso', strip(1.25, 1.29, 0.085), accentCloth);
      }
      belt(0.046);
    } else {
      // Faulds: overlapping hoops over a coloured cloth skirt.
      skirt(0.63, wool, 0.02, 0.01);
      hem(0.63, accentCloth, 0.022, 0.01, 0.008);
      for (let i = 0; i < 3; i++) {
        const top = 1.045 - i * 0.055;
        glue('Hips', surface(2, 56, (s, u) => {
          const a = full(u), y = lerp(top - 0.068, top, s);
          return skirtPt(y, a, 0.03 + i * 0.004 + (1 - s) * 0.007, 0);
        }, true), steel);
      }
      glue('Torso', tube(Array.from({ length: 15 }, (_, i) => {
        const a = (i / 14 - 0.5) * 2 * 44 * DEG;
        return trunkPt(1.4, a, plate(1.4, a));
      }), 0.008, false), brass);
      belt(0.05);
    }
    // Pauldrons: a domed cap and two lames stepping down the arm.
    for (const s of [1, -1]) {
      const bone = s > 0 ? 'ShoulderR' : 'ShoulderL';
      const tilt = new THREE.Euler(0, 0, -s * 0.5);
      const at = (dx: number, dy: number) => new THREE.Vector3(s * (SHOULDER_X + dx), TORSO_Y + SHOULDER_Y + dy, 0);
      glue(bone, new THREE.SphereGeometry(0.092, 28, 12, 0, PI * 2, 0, PI * 0.52).scale(1, 0.75, 1.08), steel, at(0.012, 0.008), tilt);
      const outer = (s > 0 ? 1 : -1) * (PI / 2), span = PI * 1.3;
      for (const [rt, rb, dy] of [[0.093, 0.1, -0.022], [0.086, 0.093, -0.06]]) {
        glue(bone, new THREE.CylinderGeometry(rt, rb, 0.05, 28, 1, true, outer - span / 2, span).scale(1, 1, 1.08), steel, at(0.026, dy), tilt);
      }
      glue(bone, new THREE.TorusGeometry(0.094, 0.005, 6, 36).rotateX(PI / 2).scale(1, 1, 1.08), brass, at(0.012, 0.006), tilt);
    }
  }

  // ---- arms: sleeves end in a cuff; plate adds vambraces and elbow cops
  for (const side of ['L', 'R'] as const) {
    const elbow = t.joint(`LowerArm${side}`), wrist = t.joint(`Palm${side}`);
    if (!elbow || !wrist) continue;
    const dir = wrist.clone().sub(elbow);
    const len = dir.length();
    dir.normalize();
    const rot = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    const along = (d: number) => elbow.clone().addScaledVector(dir, d);
    const bone = `LowerArm${side}`;
    const armR = forearmRadius;
    const sleeve = (q0: number, q1: number, o0: number, o1: number) =>
      new THREE.CylinderGeometry(armR(q1) + o1, armR(q0) + o0, len * (q1 - q0), 20, 3, true);
    if (A.torso === 3) {
      const shoulder = t.joint(`UpperArm${side}`)!, s = side === 'L' ? -1 : 1;
      const up = shoulder.clone().sub(elbow), upLen = up.length();
      up.normalize();
      /** A point `h` up the arm from the elbow and `r` out from its middle; angle 0 is the back of the arm, positive toward its outside. */
      const spot = (axis: THREE.Vector3, h: number, r: number, a: number, on = 0): P3 => {
        const back = new THREE.Vector3(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
        const outward = new THREE.Vector3(s, 0, 0).addScaledVector(axis, -axis.x * s).addScaledVector(back, -back.x * s).normalize();
        return elbow.clone().addScaledVector(axis, h).addScaledVector(back, Math.cos(a) * r - on).addScaledVector(outward, Math.sin(a) * r).toArray() as P3;
      };
      const flip = s > 0 ? 1 : -1; // keep every plate's outside facing out on both arms
      const plate = (to: string, axis: THREE.Vector3, h0: number, h1: number, half: number, r: (h: number, a: number) => number, rows = 6, cols = 32) => {
        glue(to, surface(rows, cols, (k, u) => {
          const h = lerp(h0, h1, k), a = (u * 2 - 1) * half * flip;
          return spot(axis, h, r(h, a), a);
        }, half > 3.1), steel);
      };
      const down = dir.clone().negate();
      const roll = (h: number, end: number) => 0.0035 * Math.exp(-(((h - end) / 0.006) ** 2)); // edges are turned out to stop a blade
      // Forearm and upper-arm plates, each clear of the muscle that swells underneath.
      plate(bone, down, -len * 1.0, -len * 0.2, PI, (h) => armR(-h / len) + lerp(0.0165, 0.0075, smooth(0.2, 0.7, -h / len)) + 0.009 * smooth(0.8, 1, -h / len) + roll(h, -len * 0.2), 14);
      plate(`UpperArm${side}`, up, upLen * 0.22, upLen * 0.52, PI, (h, a) => armRadius(1 - h / upLen) + 0.0165 + 0.005 * Math.max(0, -Math.cos(a)) + roll(h, upLen * 0.22) + roll(h, upLen * 0.52), 10);
      // Narrow plates above and below, sliding under the elbow guard as the arm folds.
      plate(`UpperArm${side}`, up, 0.03, 0.079, 2.15, (h) => 0.0545 + (h - 0.03) * 0.04 + roll(h, 0.079), 6);
      plate(bone, down, -0.074, -0.03, 2.15, (h) => 0.0545 + (-h - 0.03) * 0.09 + roll(h, -0.074), 6);
      // The guard: a deep cup drawn out to a point behind, a ridge across it, cut away in the crook.
      const guard = `Elbow${side}`, axis = up.clone().add(down).normalize(), HALF = 2.2;
      const tall = (a: number) => lerp(0.052, 0.027, smooth(0.5, HALF, Math.abs(a))) * Math.sqrt(Math.max(1e-4, 1 - smooth(0.7, 1.75, a) ** 2));
      const cup = (h: number, a: number) => {
        const v = h / tall(a);
        return 0.0575 + 0.0085 * (1 - v * v) + 0.013 * Math.exp(-((h / 0.021) ** 2) - (a / 0.5) ** 2) + 0.0022 * Math.exp(-Math.abs(h) / 0.0035) + 0.0025 * smooth(0.86, 1, Math.abs(v));
      };
      glue(guard, surface(24, 44, (k, u) => {
        const a = lerp(-HALF, 1.74, flip > 0 ? u : 1 - u), h = lerp(-1, 1, k) * tall(a);
        return spot(axis, h, cup(h, a), a);
      }), steel);
      for (const e of [-1, 1]) glue(guard, tube(Array.from({ length: 25 }, (_, i) => {
        const a = lerp(-HALF, 1.74, i / 24), h = e * tall(a);
        return spot(axis, h, cup(h, a), a);
      }), 0.0021, false), steel);
      // Its wing: a fan over the outside of the crook, dished, ribbed and notched like a shell.
      const fan = (k: number, q: number): P3 => {
        const R = 0.072 * (1 - 0.16 * Math.exp(-((q / 0.2) ** 2))) * (1 + 0.025 * Math.cos(q * 14)), rad = lerp(0.012, R, k);
        const out = 0.0615 + 0.016 * k * k + 0.0016 * Math.cos(q * 14) * k - 0.004 * Math.sin(k * PI);
        const p = new THREE.Vector3(...spot(axis, Math.sin(q) * rad, out, PI / 2));
        return p.add(new THREE.Vector3(0, 0, -1).multiplyScalar(Math.cos(q) * rad - 0.006)).toArray() as P3;
      };
      glue(guard, surface(8, 40, (k, u) => fan(k, (u * 2 - 1) * 1.5 * flip)), steel);
      glue(guard, tube(Array.from({ length: 41 }, (_, i) => fan(1, lerp(-1.5, 1.5, i / 40))), 0.002, false), steel);
      const [bx, by, bz] = spot(axis, 0, cup(0, 1.25), 1.25);
      glue(guard, new THREE.SphereGeometry(0.0075, 12, 8).scale(0.6, 1, 1), brass, new THREE.Vector3(bx, by, bz));
    } else {
      glue(bone, sleeve(0.74, 0.98, 0.0035, 0.004), cuffMat, along(len * 0.86), rot);
      glue(bone, new THREE.TorusGeometry(armR(0.98) + 0.004, 0.007, 6, 20).rotateX(PI / 2), A.torso === 0 ? wool : leather, along(len * 0.98), rot);
    }
  }

  // ================================================================ legs
  const lower = buildLowerBody();
  t.drape(lower.hose, t.hose, lowerBodyWeights, LOWER_BONES);
  t.drape(lower.boots, t.boots, lowerBodyWeights, LOWER_BONES);
  if (A.legs === 3) {
    B.legs.forEach((_, i) => {
      const s = i === 0 ? 'L' : 'R';
      const wrap = (y0: number, y1: number, half: number, off: number) =>
        surface(6, 28, (k, u) => legPt(i, lerp(y0, y1, k), (u * 2 - 1) * half, off + 0.006 * Math.exp(-((((u - 0.5) * 2 * half) / 0.2) ** 2))), half === PI);
      glue(`UpperLeg${s}`, wrap(0.53, 0.74, 125 * DEG, 0.011), steel);
      glue(`LowerLeg${s}`, wrap(0.12, 0.42, PI, 0.01), steel);
      const knee = legPt(i, 0.475, 0, -0.035);
      glue(`LowerLeg${s}`, new THREE.SphereGeometry(0.062, 20, 12).scale(1.02, 1.05, 0.85), steel, new THREE.Vector3(...knee));
    });
  } else {
    // Turned-down boot tops.
    B.legs.forEach((_, i) => {
      glue(`LowerLeg${i === 0 ? 'L' : 'R'}`, surface(2, 28, (k, u) => legPt(i, lerp(0.355, 0.41, k), full(u), 0.006 + k * 0.006), true), leather);
    });
  }

  // ---- feet: a shaped shoe with heel, instep and toe, on a thin sole
  const shoe = A.legs === 3 ? steel : textured(0x4a2f1e, F.leather, { roughness: 0.75 });
  const sole = own(0x1d1410, { roughness: 0.95 });
  // Distance ahead of the ankle, half width, height.
  const LAST: P3[] = [[-0.066, 0.014, 0.05], [-0.058, 0.029, 0.082], [-0.03, 0.036, 0.112], [0.0, 0.037, 0.12], [0.035, 0.037, 0.104], [0.075, 0.04, 0.078], [0.115, 0.045, 0.06], [0.15, 0.045, 0.049], [0.178, 0.037, 0.039], [0.194, 0.026, 0.03], [0.203, 0.012, 0.02], [0.205, 0.001, 0.012]];
  B.legs.forEach((l, i) => {
    const s = i === 0 ? -1 : 1, bone = `Foot${i === 0 ? 'L' : 'R'}`;
    // The big-toe side is straighter than the outside.
    const mid = (q: number) => l.x - s * 0.012 * smooth(0.04, 0.17, q);
    const form = (grow: number, y0: number, top: (h: number) => number) => surface(LAST.length - 1, 24, (k, u) => {
      const [q, w, h] = LAST[Math.round(k * (LAST.length - 1))];
      const a = full(u), sx = Math.sin(a), cy = Math.cos(a);
      const height = top(h) - y0;
      return [mid(q) + Math.sign(sx) * Math.abs(sx) ** 0.8 * (w + grow), y0 + height * (0.5 + 0.5 * Math.sign(cy) * Math.abs(cy) ** 0.7), l.z - q * (1 + grow)];
    }, true);
    glue(bone, form(0, 0.006, (h) => h), shoe);
    glue(bone, form(0.004, 0, () => 0.014), sole);
    // Ankle of the boot, joining shoe and shaft.
    glue(`LowerLeg${i === 0 ? 'L' : 'R'}`, surface(5, 24, (k, u) => {
      const a = full(u), r = lerp(0.041, 0.0445, k) + (A.legs === 3 ? 0.003 : 0);
      return [l.x + Math.sin(a) * r, lerp(0.075, 0.17, k), l.z - Math.cos(a) * r * 1.08 + 0.002];
    }, true), shoe);
    if (A.legs === 3) for (let n = 0; n < 4; n++) {
      // Sabaton lames across the instep.
      const q0 = 0.03 + n * 0.034;
      glue(bone, surface(2, 16, (k, u) => {
        const q = q0 + (1 - k) * 0.036, j = LAST.findIndex((p) => p[0] >= q), A0 = LAST[j - 1], A1 = LAST[j], f = (q - A0[0]) / (A1[0] - A0[0]);
        const a = lerp(-1.45, 1.45, u), w = lerp(A0[1], A1[1], f), h = lerp(A0[2], A1[2], f);
        return [mid(q) + Math.sin(a) * (w + 0.004), 0.006 + (h - 0.002) * (0.5 + 0.5 * Math.cos(a) ** 0.7) + 0.003 + (1 - k) * 0.002, l.z - q];
      }), steel);
    }
  });

  dressHead();
  if (look.scabbard) {
    const top = new THREE.Vector3(-(hang(0.97, -PI / 2) + 0.05), 0.975, 0.03);
    const dir = new THREE.Vector3(-0.2, -1, 0.75).normalize();
    const rot = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    const at = (d: number) => top.clone().addScaledVector(dir, d);
    glue('Hips', new THREE.CylinderGeometry(0.02, 0.025, 0.6, 12).scale(1, 1, 0.5), leather, at(0.3), rot);
    glue('Hips', new THREE.CylinderGeometry(0.028, 0.03, 0.045, 12).scale(1, 1, 0.55), brass, at(0.02), rot);
    glue('Hips', new THREE.CylinderGeometry(0.012, 0.023, 0.06, 12).scale(1, 1, 0.55), brass, at(0.6), rot);
  }

  // ================================================================ head
  function dressHead() {
    const headShell = (el0: (a: number) => number, el1: (a: number) => number, a0: number, a1: number, off: (el: number, a: number) => number, rows = 10, cols = 44) =>
      surface(rows, cols, (s, u) => {
        const a = lerp(a0, a1, u), el = lerp(el0(a), el1(a), s);
        return headPt(el, a, off(el, a));
      }, a1 - a0 > 6.28);
    const top = () => PI / 2;
    /** Blend front / side / back values round the head. */
    const round = (front: number, side: number, rear: number) => (a: number) => {
      const d = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      return (d < PI / 2 ? lerp(front, side, smooth(0.35, 1.35, d)) : lerp(side, rear, smooth(PI / 2, 2.4, d))) * DEG;
    };
    if (A.head === 3) return greatHelm();

    // ---- face, hair and beard
    const tone = skinTone(look.skin), hairCol = new THREE.Color(look.hair ?? 0x2e2118);
    const face = faceFor(look);
    const at = new THREE.Vector3(0, HEAD_Y, 0);
    glue('Head', face.skin, scatter(detailSkin(own(0xffffff, { vertexColors: true, map: face.poreMap, bumpMap: face.poreMap, bumpScale: 0.5, roughness: 0.68, envMapIntensity: 0.7 }, false), face.maps), true), at);
    glue('Head', face.eyes, glossy(0xffffff, 1, 0.04, { map: face.eyeMap, roughness: 0.35 }), at);
    if (face.hair) glue('Head', face.hair, shineHair(own(0xffffff, { vertexColors: true, map: face.hairMap, alphaTest: 0.32, alphaToCoverage: true, roughness: 0.85, envMapIntensity: 0.3 }, false)), at);
    // Face and hair are far too finely modelled to draw again for a shadow or a reflection; this stands in for them there.
    const simple = headShell(() => -80 * DEG, top, -PI, PI, () => 0.004, 12, 20), sp = simple.attributes.position, sc: number[] = [];
    for (let i = 0; i < sp.count; i++) {
      const front = -sp.getZ(i) - (sp.getY(i) - HEAD_Y) * 0.9;
      sc.push(...(front > 0 ? tone : hairCol).toArray());
    }
    simple.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
    const standIn = own(0xffffff, { vertexColors: true });
    standIn.userData.standIn = true;
    glue('Head', simple, standIn);

    if (A.head === 0) {
      const vol = 0.013;
      if (look.warriorBand) {
        // A strip of old linen, knotted behind, its ends hanging in the hair.
        const band = round(34, 21, 9), linen = own(0x4a2320, { roughness: 0.95 });
        for (const [o, h, out] of [[0, 0.062, 0.004], [0.035, 0.034, 0.0055], [-0.03, 0.03, 0.005]]) {
          glue('Head', headShell((a) => band(a) - h + o + 0.012 * Math.sin(a * 5 + o * 90), (a) => band(a) + h + o + 0.01 * Math.sin(a * 4 + 2), -PI, PI, () => vol + out, 2, 72), linen);
        }
        const [kx, ky, kz] = headPt(8 * DEG, PI, vol + 0.012);
        glue('Head', new THREE.SphereGeometry(0.013, 10, 8).scale(1.25, 0.8, 0.7), linen, new THREE.Vector3(kx, ky, kz));
        for (const s of [-1, 1]) {
          const tail = new THREE.PlaneGeometry(0.02, 0.15, 2, 10), tp = tail.attributes.position;
          for (let i = 0; i < tp.count; i++) {
            const t = 0.5 - tp.getY(i) / 0.15;
            tp.setX(i, tp.getX(i) * (0.55 + 0.6 * t) + s * (0.004 + 0.014 * t) + 0.004 * Math.sin(t * 6 + s));
            tp.setZ(i, 0.012 * Math.sin(t * 2.6) + 0.003 * Math.sin(t * 8 + s * 2) + Math.abs(tp.getX(i)) * 0.15);
            tp.setY(i, -0.15 * t * (s > 0 ? 1 : 0.8));
          }
          tail.computeVertexNormals();
          glue('Head', tail, linen, new THREE.Vector3(kx, ky, kz + 0.003));
        }
      }
      return;
    }

    if (A.head === 1) {
      // ---- leather cap with ear flaps, a brow band and seams
      const brim = round(34, -34, -34);
      glue('Head', headShell(brim, top, -PI, PI, () => 0.014, 14, 64), leather);
      const bandEl = round(36, 26, 20);
      glue('Head', headShell((a) => bandEl(a) - 0.05, (a) => bandEl(a) + 0.07, -PI, PI, () => 0.019, 2, 56), own(0x35231a, { roughness: 0.8 }));
      for (const a of [0, PI / 2]) {
        glue('Head', tube(Array.from({ length: 13 }, (_, i) => {
          const el = lerp(38, 142, i / 12) * DEG;
          return el <= PI / 2 ? headPt(el, a, 0.015) : headPt(PI - el, a + PI, 0.015);
        }), 0.004, false), own(0x35231a, { roughness: 0.8 }));
      }
      return;
    }

    // ---- mail coif round the face, under a steel nasal helm
    const open = 52 * DEG;
    glue('Head', headShell(() => 24 * DEG, top, -PI, PI, () => 0.01, 8, 48), mail);
    glue('Head', headShell(() => -82 * DEG, () => 26 * DEG, open, PI * 2 - open, () => 0.012, 10, 48), mail);
    glue('Head', headShell(() => -82 * DEG, () => -52 * DEG, -open, open, () => 0.012, 3, 20), mail);
    const rim = round(27, 16, 4);
    const crown = (el: number) => 0.022 + 0.035 * Math.sin(Math.max(0, el)) ** 6;
    glue('Head', headShell(rim, top, -PI, PI, crown, 14, 56), steel);
    glue('Head', headShell((a) => rim(a) - 0.03, (a) => rim(a) + 0.09, -PI, PI, () => 0.028, 2, 56), steel);
    glue('Head', surface(6, 4, (s, u) => {
      const el = lerp(-14, 30, s) * DEG;
      return headPt(el, (u * 2 - 1) * lerp(0.13, 0.09, s), 0.03);
    }), steel);

    function greatHelm() {
      // Flat-topped great helm, sized to the head it covers.
      const w = B.head.at(0, PI / 2) + 0.022, d = (B.head.at(0, 0) + B.head.at(0, PI)) / 2 + 0.02;
      const yB = B.chin - 0.035, yT = B.crown + 0.025, h = yT - yB;
      const prof: [number, number][] = [[0.9, 0], [0.97, 0.12], [1.03, 0.34], [1.05, 0.55], [1.03, 0.66], [0.97, 0.82], [0.9, 0.93], [0.82, 0.975], [0.4, 0.995], [0.001, 1]];
      const r = (q: number) => {
        for (let i = 1; i < prof.length; i++) {
          const [r0, t0] = prof[i - 1], [r1, t1] = prof[i];
          if (q <= t1) return lerp(r0, r1, (q - t0) / (t1 - t0));
        }
        return 0;
      };
      const pt = (q: number, a: number, off: number): P3 => [Math.sin(a) * (w * r(q) + off), yB + h * q, B.headC.z - Math.cos(a) * (d * r(q) + off)];
      const levels = prof.map((p) => p[1]);
      glue('Head', surface(levels.length - 1, 56, (s, u) => pt(levels[Math.round(s * (levels.length - 1))], full(u), 0), true), steel);
      const eye = 0.58;
      const bandAt = (q0: number, q1: number, a0: number, a1: number, off: number, mat: THREE.Material, cols = 48) =>
        glue('Head', surface(3, cols, (s, u) => pt(lerp(q0, q1, s), lerp(a0, a1, u), off), a1 - a0 > 6.28), mat);
      // Brow plate rim, dark sights, and a brass cross that frames them.
      bandAt(0.9, 0.945, -PI, PI, 0.004, steel);
      bandAt(0.0, 0.035, -PI, PI, 0.004, brass);
      bandAt(eye - 0.05, eye + 0.05, -1.15, 1.15, 0.004, brass, 28);
      for (const s of [-1, 1]) bandAt(eye - 0.02, eye + 0.02, s > 0 ? 0.14 : -1.02, s > 0 ? 1.02 : -0.14, 0.006, dark, 14);
      bandAt(0.04, 0.9, -0.085, 0.085, 0.007, brass, 4);
      // Breaths.
      for (const s of [-1, 1]) for (let row = 0; row < 4; row++) for (let col = 0; col < 3; col++) {
        const a = s * (0.27 + col * 0.17 + (row % 2) * 0.07);
        glue('Head', new THREE.CircleGeometry(0.0055, 8).rotateY(PI), dark, new THREE.Vector3(...pt(0.16 + row * 0.075, a, 0.002)), new THREE.Euler(0, -a, 0));
      }
      // Rivets round the brow plate.
      for (let i = 0; i < 16; i++) glue('Head', new THREE.SphereGeometry(0.0055, 6, 5), steel, new THREE.Vector3(...pt(0.87, (i / 16) * PI * 2, 0.001)));
    }
  }
}
