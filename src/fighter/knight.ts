import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { dropBones, oneCloth, refineNear, sculpt, subdivide } from './anatomy';
import { prepareFaces } from './face';
import { buildLowerBody } from './lowerbody';

/**
 * The figure every fighter starts from (Quaternius "Knight Character", CC0): loaded once,
 * smoothed and given a believable body, then cloned.
 */

/** Model units -> metres. */
export const KNIGHT_SCALE = 0.0033;

const S = KNIGHT_SCALE;

let source: THREE.Group | null = null;
export function cloneKnight() {
  if (!source) throw new Error('knight model not loaded');
  return cloneSkinned(source) as THREE.Group;
}

/**
 * FBX exports split meshes into many small material groups (73 for the knight),
 * and every group is a separate draw call. Reorder the index so each material
 * is one contiguous group.
 */
function consolidateGroups(geo: THREE.BufferGeometry) {
  if (geo.groups.length <= 1) return;
  const src = geo.index;
  const byMat = new Map<number, number[]>();
  for (const g of geo.groups) {
    const list = byMat.get(g.materialIndex ?? 0) ?? [];
    for (let k = g.start; k < g.start + g.count; k++) list.push(src ? src.getX(k) : k);
    byMat.set(g.materialIndex ?? 0, list);
  }
  const index: number[] = [];
  geo.clearGroups();
  for (const [mat, list] of [...byMat].sort((a, b) => a[0] - b[0])) {
    geo.addGroup(index.length, list.length, mat);
    index.push(...list);
  }
  geo.setIndex(index);
}

/** Give legs and hands their own material slots: the model paints shirt and trousers as one garment, and face and hands as one skin. */
function splitLegs(mesh: THREE.SkinnedMesh) {
  const geo = mesh.geometry as THREE.BufferGeometry;
  const mats = ([] as THREE.Material[]).concat(mesh.material);
  const index = geo.index;
  if (!index) return;
  const isLeg = mesh.skeleton.bones.map((b) => /^(Upper|Lower)Leg|^Foot/.test(b.name));
  const isHead = mesh.skeleton.bones.map((b) => /^(Head|Neck)/.test(b.name));
  const { skinIndex, skinWeight } = geo.attributes;
  const weight = (v: number, on: boolean[]) => {
    let w = 0;
    for (let k = 0; k < 4; k++) if (on[skinIndex.getComponent(v, k)]) w += skinWeight.getComponent(v, k);
    return w;
  };
  const out: number[] = [];
  const legs: number[] = [];
  const hands: number[] = [];
  const groups: { start: number; count: number; mat: number }[] = [];
  for (const g of geo.groups) {
    const start = out.length;
    const name = mats[g.materialIndex ?? 0].name;
    const isSkin = /skin/i.test(name);
    const garment = !isSkin && !/boot/i.test(name);
    for (let k = g.start; k < g.start + g.count; k += 3) {
      const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      const share = (on: boolean[]) => tri.reduce((sum, v) => sum + weight(v, on), 0);
      if (garment && share(isLeg) > 1.5) legs.push(...tri);
      else if (isSkin && share(isHead) < 1 && share(isLeg) < 1) hands.push(...tri);
      else out.push(...tri);
    }
    groups.push({ start, count: out.length - start, mat: g.materialIndex ?? 0 });
  }
  for (const [name, list] of [['Legs', legs], ['Hands', hands]] as const) {
    if (!list.length) continue;
    const m = mats[0].clone();
    m.name = name;
    groups.push({ start: out.length, count: list.length, mat: mats.length });
    mats.push(m);
    out.push(...list);
  }
  geo.setIndex(out);
  geo.clearGroups();
  for (const g of groups) geo.addGroup(g.start, g.count, g.mat);
  mesh.material = mats;
}

/** Replace the source body with a smoothed, anatomically shaped one (head, hands, hips, legs and feet are built separately). */
function refineBody(body: THREE.Group) {
  body.updateMatrixWorld(true);
  body.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const bones = [...o.skeleton.bones], boneInverses = [...o.skeleton.boneInverses];
    let geo = (o.geometry as THREE.BufferGeometry).clone();
    dropBones(geo, bones, /^(Foot|Palm|MiddleHand|Fingers|Thumb|Head|Neck)/, /^(Head|Neck)/, ([] as THREE.Material[]).concat(o.material).flatMap((m, i) => (/skin/i.test(m.name) ? [i] : [])));
    geo = subdivide(subdivide(geo));
    // The vertices are stored in the bind pose (arms straight out), not the pose the
    // bones load in (arms hanging), so the joints must come from the bind pose too.
    const joint = (name: string) => {
      const b = body.getObjectByName(name);
      if (!b) throw new Error(`model has no ${name} bone`);
      const i = bones.indexOf(b as THREE.Bone);
      if (i >= 0) return new THREE.Vector3().setFromMatrixPosition(boneInverses[i].clone().invert()).multiplyScalar(S);
      // End markers aren't in the skeleton: carry their offset over from the loaded pose.
      const parent = b.parent as THREE.Bone, k = bones.indexOf(parent);
      if (k < 0) throw new Error(`${name} is not attached to the skeleton`);
      const at = new THREE.Vector3(), q = new THREE.Quaternion(), scale = new THREE.Vector3();
      boneInverses[k].clone().invert().decompose(at, q, scale);
      q.multiply(parent.getWorldQuaternion(new THREE.Quaternion()).invert());
      const offset = b.getWorldPosition(new THREE.Vector3()).sub(parent.getWorldPosition(new THREE.Vector3()));
      return at.add(offset.applyQuaternion(q)).multiplyScalar(S);
    };
    const toMetres = new THREE.Matrix4().makeScale(S, S, S).multiply(o.bindMatrix);
    oneCloth(geo, bones, /^(Upper|Lower)Arm/);
    for (const s of ['L', 'R']) {
      // A bone in the elbow itself, always turned half as far as the forearm: it keeps the joint full when the arm folds.
      const fore = body.getObjectByName(`LowerArm${s}`) as THREE.Bone, mid = new THREE.Bone();
      mid.name = `Elbow${s}`;
      mid.position.copy(fore.position);
      mid.quaternion.copy(fore.quaternion);
      mid.scale.copy(fore.scale);
      fore.parent!.add(mid);
      boneInverses.push(boneInverses[bones.indexOf(fore)].clone());
      bones.push(mid);
      const at = joint(`LowerArm${s}`), v = new THREE.Vector3();
      for (const reach of [0.15, 0.1]) {
        const pos = geo.attributes.position;
        geo = refineNear(geo, (i) => v.fromBufferAttribute(pos, i).applyMatrix4(toMetres).distanceTo(at) < reach);
      }
    }
    o.skeleton = new THREE.Skeleton(bones, boneInverses);
    body.updateMatrixWorld(true);
    sculpt(geo, bones, toMetres, joint);
    o.geometry = geo;
  });
}

/** Load the source figure and turn it into the body every fighter is cloned from. */
export async function loadKnightAsset() {
  const body = await new FBXLoader().loadAsync(`${import.meta.env.BASE_URL}models/knight/KnightCharacter.fbx`);
  body.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    consolidateGroups(g);
    // Weld it, so that shading is smooth instead of blocky facets.
    for (const n of ['uv', 'uv1', 'normal']) if (g.attributes[n]) g.deleteAttribute(n);
    o.geometry = mergeVertices(g, 1e-4);
    o.geometry.computeVertexNormals();
    if (o instanceof THREE.SkinnedMesh) splitLegs(o);
  });
  refineBody(body);
  prepareFaces();
  buildLowerBody();
  source = body;
}
