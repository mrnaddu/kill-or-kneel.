import * as THREE from 'three';

/** Wounds a body can show at once, and smears a weapon can. */
export const BODY_STAINS = 20, WEAPON_STAINS = 7;

type StainKind = 'wound' | 'smear' | 'spray' | 'scratch';
interface Stain {
  /** What it is on: the drawn body part or weapon. */
  on: THREE.Object3D;
  /** Its place and directions in that object's frame: y against the flow, z out of the surface. */
  frame: THREE.Matrix4;
  age: number;
  /** Seconds until it has run as far as it will. */
  run: number;
}

const HEAD = /* glsl */ `
  varying vec3 vStainP;
  varying vec2 vStainArm;
  uniform vec2 stainArm[STAINS];
  uniform int stainCount;
  uniform mat4 stainAt[STAINS];
  uniform vec4 stainA[STAINS], stainB[STAINS]; // size, flow, seed, cut length; cut direction, dryness, kind
  uniform float stainSoak;
  uniform sampler2D stainNoise;
  float bloodHash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
  float bloodNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return texture2D(stainNoise, (i + f + 0.5) / 128.0).r;
  }
  /** Uneven at three scales, each turned and pushed about so no grid shows. */
  float bloodRagged(vec2 u, float seed) {
    u += (vec2(bloodNoise(u * 60.0 + seed), bloodNoise(u.yx * 60.0 - seed)) - 0.5) * 0.022;
    return bloodNoise(mat2(0.8, 0.6, -0.6, 0.8) * u * 48.0 + seed) * 0.5 + bloodNoise(mat2(0.39, 0.92, -0.92, 0.39) * u * 125.0 + seed) * 0.3 + bloodNoise(mat2(0.96, -0.28, 0.28, 0.96) * u * 390.0) * 0.2;
  }
  float mottle = 0.5; // clots and thin places in a pool
  float gouge = 0.0; // bare bright metal
  /** x: how thick the blood is, y: how dry, z: open cut, w: torn edge of the cut. */
  vec4 bloodHere() {
    vec4 found = vec4(0.0);
    for (int i = 0; i < STAINS; i++) {
      if (i >= stainCount) break;
      vec4 A = stainA[i], B = stainB[i];
      vec3 q = (stainAt[i] * vec4(vStainP, 1.0)).xyz;
      float size = A.x, seed = A.z, kind = B.w, thick = 0.0;
      if (kind > 0.5 && kind < 1.5) { // smeared along a blade
        float e = q.y / size;
        if (abs(e) > 2.2) continue;
        float across = q.x + q.z * 0.7, fall = exp(-e * e * 1.3);
        float film = bloodNoise(vec2(across * 170.0, q.y * 16.0) + seed) * 0.5 + bloodNoise(vec2(across * 55.0 + q.y * 20.0, q.y * 48.0) + seed) * 0.5;
        float need = mix(1.05, 0.3, fall);
        thick = smoothstep(need, need + 0.3, film);
        // Beads that have crept toward the point.
        vec2 g = vec2(across, q.y - A.y * 0.03) * vec2(130.0, 60.0) + seed, c = floor(g);
        float h = bloodHash(c);
        thick = max(thick, step(h, 0.3 * fall) * smoothstep(0.42, 0.25, length(fract(g) - 0.5)));
      } else {
        float reach = size * 1.9 + A.w * 0.8 + 0.02;
        if (abs(q.z) > 0.105 || abs(q.x) > reach || q.y > reach || q.y < -max(reach, size * 4.0)) continue;
        float depth = 1.0 - smoothstep(0.06, 0.105, abs(q.z));
        // An arm held in front of the chest is not marked by a wound in the chest, nor the other way about.
        vec2 apart = abs(vStainArm - stainArm[i]);
        depth *= 1.0 - smoothstep(0.35, 0.65, max(apart.x, apart.y));
        if (depth <= 0.0) continue;
        vec2 u = q.xy;
        if (kind > 2.5) {
          float s = dot(u, B.xy) / A.w, off = dot(u, vec2(-B.y, B.x)) + (bloodNoise(vec2(s * 5.0, seed)) - 0.5) * 0.004;
          float thin = 0.0017 * sqrt(max(0.0, 1.0 - s * s)) * (0.5 + bloodNoise(vec2(s * 40.0, seed)));
          gouge = max(gouge, depth * step(abs(s), 0.999) * smoothstep(thin, thin * 0.4, abs(off)));
          continue;
        }
        float n = bloodRagged(u, seed);
        // Fine spatter, thinning with distance.
        vec2 g = u * 95.0 + seed, c = floor(g);
        float h = bloodHash(c), far = length(u) / size;
        vec2 off = vec2(bloodHash(c + 7.1), bloodHash(c + 3.7)) * 0.5 - 0.25;
        float drops = step(h, 0.42 * exp(-far * (kind > 1.5 ? 1.1 : 1.35))) * smoothstep(0.24, 0.13, length((fract(g) - 0.5 - off) * vec2(1.0, 0.75)) / (0.45 + bloodHash(c + 1.3)));
        thick = drops * 0.9;
        if (kind < 0.5) {
          vec2 along = vec2(dot(u, B.xy), dot(u, vec2(-B.y, B.x)));
          float gash = A.w, bend = (bloodNoise(vec2(along.x * 60.0, seed)) - 0.5) * 0.008;
          float away = length(vec2(max(abs(along.x) - gash, 0.0), along.y + bend));
          // Soaks outward into cloth, stays close and beads on skin and steel.
          float spread = size * mix(0.42, 0.75 + 0.45 * A.y, stainSoak);
          thick = max(thick, smoothstep(1.0, 0.5, away / spread + (n - 0.5) * 1.15));
          // Runs downward from along the cut.
          float lane = 0.0115, cell = floor(u.x / lane + seed), h2 = bloodHash(vec2(cell, seed)), h3 = bloodHash(vec2(seed, cell + 9.0));
          float top = abs(B.x) > 0.2 ? clamp(u.x, -gash * abs(B.x), gash * abs(B.x)) * B.y / B.x : 0.0;
          float down = top - u.y, len = size * (0.6 + 3.4 * h2 * h2) * A.y * mix(1.0, 0.55, stainSoak);
          float x = (fract(u.x / lane + seed) - 0.5) * lane + (bloodNoise(vec2(u.y * 38.0, cell)) - 0.5) * 0.006;
          float wide = mix(0.0011, 0.0027, h3) * (1.0 + 0.7 * smoothstep(0.75, 1.0, down / max(len, 1e-4))) * mix(1.0, 1.5, stainSoak);
          float near = 1.0 - smoothstep(0.7, 1.0, abs(u.x) / (gash * abs(B.x) + size * 0.45));
          thick = max(thick, step(0.3, h2) * near * step(0.0, down) * smoothstep(len, len * 0.93, down) * smoothstep(wide, wide * 0.45, abs(x)));
          if (gash > 0.0) {
            // Gapes widest in the middle, with torn, uneven edges.
            float lips = (mix(0.0042, 0.0062, stainSoak) + gash * 0.022) * pow(max(0.0, 1.0 - along.x * along.x / (gash * gash)), 0.7) * (0.75 + 0.5 * bloodNoise(vec2(along.x * 260.0, seed)));
            float d = abs(along.y + bend);
            found.z = max(found.z, depth * smoothstep(lips, lips * 0.35, d) * step(1e-5, lips));
            found.w = max(found.w, depth * smoothstep(lips * 1.75, lips * 1.1, d) * step(1e-5, lips));
          }
        }
        thick *= depth;
      }
      if (thick > found.x) {
        found.y = B.z;
        mottle = bloodNoise(q.xy * 75.0 + seed) * 0.6 + bloodNoise(q.xy * 210.0 - seed) * 0.4;
      }
      found.x = max(found.x, thick);
    }
    return found;
  }
`;

const PAINT = /* glsl */ `
  vec4 blood = stainCount > 0 ? bloodHere() : vec4(0.0);
  if (blood.x + blood.z + blood.w > 0.0) {
    float film = smoothstep(0.0, 0.45, blood.x), deep = smoothstep(0.4, 0.95, blood.x);
    vec3 thin = diffuseColor.rgb * mix(vec3(0.55, 0.1, 0.08), vec3(0.4, 0.15, 0.11), blood.y);
    thin = mix(thin, vec3(0.14, 0.008, 0.006), 0.35 * metalnessFactor); // steel shows it as a red veil
    vec3 pooled = mix(vec3(0.068, 0.0018, 0.0015), vec3(0.036, 0.0062, 0.0045), blood.y) * mix(0.4, 1.35, mottle);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(thin, pooled, deep), film);
    metalnessFactor *= 1.0 - film;
    float wetness = mix(0.3, 0.72, max(blood.y, stainSoak * 0.75));
    roughnessFactor = mix(roughnessFactor, wetness, film);
    // The cut itself: a pale swollen lip on skin or frayed threads on cloth, raw flesh inside, and dark in the depth of it.
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.3, 0.075, 0.05), diffuseColor.rgb * 0.5 + vec3(0.07, 0.02, 0.014), stainSoak), blood.w * 0.75);
    vec3 inside = mix(vec3(0.24, 0.016, 0.011), vec3(0.016, 0.0007, 0.0007), smoothstep(0.45, 1.0, blood.z));
    diffuseColor.rgb = mix(diffuseColor.rgb, inside * mix(1.0, 0.5, blood.y), smoothstep(0.0, 0.25, blood.z));
    roughnessFactor = mix(roughnessFactor, 0.32, smoothstep(0.1, 0.4, blood.z) * (1.0 - blood.y));
    metalnessFactor *= 1.0 - max(blood.z, blood.w);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.8, 0.82), gouge * metalnessFactor);
  roughnessFactor = mix(roughnessFactor, 0.28, gouge);
`;

let noiseMap: THREE.DataTexture | null = null;
/** Random values to blend between; a lookup is far cheaper than working them out for every pixel. */
function noise() {
  if (noiseMap) return noiseMap;
  noiseMap = new THREE.DataTexture(Uint8Array.from({ length: 128 * 128 }, () => Math.random() * 256), 128, 128, THREE.RedFormat);
  noiseMap.wrapS = noiseMap.wrapT = THREE.RepeatWrapping;
  noiseMap.minFilter = noiseMap.magFilter = THREE.LinearFilter;
  noiseMap.needsUpdate = true;
  return noiseMap;
}

const sideOf = (o: THREE.Object3D | null): string => {
  for (; o; o = o.parent) {
    if (o.userData.arm) return o.userData.arm;
    if (o instanceof THREE.Bone) return /^(UpperArm|Elbow|LowerArm|Palm|MiddleHand|Fingers|Thumb)/.test(o.name) ? (/R$/.test(o.name) ? 'R' : 'L') : '';
  }
  return '';
};

/** Note on every vertex how much it belongs to the left and right arm. */
function markArms(m: THREE.Mesh) {
  const geo = m.geometry, n = geo.attributes.position.count;
  const skinned = m instanceof THREE.SkinnedMesh, side = skinned ? '' : sideOf(m);
  if (geo.attributes.armOf || (!skinned && !side)) return;
  const arm = new Float32Array(n * 2);
  if (skinned) {
    const sides = m.skeleton.bones.map(sideOf), { skinIndex, skinWeight } = geo.attributes;
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
      const s = sides[skinIndex.getComponent(i, k)];
      if (s) arm[i * 2 + +(s === 'R')] += skinWeight.getComponent(i, k);
    }
  } else for (let i = 0; i < n; i++) arm[i * 2 + +(side === 'R')] = 1;
  geo.setAttribute('armOf', new THREE.BufferAttribute(arm, 2));
}

/**
 * Blood that belongs to the surface it is on. Each stain is a small frame fixed to a body part or weapon; the
 * material works out, for every pixel, how much blood that frame puts there, so it follows skin, cloth and steel
 * exactly, soaks or runs as each would let it, and dries.
 */
export class Stains {
  private readonly list: Stain[] = [];
  private readonly max: number;
  private readonly owned: THREE.Material[] = [];
  private readonly count = { value: 0 };
  private readonly at: { value: THREE.Matrix4[] };
  private readonly a: { value: THREE.Vector4[] };
  private readonly b: { value: THREE.Vector4[] };
  private readonly arm: { value: THREE.Vector2[] };

  constructor(max: number) {
    this.max = max;
    this.at = { value: Array.from({ length: max }, () => new THREE.Matrix4()) };
    this.a = { value: Array.from({ length: max }, () => new THREE.Vector4()) };
    this.arm = { value: Array.from({ length: max }, () => new THREE.Vector2()) };
    this.b = { value: Array.from({ length: max }, () => new THREE.Vector4()) };
  }

  /** Give everything under `root` its own copy of its materials, able to carry these stains. */
  cover(...roots: THREE.Object3D[]) {
    const copies = new Map<THREE.Material, THREE.Material>();
    const swap = (m: THREE.Material) => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      let c = copies.get(m);
      if (!c) copies.set(m, (c = this.stainable(m)));
      return c;
    };
    for (const root of roots) root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      markArms(o);
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
    });
  }

  private stainable(from: THREE.MeshStandardMaterial) {
    const m = from.clone(), key = from.customProgramCacheKey(), before = from.onBeforeCompile;
    const cloth = key.startsWith('fabric') || key === 'hair';
    const soak = { value: from.metalness > 0.5 ? 0 : cloth ? 1 : from.roughness > 0.72 ? 0.6 : 0.25 };
    m.customProgramCacheKey = () => `${key}|stain${this.max}`;
    m.onBeforeCompile = (s, r) => {
      before.call(from, s, r);
      Object.assign(s.uniforms, { stainCount: this.count, stainAt: this.at, stainA: this.a, stainB: this.b, stainArm: this.arm, stainSoak: soak, stainNoise: { value: noise() } });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 armOf; varying vec3 vStainP; varying vec2 vStainArm;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvStainArm = armOf; vStainP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n#define STAINS ${this.max}\n${HEAD}`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${PAINT}`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
          #ifdef USE_CLEARCOAT
            material.clearcoat = mix(material.clearcoat, 0.55 * (1.0 - blood.y), smoothstep(0.2, 0.7, blood.x));
          #endif`);
    };
    this.owned.push(m);
    return m;
  }

  /**
   * `at` and `out` are the place and the way out of the surface, `up` the way blood runs from (or along the blade),
   * all in the frame of `on`. `cut` is the half length of an open cut and `angle` its slope.
   */
  add(kind: StainKind, on: THREE.Object3D, at: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3, size: number, cut = 0, angle = 0, arm: 'L' | 'R' | null = null) {
    let i = this.list.length;
    if (i === this.max) { // full: it takes the place of the slightest mark there, unless it is slighter still
      const sizes = this.a.value.map((v) => v.x);
      i = sizes.indexOf(Math.min(...sizes));
      if (size < sizes[i]) return;
    }
    const x = new THREE.Vector3().crossVectors(up, out).normalize(), y = new THREE.Vector3().crossVectors(out, x);
    this.list[i] = { on, frame: new THREE.Matrix4().makeBasis(x, y, out).setPosition(at), age: 0, run: 1.6 + Math.random() * 2.2 };
    this.a.value[i].set(size, 0, Math.random() * 40, cut);
    this.b.value[i].set(Math.cos(angle), Math.sin(angle), 0, kind === 'wound' ? 0 : kind === 'smear' ? 1 : kind === 'spray' ? 2 : 3);
    this.arm.value[i].set(+(arm === 'L'), +(arm === 'R'));
    this.count.value = this.list.length;
  }

  /** Follow the body as drawn, run, and dry. */
  update(dt: number) {
    this.list.forEach((s, i) => {
      s.age += dt;
      this.a.value[i].y = 1 - Math.exp(-s.age / s.run);
      this.b.value[i].z = 1 - Math.exp(-s.age / 45);
      s.on.updateMatrix();
      this.at.value[i].multiplyMatrices(s.on.matrix, s.frame).invert();
    });
  }

  dispose() {
    for (const m of this.owned) m.dispose();
  }
}
