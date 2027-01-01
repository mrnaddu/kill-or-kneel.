import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BEAST_SHAPES, type BeastKind } from './beastshapes';
import type { BoneName, BoneSpec, Hide } from './beastskin';
import { SIMPLE_LAYER } from './puddles';
import type { P3 } from './solid';

let grain: THREE.Data3DTexture | null = null;
/** Random specks in space; smeared along the hair in the shader they become strands. */
function specks() {
  if (grain) return grain;
  const S = 64;
  grain = new THREE.Data3DTexture(Uint8Array.from({ length: S ** 3 }, () => Math.random() * 256), S, S, S);
  grain.format = THREE.RedFormat;
  grain.minFilter = grain.magFilter = THREE.LinearFilter;
  grain.wrapS = grain.wrapT = grain.wrapR = THREE.RepeatWrapping;
  grain.unpackAlignment = 1;
  grain.needsUpdate = true;
  return grain;
}

const COATS: Record<BeastKind, string> = {
  tiger: /* glsl */`
    vec3 coat = mix(vec3(0.43, 0.165, 0.042), vec3(0.3, 0.095, 0.022), smoothstep(0.55, 0.92, vRest.y + (soft(vRest * 7.0) - 0.5) * 0.3));
    coat = mix(coat, vec3(0.56, 0.49, 0.39), smoothstep(0.1, 0.9, vTone.x + (strand - 0.5) * 0.25));
    float bend = (soft(vRest * 4.2) - 0.5) * 0.2 + (soft(vRest * 11.0 + 0.3) - 0.5) * 0.06 + abs(vRest.x) * 0.22;
    float at = (vMark.x + bend) * 10.5, id = floor(at), s = abs(fract(at) - 0.5) * 2.0;
    float r1 = fract(sin(id * 12.99) * 43758.5), r2 = fract(sin(id * 78.23 + step(0.0, vRest.x)) * 24634.6);
    float uneven = soft(vec3(vRest.x * 13.0, vRest.y * 12.0, id * 3.7)) - 0.5;
    float ends = r1 > 0.55 ? smoothstep(0.5, 0.66, vRest.y + uneven * 0.3 - r2 * 0.08) : 1.0 - 0.5 * smoothstep(0.8, 0.9, vRest.y) * r2;
    float wide = (0.24 + 0.2 * r2 + uneven * 0.8) * mix(1.0, ends, step(0.45, vRest.y));
    float edge = s + (strand - 0.5) * 0.14;
    float stripe = smoothstep(wide + 0.08, wide - 0.08, edge);
    stripe *= 1.0 - smoothstep(0.2, 0.06, edge) * smoothstep(0.42, 0.55, wide) * 0.9; // the widest split round a paler middle
    coat = mix(coat, vec3(0.014, 0.011, 0.01), stripe * smoothstep(0.1, 0.45, vMark.y) * 0.96);`,
  wolf: /* glsl */`
    float saddle = smoothstep(0.52, 0.8, vRest.y + (soft(vRest * 6.0) - 0.5) * 0.3);
    vec3 coat = mix(vec3(0.27, 0.215, 0.15), vec3(0.105, 0.098, 0.09), saddle);
    coat = mix(coat, vec3(0.46, 0.42, 0.35), smoothstep(0.2, 0.9, vTone.x));
    coat *= mix(1.0, 0.42 + 1.2 * strand, 0.55 + 0.3 * saddle); // hairs banded dark and light
    coat *= 0.8 + 0.4 * soft(vRest * 17.0);`,
  bear: /* glsl */`
    vec3 coat = mix(vec3(0.062, 0.03, 0.015), vec3(0.115, 0.06, 0.028), smoothstep(0.6, 1.1, vRest.y + (soft(vRest * 5.0) - 0.5) * 0.5));
    coat = mix(coat, vec3(0.2, 0.125, 0.07), smoothstep(0.4, 1.0, vTone.x) * smoothstep(0.95, 1.1, -vRest.z));
    coat *= 0.75 + 0.5 * soft(vRest * 13.0);
    coat += vec3(0.05, 0.029, 0.014) * smoothstep(0.55, 0.95, strand) * vShell;`,
};

/** Coat and bare skin. With `shells`, the mesh is drawn as several layers, each showing only the hairs that reach it. */
function furMaterial(kind: BeastKind, shells: boolean) {
  const { fur, joints } = BEAST_SHAPES[kind], fine = kind === 'tiger';
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, envMapIntensity: 0.75 });
  m.customProgramCacheKey = () => `coat-${kind}-${shells}`;
  m.onBeforeCompile = (s) => {
    s.uniforms.tSpecks = { value: specks() };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 flow; attribute vec4 tone; attribute vec2 mark; ${shells ? 'attribute float shell;' : 'const float shell = 0.0;'}
        varying vec3 vRest, vFlow, vLie; varying vec4 vTone; varying vec2 vMark; varying float vShell;`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position + (normal * (1.0 - 0.35 * shell) + flow * 0.75 * shell) * shell * tone.w * ${fur.toFixed(4)};
        vRest = position; vFlow = flow; vTone = tone; vMark = mark; vShell = shell;`)
      .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
        #ifdef USE_SKINNING
          vLie = normalize(normalMatrix * (skinMatrix * vec4(flow, 0.0)).xyz);
        #else
          vLie = normalize(normalMatrix * flow);
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler3D tSpecks;
        varying vec3 vRest, vFlow, vLie; varying vec4 vTone; varying vec2 vMark; varying float vShell;
        float soft(vec3 p) { return texture(tSpecks, p * 0.011).r * 0.62 + texture(tSpecks, p * 0.023 + 0.4).r * 0.38; }`)
      .replace('#include <color_fragment>', `
        vec3 lie = normalize(vFlow);
        float strand = 0.0;
        for (int i = 0; i < 5; i++) strand += texture(tSpecks, (vRest + lie * (float(i) - 2.0) * ${fine ? '0.0035' : '0.0055'}) * ${fine ? '6.5' : '4.6'}).r;
        strand = clamp((strand * 0.2 - 0.5) * 2.9 + 0.5, 0.0, 1.0);
        strand = mix(strand, 0.5, 0.85 * smoothstep(0.0025, 0.009, length(fwidth(vRest)))); // too far off to make out single hairs
        if (vShell > 0.0 && (strand < 0.18 + vShell * 0.72 || vTone.y > 0.4)) discard;
        ${COATS[kind]}
        coat *= (0.5 + 0.75 * strand) * (0.72 + 0.5 * vShell);
        vec3 hide = vRest.z < ${(-joints.nose[2] + 0.02).toFixed(3)} ? ${fine ? 'vec3(0.3, 0.115, 0.085)' : 'vec3(0.014, 0.012, 0.012)'} : vec3(0.016, 0.01, 0.01);
        hide = mix(hide, vec3(0.3, 0.045, 0.045), vTone.z);
        float bare = smoothstep(0.35, 0.7, vTone.y);
        diffuseColor.rgb = mix(coat, hide, bare);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, mix(0.45, 0.24, vTone.z), bare);')
      .replace('#include <normal_fragment_maps>', `
        vec3 over = normalize(cross(normal, vLie));
        normal = normalize(normal + (over * (strand - 0.5) * 0.7 + vLie * 0.25) * (1.0 - bare));`);
  };
  return m;
}

/** A glossy eye with an iris, ringed dark, looking the way the head does. */
function eyeMaterial(iris: number) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!, col = new THREE.Color(iris), css = (k: number) => `#${col.clone().multiplyScalar(k).getHexString()}`;
  const disc = (r: number, fill: string | CanvasGradient) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(64, 64, r, 0, 7);
    g.fill();
  };
  g.fillStyle = '#0a0706';
  g.fillRect(0, 0, 128, 128);
  const r = g.createRadialGradient(64, 64, 8, 64, 64, 46);
  r.addColorStop(0, css(1.5));
  r.addColorStop(0.55, css(1));
  r.addColorStop(0.88, css(0.45));
  r.addColorStop(1, '#0a0706');
  disc(46, r);
  g.globalAlpha = 0.35;
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * 7, e = 18 + Math.random() * 26;
    g.strokeStyle = Math.random() < 0.5 ? css(1.9) : css(0.4);
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 15, 64 + Math.sin(a) * 15);
    g.lineTo(64 + Math.cos(a) * e, 64 + Math.sin(a) * e);
    g.stroke();
  }
  g.globalAlpha = 1;
  disc(15, '#020202');
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.06, envMapIntensity: 1.4 });
}

const TOOTH = new THREE.MeshStandardMaterial({ color: 0xcfc3a2, roughness: 0.32 });
const CLAW = new THREE.MeshStandardMaterial({ color: 0x2b241d, roughness: 0.4 });
const WHISKER = new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.6 });

/** A curved, tapering point from `at`, leaving along `dir` and curling toward `curl`. */
function spike(at: P3, dir: P3, curl: P3, long: number, thick: number, rows = 5, sides = 7) {
  const p = new THREE.Vector3(at[0], at[1], -at[2]), d = new THREE.Vector3(dir[0], dir[1], -dir[2]).normalize(), c = new THREE.Vector3(curl[0], curl[1], -curl[2]);
  const pos: number[] = [], idx: number[] = [], x = new THREE.Vector3(), y = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const r = thick * (1 - (i / rows) ** 1.5) + 0.0002;
    x.set(1, 0.13, 0.27).cross(d).normalize();
    y.crossVectors(d, x);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, u = Math.cos(a) * r, v = Math.sin(a) * r, j = i * sides + k, j2 = i * sides + ((k + 1) % sides);
      pos.push(p.x + x.x * u + y.x * v, p.y + x.y * u + y.y * v, p.z + x.z * u + y.z * v);
      if (i < rows) idx.push(j, j2, j + sides, j2, j2 + sides, j + sides);
    }
    p.addScaledVector(d, long / rows);
    d.addScaledVector(c, 1 / rows).normalize();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface Bit { bone: BoneName; geo: THREE.BufferGeometry; mat: THREE.Material }

function teethAndClaws(kind: BeastKind, bones: BoneSpec[]): Bit[] {
  const shape = BEAST_SHAPES[kind], J = shape.joints, E = shape.eye, bits: Bit[] = [];
  const lip = shape.jaw[0].at[1], chin = shape.jaw[1].at[1], tip = J.nose[2], k = shape.fang / 0.045;
  const put = (bone: BoneName, mat: THREE.Material, geo: THREE.BufferGeometry[]) => {
    const at = bones.find((b) => b.name === bone)!.at;
    bits.push({ bone, geo: mergeGeometries(geo).translate(-at[0], -at[1], at[2]), mat });
  };
  put('Head', eyeMaterial(E.iris), [-1, 1].map((s) => {
    const g = new THREE.SphereGeometry(E.r, 20, 14), p = g.attributes.position, uv = g.attributes.uv;
    // The iris is painted on the front of the ball.
    for (let i = 0; i < p.count; i++) {
      const front = p.getZ(i) > 0;
      uv.setXY(i, front ? 0.5 + (p.getX(i) / E.r) * 0.56 : 0, front ? 0.5 + (p.getY(i) / E.r) * 0.56 : 0);
    }
    return g.rotateY(Math.PI - s * 0.42).translate(E.at[0] * s, E.at[1], -E.at[2]);
  }));
  const upper: THREE.BufferGeometry[] = [], lower: THREE.BufferGeometry[] = [], hairs: THREE.BufferGeometry[] = [];
  const still: P3 = [0, 0, 0];
  for (const s of [-1, 1]) {
    upper.push(spike([0.023 * s * k, lip + 0.028 * k, tip - 0.055 * k], [0.05 * s, -1, 0.12], [0, 0, -0.35], shape.fang, 0.0072 * k));
    lower.push(spike([0.019 * s * k, chin + 0.008, tip - 0.04 * k], [0.08 * s, 1, 0.1], [0, 0, -0.3], shape.fang * 0.72, 0.0062 * k));
    for (let i = 0; i < 3; i++) {
      upper.push(spike([(0.0035 + i * 0.006) * s * k, lip + 0.02 * k, tip - (0.042 + i * 0.002) * k], [0, -1, 0.05], still, 0.013 * k, 0.0032 * k, 2, 5));
      lower.push(spike([(0.003 + i * 0.005) * s * k, chin + 0.012, tip - (0.034 + i * 0.002) * k], [0, 1, 0.05], still, 0.012 * k, 0.003 * k, 2, 5));
      upper.push(spike([(0.032 + i * 0.004) * s * k, lip + 0.018 * k, tip - (0.1 + i * 0.022) * k], [0, -1, 0], still, 0.02 * k, 0.0075 * k, 3, 6));
      lower.push(spike([(0.027 + i * 0.004) * s * k, chin + 0.008, tip - (0.09 + i * 0.022) * k], [0, 1, 0], still, 0.018 * k, 0.007 * k, 3, 6));
    }
    if (kind !== 'bear') for (let i = 0; i < 9; i++) {
      const row = i % 3, col = Math.floor(i / 3);
      hairs.push(spike([(0.05 + col * 0.004) * s * k, J.nose[1] - (0.02 + row * 0.009) * k, tip - (0.035 + col * 0.013) * k], [s, 0.1 - row * 0.16, -0.25 - col * 0.12], [0, -0.35, -0.5], (0.12 + col * 0.02) * k, 0.0007, 6, 3));
    }
  }
  put('Head', TOOTH, upper);
  put('Jaw', TOOTH, lower);
  if (hairs.length) put('Head', WHISKER, hairs);
  const [claw, gap, front, rear] = kind === 'bear' ? [0.05, 0.036, 0.125, 0.15] : kind === 'tiger' ? [0.022, 0.029, 0.1, 0.096] : [0.014, 0.0165, 0.062, 0.058];
  for (const [s, side] of [['L', -1], ['R', 1]] as const) for (const [bone, p, reach, k2] of [['Paw', J.palm, front, 1], ['Toes', J.toe, rear, 0.88]] as const) {
    put(`${bone}${s}`, CLAW, [-1.5, -0.5, 0.5, 1.5].map((t) => spike([(p[0] + t * gap * k2) * side, 0.03, p[2] + reach - Math.abs(t) * 0.012], [0, 0.1, 1], [0, -1.1, 0], claw, claw * 0.17 + 0.0015, 5, 6)));
  }
  return bits;
}

interface Mould { bones: BoneSpec[]; skin: THREE.BufferGeometry; coat: THREE.InstancedBufferGeometry; bits: Bit[]; under: THREE.Material; over: THREE.Material }
const SHELLS = 7;

function cast(kind: BeastKind, hide: Hide): Mould {
  const skin = new THREE.BufferGeometry(), coat = new THREE.InstancedBufferGeometry();
  for (const g of [skin, coat]) g.setIndex(new THREE.BufferAttribute(hide.index, 1));
  for (const [name, { array, size }] of Object.entries(hide.attributes)) {
    const a = new THREE.BufferAttribute(array, size);
    skin.setAttribute(name, a);
    coat.setAttribute(name, a);
  }
  coat.setAttribute('shell', new THREE.InstancedBufferAttribute(Float32Array.from({ length: SHELLS }, (_, i) => (i + 1) / SHELLS), 1));
  coat.instanceCount = SHELLS;
  return { bones: hide.bones, skin, coat, bits: teethAndClaws(kind, hide.bones), under: furMaterial(kind, false), over: furMaterial(kind, true) };
}

const moulds = new Map<BeastKind, Promise<Mould>>(), finished = new Map<BeastKind, Mould>();
let worker: Worker | null = null;
/** Have an animal sculpted in the background, once; `buildBeast` can make any number of them afterwards. */
export function readyBeast(kind: BeastKind): Promise<Mould> {
  let m = moulds.get(kind);
  if (m) return m;
  const w = (worker ??= new Worker(new URL('./beast.worker.ts', import.meta.url), { type: 'module' }));
  m = new Promise<Mould>((done, fail) => {
    const heard = ({ data }: MessageEvent<{ kind: BeastKind; hide: Hide }>) => {
      if (data.kind !== kind) return;
      w.removeEventListener('message', heard);
      const made = cast(kind, data.hide);
      finished.set(kind, made);
      done(made);
    };
    w.addEventListener('message', heard);
    w.addEventListener('error', () => fail(new Error(`Could not sculpt the ${kind}`)), { once: true });
    w.postMessage(kind);
  });
  moulds.set(kind, m);
  return m;
}
export const beastReady = (kind: BeastKind) => finished.has(kind);

export interface BeastFigure {
  root: THREE.Group;
  bones: Record<string, THREE.Bone>;
  /** Where each bone starts in the rest pose, in the fighter frame. */
  rest: Record<string, THREE.Vector3>;
  coat: THREE.SkinnedMesh;
  dispose(): void;
}

/** A new animal, once `readyBeast` has it. Its bones are placed by writing their world matrices. */
export function buildBeast(kind: BeastKind): BeastFigure {
  const m = finished.get(kind)!, root = new THREE.Group(), bones: Record<string, THREE.Bone> = {}, rest: Record<string, THREE.Vector3> = {};
  const list = m.bones.map(({ name, at }) => {
    const b = new THREE.Bone();
    b.name = name;
    b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false;
    rest[name] = new THREE.Vector3(at[0], at[1], -at[2]);
    b.matrixWorld.makeTranslation(rest[name]);
    bones[name] = b;
    root.add(b);
    return b;
  });
  const skeleton = new THREE.Skeleton(list, list.map((b) => b.matrixWorld.clone().invert()));
  const layer = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const s = new THREE.SkinnedMesh(geo, mat);
    s.bind(skeleton, new THREE.Matrix4());
    s.frustumCulled = false;
    s.receiveShadow = true;
    root.add(s);
    return s;
  };
  const skin = layer(m.skin, m.under), coat = layer(m.coat, m.over);
  skin.castShadow = true;
  skin.layers.enable(SIMPLE_LAYER);
  for (const { bone, geo, mat } of m.bits) {
    const b = new THREE.Mesh(geo, mat);
    b.receiveShadow = true;
    bones[bone].add(b);
  }
  return { root, bones, rest, coat, dispose: () => skeleton.dispose() };
}
