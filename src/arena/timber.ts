import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SIMPLE_LAYER } from '../render/puddles';
import { heightsOf, normalMap } from '../render/relief';
import { snowy } from './maps';
import { rand } from '../core/maths';

type P3 = readonly [number, number, number];

/** A repeating canvas texture. */
export function canvasTexture(w: number, h: number, srgb: boolean, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Old, rain-greyed wood: half a metre across, two metres along the grain. */
function weathered(): THREE.MeshStandardMaterial {
  const W = 256, H = 512;
  const streaks = Array.from({ length: 420 }, () => ({ x: Math.random() * W, w: rand(0.5, 3), y: Math.random() * H, l: rand(60, 420), dark: Math.random() < 0.6, a: Math.random(), bend: rand(-5, 5) }));
  const cracks = Array.from({ length: 22 }, () => ({ x: Math.random() * W, y: Math.random() * H, l: rand(40, 190), bend: rand(-4, 4) }));
  const knots = Array.from({ length: 5 }, () => ({ x: Math.random() * W, y: Math.random() * H, r: rand(4, 9) }));
  const paint = (base: string, dark: string, pale: string, crack: string, k: number) => (g: CanvasRenderingContext2D) => {
    g.fillStyle = base;
    g.fillRect(0, 0, W, H);
    const line = (x: number, y: number, l: number, bend: number) => {
      for (const oy of [0, -H]) {
        g.beginPath();
        g.moveTo(x, y + oy);
        g.quadraticCurveTo(x + bend, y + oy + l / 2, x, y + oy + l);
        g.stroke();
      }
    };
    for (const s of streaks) {
      g.strokeStyle = s.dark ? dark : pale;
      g.globalAlpha = s.a * k;
      g.lineWidth = s.w;
      line(s.x, s.y, s.l, s.bend);
    }
    g.strokeStyle = crack;
    g.lineWidth = 1;
    g.globalAlpha = 0.5;
    for (const n of knots) {
      for (let r = n.r; r > 1; r -= 2) {
        g.beginPath();
        g.ellipse(n.x, n.y, r * 0.7, r * 1.5, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.globalAlpha = 0.8;
    g.lineWidth = 1.4;
    for (const c of cracks) line(c.x, c.y, c.l, c.bend);
    g.globalAlpha = 1;
  };
  const map = canvasTexture(W, H, true, paint('#75695b', '#372d23', '#a39888', '#16110d', 0.34));
  return snowy(new THREE.MeshStandardMaterial({
    map,
    normalMap: normalMap(heightsOf(canvasTexture(W, H, false, paint('#909090', '#404040', '#d0d0d0', '#000000', 0.5))), 3.2, map),
    roughness: 0.94,
    vertexColors: true,
  }));
}

let wood: THREE.MeshStandardMaterial | null = null;

/** Collects beams, boards and logs, no two alike, and turns them into a single mesh. */
export class Timber {
  private readonly parts: THREE.BufferGeometry[] = [];
  /** Where pieces go: change it to build the same thing somewhere else. */
  readonly base = new THREE.Matrix4();

  /**
   * A piece of wood from `a` to `b`. Leave out `d` for a round log `w` across. A board standing up is `w`
   * wide (left to right) and `d` deep; one lying down is `w` tall and `d` wide.
   */
  beam(a: P3, b: P3, w: number, d?: number, o: { shade?: number; taper?: number } = {}) {
    const from = new THREE.Vector3(...a), dir = new THREE.Vector3(...b).sub(from), len = dir.length();
    const mid = from.clone().addScaledVector(dir, 0.5);
    dir.normalize();
    const round = d === undefined;
    const geo = round ? new THREE.CylinderGeometry((w / 2) * (o.taper ?? rand(0.9, 1)), w / 2, len, 9, 2) : new THREE.BoxGeometry(w, len, d, 1, 2, 1);
    const pos = geo.attributes.position, uv = geo.attributes.uv, tone = new Float32Array(pos.count * 3);
    const u0 = Math.random(), v0 = Math.random(), bowX = rand(-1, 1) * Math.min(0.02, len * 0.006), bowZ = rand(-1, 1) * Math.min(0.02, len * 0.006);
    const skew = rand(-0.07, 0.07), shade = (o.shade ?? 1) * rand(0.62, 1.08), warm = rand(-0.05, 0.07);
    const across = Math.abs(dir.y) > 0.75 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    across.addScaledVector(dir, -across.dot(dir)).normalize();
    const m = new THREE.Matrix4().makeBasis(across, dir, across.clone().cross(dir)).setPosition(mid).premultiply(this.base);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      uv.setXY(i, round ? uv.getX(i) * Math.max(1, Math.round(w * 6)) + u0 : (x + z) * 2 + u0, y / 2 + v0);
      const middle = 1 - Math.abs(y / (len / 2));
      const end = !round && Math.abs(y) > len * 0.49 ? x * skew : 0; // sawn by hand: ends are not square
      pos.setXYZ(i, x + middle * bowX, y + end, z + middle * bowZ);
    }
    geo.applyMatrix4(m);
    for (let i = 0; i < pos.count; i++) {
      const damp = shade * THREE.MathUtils.lerp(0.5, 1, THREE.MathUtils.smoothstep(pos.getY(i), 0, 0.55)); // rot and splashed mud near the ground
      tone.set([damp * (1 + warm), damp, damp * (1 - warm)], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(tone, 3));
    this.parts.push(geo);
  }

  build() {
    wood ??= weathered();
    const mesh = new THREE.Mesh(mergeGeometries(this.parts), wood);
    for (const p of this.parts) p.dispose();
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(SIMPLE_LAYER);
    return mesh;
  }
}

export interface Fire { at: THREE.Vector3; size: number }

/** Fire: sheets of flame that always turn to face you, shaped by rising noise. */
export class Flames {
  readonly mesh: THREE.Mesh;
  private readonly time = { value: 0 };

  constructor(scene: THREE.Object3D, fires: Fire[]) {
    const at: number[] = [], corner: number[] = [], seed: number[] = [], index: number[] = [];
    fires.forEach(({ at: p, size }, i) => {
      for (const [x, y] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        at.push(p.x, p.y, p.z);
        corner.push(x * size * 0.55, y * size * 1.9);
        seed.push(i * 7.3 + 1);
      }
      index.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 2));
    g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 1));
    g.setIndex(index);
    const mesh = this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { time: this.time },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */`
        attribute vec2 corner; attribute float seed;
        varying vec2 vUv; varying float vSeed;
        void main() {
          vec3 side = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
          vUv = vec2(sign(corner.x), corner.y > 0.0 ? 1.0 : 0.0);
          vSeed = seed;
          gl_Position = projectionMatrix * viewMatrix * vec4(position + side * corner.x + vec3(0.0, corner.y - 0.06, 0.0), 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform float time; varying vec2 vUv; varying float vSeed;
        float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
        }
        void main() {
          float y = vUv.y, t = time * 1.5 + vSeed;
          float x = vUv.x + (noise(vec2(y * 2.2 - t * 1.6, vSeed)) - 0.5) * 1.1 * y;
          float n = noise(vec2(x * 2.4 + vSeed, y * 3.0 - t * 2.6)) * 0.6 + noise(vec2(x * 5.5 - vSeed, y * 6.0 - t * 4.4)) * 0.4;
          float body = (1.0 - abs(x) / (0.34 + 0.34 * smoothstep(0.0, 0.22, y) - 0.52 * y + 0.02)) * smoothstep(0.0, 0.08, y);
          float f = body * 0.9 + (n - 0.62) * (0.7 + 1.5 * y) + 0.22 * (1.0 - y);
          float a = smoothstep(0.08, 0.42, f) * smoothstep(1.0, 0.8, y) * smoothstep(1.0, 0.7, abs(vUv.x) / (0.5 + 0.5 * smoothstep(0.0, 0.25, y)));
          if (a < 0.01) discard;
          float hot = clamp(f * 1.25 - y * 0.35, 0.0, 1.0);
          vec3 c = mix(vec3(0.9, 0.12, 0.01), vec3(2.6, 0.85, 0.12), smoothstep(0.12, 0.5, hot));
          c = mix(c, vec3(3.4, 2.0, 0.65), smoothstep(0.5, 0.95, hot));
          gl_FragColor = vec4(c * a, a * 0.35);
        }`,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    mesh.layers.enable(SIMPLE_LAYER);
    scene.add(mesh);
  }

  update(dt: number) { this.time.value += dt; }
}
