import * as THREE from 'three';
import { coated } from '../render/clearcoat';
import { scatter } from './skin';
import { KNIGHT_SCALE as S, cloneKnight } from './knight';
import { mergeChildMeshes } from './merge';
import { SIMPLE_LAYER } from '../render/puddles';
import { buildHand } from './anatomy';
import type { ArmorTier } from './loadout';
import { ANKLE, FOREARM, HEAD_BOTTOM, HEAD_Y, HIP_X, KNEE, PELVIS_Y, SHIN_Y, SHOULDER_X, SHOULDER_Y, THIGH_HALF, THIGH_Y, TORSO_BOTTOM, TORSO_TOP, TORSO_Y, UPPER_ARM } from './layout';
import { limbStump, neckStump } from './stumps';
import { clothMaterial, dressFighter, getFabrics, mailMaterial, projectFabric, skinTone, type BodyTris } from './outfit';

/**
 * A fighter's visible body, driven by the physics ragdoll. Every bone's world matrix is written
 * straight from the physics bodies each frame, so the mesh follows the simulation exactly.
 */

const GLOVE = new THREE.MeshStandardMaterial({ color: 0x4e3120, roughness: 0.7, side: THREE.DoubleSide });
const GAUNT = coated({ color: 0x848a92, metalness: 0.85, roughness: 0.48, side: THREE.DoubleSide }, 0.7, 0.18);
const bareHands = new Map<number, THREE.MeshStandardMaterial>();
/** A fighter's hand: bare with a tunic, gloved with padding or mail, gauntleted with plate. */
export function fighterHand(side: 1 | -1, torso: ArmorTier, skin: number): THREE.Group {
  let hand: THREE.Material = GLOVE;
  if (torso === 0) {
    let m = bareHands.get(skin);
    if (!m) bareHands.set(skin, (m = scatter(new THREE.MeshStandardMaterial({ color: skinTone(skin), roughness: 0.7, side: THREE.DoubleSide }))));
    hand = m;
  }
  const g = buildHand(side, torso, { hand, steel: GAUNT });
  mergeChildMeshes(g);
  return g;
}

export interface KnightLook {
  cloth: number;
  skin: number;
  hair?: number;
  hairStyle?: number;
  beard?: number;
  warriorBand?: boolean;
  /** Accent colour for the plume and chest heraldry. */
  trim?: number;
  /** Hang a scabbard on the belt (only when the weapon is a sword). */
  scabbard?: boolean;
  height?: number;
  weight?: number;
  armor: { head: ArmorTier; torso: ArmorTier; legs: ArmorTier };
}

interface PartPose { p: THREE.Vector3; q: THREE.Quaternion }
export interface ArmPose { shoulder: THREE.Vector3; elbow: THREE.Vector3; hand: THREE.Vector3 }
export type PartKey = 'pelvis' | 'torso' | 'head' | 'thighL' | 'thighR' | 'shinL' | 'shinR';
/** Heading of a foot, and how far its toe points down (negative: up). */
interface FootPose { yaw: number; pitch: number }
/** `feet` (left, right) is set only while the legs are under control. */
export type RigPose = Record<PartKey, PartPose> & { arms: [ArmPose, ArmPose]; feet?: [FootPose, FootPose]; slackFeet?: [THREE.Quaternion, THREE.Quaternion] };

/** Physics rest layout (fighter frame, facing -Z, identity rotations). Must match Fighter. */
const REST: Record<PartKey, [number, number, number]> = {
  pelvis: [0, PELVIS_Y, 0],
  torso: [0, TORSO_Y, 0],
  head: [0, HEAD_Y, 0],
  thighL: [-HIP_X, THIGH_Y, 0],
  thighR: [HIP_X, THIGH_Y, 0],
  shinL: [-HIP_X, SHIN_Y, 0],
  shinR: [HIP_X, SHIN_Y, 0],
};

type V3 = [number, number, number];
/** A bone glued to a physics body: `head` (and `tail`) are points in that body's local frame. */
interface PartSpec { bone: string; src: PartKey; head: V3; tail?: V3; child?: string; uniform?: number; thick?: number }
/** An arm bone placed by the arm IK: index 0 = right arm, 1 = left arm. */
interface ArmSpec { bone: string; arm: 0 | 1; from: 'shoulder' | 'elbow' | 'hand'; to?: 'elbow' | 'hand'; child: string; mid?: boolean }

// Anchors follow the model's own joints (model units x S), so stretch stays ~1:
// the knight keeps its real height, build and proportions.
/** Where the skull starts on the neck, in the head frame. */
const HEAD_BASE = -0.095;
const PART_SPECS: PartSpec[] = [
  { bone: 'Body', src: 'pelvis', head: [0, 0.056, 0], uniform: 1 },
  { bone: 'Hips', src: 'pelvis', head: [0, -0.03, 0], tail: [0, 0.08, 0], child: 'Abdomen' },
  { bone: 'Abdomen', src: 'torso', head: [0, TORSO_BOTTOM, 0], tail: [0, 0.01, 0], child: 'Torso' },
  { bone: 'Torso', src: 'torso', head: [0, 0.01, 0], tail: [0, TORSO_TOP, 0], child: 'Neck' },
  { bone: 'Neck', src: 'head', head: [0, HEAD_BOTTOM, 0], tail: [0, HEAD_BASE, 0], child: 'Head' },
  { bone: 'Head', src: 'head', head: [0, HEAD_BASE, 0], tail: [0, 0.217, 0], child: 'Head_end', uniform: 0 },
  { bone: 'ShoulderL', src: 'torso', head: [-0.1, SHOULDER_Y - 0.07, 0], tail: [-SHOULDER_X, SHOULDER_Y, 0], child: 'UpperArmL' },
  { bone: 'ShoulderR', src: 'torso', head: [0.1, SHOULDER_Y - 0.07, 0], tail: [SHOULDER_X, SHOULDER_Y, 0], child: 'UpperArmR' },
  { bone: 'UpperLegL', src: 'thighL', head: [0, THIGH_HALF, 0], tail: [0, -THIGH_HALF, 0], child: 'LowerLegL' },
  { bone: 'UpperLegR', src: 'thighR', head: [0, THIGH_HALF, 0], tail: [0, -THIGH_HALF, 0], child: 'LowerLegR' },
  { bone: 'LowerLegL', src: 'shinL', head: [0, KNEE, 0], tail: [0, ANKLE, 0], child: 'LowerLegL_end' },
  { bone: 'LowerLegR', src: 'shinR', head: [0, KNEE, 0], tail: [0, ANKLE, 0], child: 'LowerLegR_end' },
  { bone: 'FootL', src: 'shinL', head: [0, ANKLE, 0], uniform: 1 },
  { bone: 'FootR', src: 'shinR', head: [0, ANKLE, 0], uniform: 1 },
];
const ARM_SPECS: ArmSpec[] = [
  { bone: 'UpperArmR', arm: 0, from: 'shoulder', to: 'elbow', child: 'LowerArmR' },
  { bone: 'LowerArmR', arm: 0, from: 'elbow', to: 'hand', child: 'PalmR' },
  { bone: 'ElbowR', arm: 0, from: 'elbow', to: 'hand', child: 'PalmR', mid: true },
  { bone: 'PalmR', arm: 0, from: 'hand', child: 'MiddleHandR' },
  { bone: 'UpperArmL', arm: 1, from: 'shoulder', to: 'elbow', child: 'LowerArmL' },
  { bone: 'LowerArmL', arm: 1, from: 'elbow', to: 'hand', child: 'PalmL' },
  { bone: 'ElbowL', arm: 1, from: 'elbow', to: 'hand', child: 'PalmL', mid: true },
  { bone: 'PalmL', arm: 1, from: 'hand', child: 'MiddleHandL' },
];
/** The source model has a cartoon head; this brings it to believable human proportions. */
const HEAD_SCALE = 0.7;

interface BoneRest { q: THREE.Quaternion; s: THREE.Vector3; dir: THREE.Vector3; axis: 0 | 1 | 2; len: number }

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _a = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _lo = new THREE.Vector3();
const _tip = new THREE.Vector3();

/** Default rest pose for a rig standing at the origin with arms hanging. */
export function restPose(): RigPose {
  const part = (k: PartKey): PartPose => ({ p: new THREE.Vector3(...REST[k]), q: new THREE.Quaternion() });
  const arm = (side: number): ArmPose => {
    const shoulder = new THREE.Vector3(side * SHOULDER_X, TORSO_Y + SHOULDER_Y, 0);
    const elbow = shoulder.clone().add(new THREE.Vector3(side * 0.04, -UPPER_ARM, 0.02));
    const hand = elbow.clone().add(new THREE.Vector3(side * 0.01, -FOREARM, -0.05));
    return { shoulder, elbow, hand };
  };
  return {
    pelvis: part('pelvis'), torso: part('torso'), head: part('head'),
    thighL: part('thighL'), thighR: part('thighR'), shinL: part('shinL'), shinR: part('shinR'),
    arms: [arm(1), arm(-1)],
  };
}

export class KnightRig {
  readonly root: THREE.Group;
  private readonly hScale: number;
  private readonly mesh: THREE.SkinnedMesh;
  private readonly flex = { value: new THREE.Vector4() };
  private readonly bones = new Map<string, THREE.Bone>();
  private readonly order: THREE.Bone[] = [];
  private readonly rest = new Map<THREE.Bone, BoneRest>();
  private readonly driven = new Set<THREE.Bone>();
  private readonly stretch = new Map<THREE.Bone, THREE.Vector3>();
  private readonly owned: THREE.Material[] = [];
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private severed = false;
  /** Bones that have left the body, each fixed to the physics part that carries it. */
  private loose: { bone: THREE.Bone; by: THREE.Object3D; local: THREE.Matrix4 }[] = [];
  /** Elbows of cut arms, held stiff by what is left on their side of the cut. */
  private pinned: { bone: THREE.Bone; to: THREE.Bone; local: THREE.Matrix4 }[] = [];
  /** How far arm muscles and sleeves swell as the elbow bends: hardly at all inside plate. */
  private readonly armGive: number;
  private fpp = false;
  private severedHead: THREE.Group | null = null;

  constructor(look: KnightLook) {
    this.hScale = look.height ?? 1;
    this.armGive = look.armor.torso === 3 ? 0.25 : 1;
    const bulk = Math.sqrt(look.weight ?? 1);
    this.root = cloneKnight();
    this.root.scale.setScalar(S);
    this.root.rotation.y = Math.PI; // model faces +Z; fighters face -Z
    this.root.updateMatrixWorld(true);

    let mesh: THREE.SkinnedMesh | null = null;
    this.root.traverse((o) => {
      if (!mesh && o instanceof THREE.SkinnedMesh) mesh = o;
      if (o instanceof THREE.Bone) {
        this.bones.set(o.name, o);
        this.order.push(o); // traverse is parents-first
      }
    });
    if (!mesh) throw new Error('knight model has no skinned mesh');
    this.mesh = mesh;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.shared = true;

    // Rest data in the fighter frame.
    for (const b of this.order) {
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      b.matrixWorld.decompose(_p, q, s);
      this.rest.set(b, { q, s, dir: new THREE.Vector3(0, 1, 0), axis: 1, len: 0 });
    }
    const restPos = (b: THREE.Bone) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
    const measure = (b: THREE.Bone, child: string | undefined) => {
      const r = this.rest.get(b)!;
      const c = child ? this.bones.get(child) : undefined;
      if (!c) return r;
      const d = restPos(c).sub(restPos(b));
      r.len = d.length();
      r.dir.copy(d).normalize();
      const l = b.name.startsWith('Elbow') ? b.worldToLocal(restPos(c)) : c.position;
      const ax = [Math.abs(l.x), Math.abs(l.y), Math.abs(l.z)];
      r.axis = ax[0] > ax[1] && ax[0] > ax[2] ? 0 : ax[1] > ax[2] ? 1 : 2;
      return r;
    };
    const stretchVec = (r: BoneRest, k: number, thick: number) => {
      const v = new THREE.Vector3(thick, thick, thick);
      v.setComponent(r.axis, k);
      return v;
    };
    for (const sp of PART_SPECS) {
      const b = this.bones.get(sp.bone);
      if (!b) continue;
      this.driven.add(b);
      const r = measure(b, sp.child);
      let k = 1;
      if (sp.tail && r.len > 0) k = new THREE.Vector3(...sp.tail).distanceTo(new THREE.Vector3(...sp.head)) / r.len;
      if (sp.tail && r.len > 0 && /Leg/.test(sp.bone)) {
        // The model loads with bent legs; line each bone up with the physics limb that drives it.
        const want = new THREE.Vector3(...sp.tail).sub(new THREE.Vector3(...sp.head)).normalize();
        r.q.premultiply(new THREE.Quaternion().setFromUnitVectors(r.dir, want));
        r.dir.copy(want);
      }
      if (sp.uniform !== undefined) {
        const sc = sp.uniform === 0 ? (sp.bone === 'Head' ? HEAD_SCALE : k) : sp.uniform;
        this.stretch.set(b, new THREE.Vector3().setScalar(sc));
      } else {
        const thick = sp.bone === 'Head' || sp.bone === 'Neck' ? 0.75 : sp.thick ?? 1;
        this.stretch.set(b, stretchVec(r, k, thick));
      }
    }
    for (const sp of ARM_SPECS) {
      const b = this.bones.get(sp.bone);
      if (!b) continue;
      this.driven.add(b);
      const r = measure(b, sp.child);
      const target = sp.from === 'shoulder' ? UPPER_ARM : sp.from === 'elbow' ? FOREARM : 0;
      const k = target > 0 && r.len > 0 ? target / r.len : 1;
      this.stretch.set(b, target > 0 ? stretchVec(r, k, 1) : new THREE.Vector3(1, 1, 1));
    }
    for (const b of this.order) if (/^Thumb/.test(b.name)) b.scale.setScalar(0.03);
    for (const b of this.order) {
      b.updateMatrix();
      b.matrixAutoUpdate = false;
      b.matrixWorldAutoUpdate = false;
    }

    this.pose(restPose());
    this.dressUp(look);
    for (const node of this.order) this.ownedGeos.push(...mergeChildMeshes(node));
    if (this.hScale !== 1 || bulk !== 1) {
      for (const [b, st] of this.stretch) {
        if (b.name === 'Head' || b.name === 'Neck') st.multiplyScalar(this.hScale);
        else st.set(st.x * bulk, st.y * this.hScale, st.z * bulk);
      }
    }
    this.pose(restPose());
  }

  /** Materials for the body mesh, then clothes and armour on top. */
  private dressUp(look: KnightLook) {
    const own = (m: THREE.MeshStandardMaterial) => {
      this.owned.push(m);
      return m;
    };
    const A = look.armor;
    const F = getFabrics();
    /** Body geometry is stored in raw model units. */
    const unit = 100 * S;
    const cover = (tier: ArmorTier, cloth: THREE.Color) =>
      own(tier >= 2 ? projectFabric(mailMaterial(), F.mail, unit, this.flex) : projectFabric(clothMaterial(cloth), tier === 1 ? F.quilt : F.wool, unit, this.flex));
    const cloth = new THREE.Color(look.cloth);
    const hose = cloth.clone().lerp(new THREE.Color(0x3a3027), 0.65);
    const garment = cover(A.torso, cloth);
    const legs = cover(A.legs, hose);
    const skin = own(scatter(new THREE.MeshStandardMaterial({ color: skinTone(look.skin), roughness: 0.7 })));
    const hands = A.torso > 0 ? GLOVE : skin;
    const boots = own(A.legs === 3
      ? coated({ color: 0x80868e, metalness: 0.85, roughness: 0.45 }, 0.7, 0.18)
      : coated({ color: 0x422a1a, roughness: 0.75 }, 0.3, 0.42));
    const byName = (m: THREE.Material) => (/skin/i.test(m.name) ? skin : /boot/i.test(m.name) ? boots : m.name === 'Legs' ? legs : m.name === 'Hands' ? hands : garment);
    this.mesh.material = Array.isArray(this.mesh.material) ? this.mesh.material.map(byName) : byName(this.mesh.material);

    const at0 = new THREE.Vector3();
    dressFighter({
      look,
      tris: () => this.restTriangles(),
      own,
      hose: own(A.legs >= 2 ? projectFabric(mailMaterial(), F.mail, 1, this.flex) : projectFabric(clothMaterial(hose), A.legs === 1 ? F.quilt : F.wool, 1, this.flex)),
      boots,
      drape: (geo, mat, weights, names) => {
        const bones = names.map((n) => this.bones.get(n)!);
        const n = geo.attributes.position.count;
        const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
        const p = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
          let k = 0;
          weights(p.fromBufferAttribute(geo.attributes.position, i)).forEach((w, b) => {
            if (w <= 0 || k > 3) return;
            si[i * 4 + k] = b;
            sw[i * 4 + k++] = w;
          });
        }
        geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
        geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
        const m = new THREE.SkinnedMesh(geo, mat);
        m.bind(new THREE.Skeleton(bones, bones.map((b) => b.matrixWorld.clone().invert())), new THREE.Matrix4());
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
        m.userData.shared = true;
        this.root.add(m);
        this.ownedGeos.push(geo);
      },
      joint: (name) => {
        const b = this.bones.get(name);
        return b ? new THREE.Vector3().setFromMatrixPosition(b.matrixWorld) : null;
      },
      glue: (name, geo, mat, at = at0, rot = new THREE.Euler()) => {
        const bone = this.bones.get(name);
        if (!bone) return;
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = mat.userData.castShadow !== false;
        if (mat.userData.standIn) m.layers.set(SIMPLE_LAYER);
        m.receiveShadow = true;
        // Bake into the bone's frame: its axes are stretched, which a position/rotation/scale can't always express.
        const world = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(rot), new THREE.Vector3(1, 1, 1));
        geo.applyMatrix4(new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(world));
        bone.add(m);
        this.ownedGeos.push(geo);
      },
    });
  }

  /** The body's rest-pose surface in the fighter frame, split into the regions clothes are fitted to. */
  private restTriangles(): BodyTris {
    this.root.updateMatrixWorld(true);
    const geo = this.mesh.geometry as THREE.BufferGeometry;
    const { position, skinIndex, skinWeight } = geo.attributes;
    const region = this.mesh.skeleton.bones.map(({ name }) =>
      /Leg|Foot|Arm|Elbow|Palm|Hand|Finger|Thumb/.test(name) ? 'limb' : 'trunk');
    const pts: THREE.Vector3[] = [];
    const where: string[] = [];
    for (let i = 0; i < position.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(position, i);
      this.mesh.applyBoneTransform(i, v);
      pts.push(v.applyMatrix4(this.mesh.matrixWorld));
      let best = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      where.push(region[skinIndex.getComponent(i, best)]);
    }
    const out: BodyTris = { trunk: [] };
    const index = geo.index!;
    for (let k = 0; k < index.count; k += 3) {
      const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      const kinds = tri.map((i) => where[i]);
      const kind = kinds[1] === kinds[2] ? kinds[1] : kinds[0];
      if (kind === 'limb') continue;
      for (const i of tri) out[kind as keyof BodyTris].push(pts[i].x, pts[i].y, pts[i].z);
    }
    return out;
  }

  /** Detach the head & neck triangles into a separate rigid group so no skinning wires stretch to the torso. */
  decapitate() {
    if (this.severed) return;
    this.severed = true;
    const headBone = this.bones.get('Head');
    const neckBone = this.bones.get('Neck');
    if (!headBone) return;
    const headIdx = this.mesh.skeleton.bones.indexOf(headBone);
    const neckIdx = neckBone ? this.mesh.skeleton.bones.indexOf(neckBone) : -1;
    if (headIdx < 0) return;

    // Bake the head triangles in rest pose so they sit in the head physics body's local frame.
    this.pose(restPose());
    this.root.updateMatrixWorld(true);

    const srcGeo = this.mesh.geometry as THREE.BufferGeometry;
    const pos = srcGeo.attributes.position;
    const si = srcGeo.attributes.skinIndex;
    const sw = srcGeo.attributes.skinWeight;
    const index = srcGeo.index;
    const isHeadVert = (vi: number) => {
      if (!si || !sw) return false;
      let w = 0;
      for (let k = 0; k < 4; k++) {
        const bi = si.getComponent(vi, k);
        if (bi === headIdx || bi === neckIdx) w += sw.getComponent(vi, k);
      }
      return w > 0.25;
    };

    const mats = ([] as THREE.Material[]).concat(this.mesh.material);
    const groups = srcGeo.groups.length ? srcGeo.groups : [{ start: 0, count: index ? index.count : pos.count, materialIndex: 0 }];
    const bodyIndices: number[] = [];
    const bodyGroups: { start: number; count: number; materialIndex: number }[] = [];
    const headBuckets = new Map<number, number[]>();
    const v = new THREE.Vector3();
    const [hx, hy, hz] = REST.head;

    for (const grp of groups) {
      const mi = grp.materialIndex ?? 0;
      const bStart = bodyIndices.length;
      for (let k = grp.start; k < grp.start + grp.count; k += 3) {
        const i0 = index ? index.getX(k) : k;
        const i1 = index ? index.getX(k + 1) : k + 1;
        const i2 = index ? index.getX(k + 2) : k + 2;
        if (isHeadVert(i0) || isHeadVert(i1) || isHeadVert(i2)) {
          const list = headBuckets.get(mi) ?? [];
          for (const vi of [i0, i1, i2]) {
            v.fromBufferAttribute(pos, vi);
            this.mesh.applyBoneTransform(vi, v);
            v.applyMatrix4(this.mesh.matrixWorld);
            list.push(v.x - hx, v.y - hy, v.z - hz);
          }
          headBuckets.set(mi, list);
        } else {
          bodyIndices.push(i0, i1, i2);
        }
      }
      const bCount = bodyIndices.length - bStart;
      if (bCount > 0) bodyGroups.push({ start: bStart, count: bCount, materialIndex: mi });
    }

    // Replace the body geometry with a clone that excludes all head/neck triangles.
    const bodyGeo = srcGeo.clone();
    bodyGeo.setIndex(bodyIndices);
    bodyGeo.clearGroups();
    for (const grp of bodyGroups) bodyGeo.addGroup(grp.start, grp.count, grp.materialIndex);
    this.mesh.geometry = bodyGeo;
    this.ownedGeos.push(bodyGeo);

    // Build the independent severed head group and reparent helmets + face details onto it.
    const severed = new THREE.Group();
    for (const [mi, list] of headBuckets) {
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
      hg.computeVertexNormals();
      this.ownedGeos.push(hg);
      const hm = new THREE.Mesh(hg, mats[mi]);
      hm.userData.shared = true;
      hm.castShadow = true;
      hm.receiveShadow = true;
      severed.add(hm);
    }
    const r = this.rest.get(headBone);
    const st = this.stretch.get(headBone);
    if (r && st) {
      const anchor = new THREE.Group();
      const spec = PART_SPECS.find((sp) => sp.bone === 'Head')!;
      anchor.position.set(...spec.head).multiplyScalar(this.hScale);
      anchor.quaternion.copy(r.q);
      anchor.scale.copy(r.s).multiply(st);
      for (const child of [...headBone.children]) anchor.add(child);
      severed.add(anchor);
    }
    for (const m of neckStump(0.012, this.hScale)) { // under the head
      m.geometry.rotateX(Math.PI).translate(0, -0.196 * this.hScale, 0);
      severed.add(m);
      this.ownedGeos.push(m.geometry);
    }
    const torso = this.bones.get('Torso');
    if (torso) for (const m of neckStump(0.07, this.hScale)) { // on the shoulders
      m.geometry.translate(0, TORSO_Y + (TORSO_TOP - 0.02) * this.hScale, 0.02 * this.hScale)
        .applyMatrix4(new THREE.Matrix4().copy(torso.matrixWorld).invert());
      torso.add(m);
      this.ownedGeos.push(m.geometry);
    }
    this.severedHead = severed;
    severed.matrixAutoUpdate = false;
    severed.matrixWorldAutoUpdate = false; // placed from physics in pose(), like the bones
    this.root.add(severed);
  }

  /**
   * Part a limb `at` metres past the elbow or knee (negative: short of it). What lies beyond moves with the physics parts
   * in `carried` from now on; both ends are closed with raw flesh.
   */
  sever(limb: 'ArmL' | 'ArmR' | 'LegL' | 'LegR', at: number, carried: { bones: string[]; by: THREE.Object3D }[], now: RigPose) {
    const near = this.bones.get(`Upper${limb}`), far = this.bones.get(`Lower${limb}`);
    if (!near || !far) return;
    this.pose(now);
    const loose = [...this.loose], beyond = new Set<THREE.Object3D>();
    for (const { bones, by } of carried) for (const name of bones) {
      const bone = this.bones.get(name);
      if (!bone) continue;
      by.updateMatrix();
      loose.push({ bone, by, local: new THREE.Matrix4().copy(by.matrix).invert().multiply(bone.matrixWorld) });
      bone.traverse((b) => beyond.add(b));
    }

    // Work on the limb hanging straight down.
    this.loose = [];
    const mid = limb.startsWith('Arm') ? this.bones.get(limb.replace('Arm', 'Elbow')) : undefined;
    const h = this.hScale, rest = restPose();
    for (const k of Object.keys(REST) as PartKey[]) rest[k].p.multiplyScalar(h);
    for (const a of rest.arms) for (const v of [a.shoulder, a.elbow, a.hand]) v.multiplyScalar(h);
    this.pose(rest);
    this.root.updateMatrixWorld(true);
    const arm = rest.arms[limb.endsWith('R') ? 0 : 1], isArm = limb.startsWith('Arm');
    const joint = isArm ? arm.elbow : rest[limb.endsWith('R') ? 'shinR' : 'shinL'].p.clone().add(new THREE.Vector3(0, KNEE * h, 0));
    const down = isArm ? new THREE.Vector3().subVectors(arm.hand, arm.elbow).normalize() : new THREE.Vector3(0, -1, 0);
    const cut = down.clone().multiplyScalar(at * h).add(joint);

    const rims: [THREE.Vector3[], THREE.Vector3[]] = [[], []], v = new THREE.Vector3();
    const meshes: THREE.SkinnedMesh[] = [];
    this.root.traverse((o) => { if (o instanceof THREE.SkinnedMesh) meshes.push(o); });
    for (const m of meshes) {
      const bones = m.skeleton.bones, n = bones.indexOf(near), f = bones.indexOf(far), e = mid ? bones.indexOf(mid) : -1;
      if (n < 0 || f < 0) continue; // a skirt over the legs stays whole
      const geo = (m.geometry as THREE.BufferGeometry).clone(), { position, skinIndex, skinWeight } = geo.attributes;
      const past = bones.map((b) => beyond.has(b)), side = new Uint8Array(position.count);
      for (let i = 0; i < position.count; i++) {
        let wn = 0, wf = 0;
        for (let k = 0; k < 4; k++) {
          const b = skinIndex.getComponent(i, k), w = skinWeight.getComponent(i, k);
          if (past[b]) wf += w;
          else if (b === n || b === e) wn += w;
        }
        if (wn + wf === 0) continue;
        if (wn + wf > 0.5) {
          m.applyBoneTransform(i, v.fromBufferAttribute(position, i));
          if (v.applyMatrix4(m.matrixWorld).sub(cut).dot(down) > 0) side[i] = 1;
        }
        // Each side now hangs only on its own bones.
        for (let k = 0; k < 4; k++) if (e >= 0 && skinIndex.getComponent(i, k) === e) skinIndex.setComponent(i, k, side[i] ? f : n);
        for (let k = 0; k < 4; k++) if (past[skinIndex.getComponent(i, k)] !== !!side[i] && skinWeight.getComponent(i, k) > 0 && (side[i] || past[skinIndex.getComponent(i, k)])) skinIndex.setComponent(i, k, side[i] ? f : n);
      }
      m.geometry = geo;
      this.ownedGeos.push(geo);
      const index = geo.index ? Array.from(geo.index.array) : Array.from({ length: position.count }, (_, i) => i);
      const groups = geo.groups.length ? [...geo.groups] : [{ start: 0, count: index.length, materialIndex: 0 }], keep: number[] = [];
      const edge = new Set<number>();
      geo.clearGroups();
      for (const g of groups) {
        const start = keep.length;
        for (let k = g.start; k < g.start + g.count; k += 3) {
          const t = [index[k], index[k + 1], index[k + 2]], s = side[t[0]] + side[t[1]] + side[t[2]];
          if (s === 0 || s === 3) keep.push(...t);
          else for (const i of t) edge.add(i);
        }
        if (keep.length > start) geo.addGroup(start, keep.length - start, g.materialIndex);
      }
      geo.setIndex(keep);
      if (!Array.isArray(m.material)) geo.clearGroups();
      for (const i of edge) {
        m.applyBoneTransform(i, v.fromBufferAttribute(position, i));
        rims[side[i]].push(v.clone().applyMatrix4(m.matrixWorld));
      }
    }
    [near, far].forEach((bone, i) => {
      if (rims[i].length < 6) return;
      for (const m of limbStump(rims[i], i ? down.clone().negate() : down, isArm && at > 0 ? 2 : 1, h)) {
        m.geometry.applyMatrix4(new THREE.Matrix4().copy(bone.matrixWorld).invert());
        bone.add(m);
        this.ownedGeos.push(m.geometry);
      }
    });
    if (mid) {
      const to = at > 0 ? near : far;
      this.pinned.push({ bone: mid, to, local: new THREE.Matrix4().copy(to.matrixWorld).invert().multiply(mid.matrixWorld) });
    }
    this.loose = loose;
  }

  setFirstPerson(on: boolean) {
    this.fpp = on;
  }

  /** Write every bone's world matrix from the physics pose. */
  pose(pose: RigPose) {
    const torsoQ = pose.torso.q;
    const armQ: THREE.Quaternion[] = [new THREE.Quaternion(), new THREE.Quaternion()];
    for (const sp of PART_SPECS) {
      const b = this.bones.get(sp.bone);
      if (!b) continue;
      if ((this.severed || this.fpp) && sp.src === 'head') {
        b.matrixWorld.compose(pose.torso.p, torsoQ, _s.setScalar(0.001));
        continue;
      }
      const src = pose[sp.src];
      const r = this.rest.get(b)!;
      _p.set(sp.head[0] * this.hScale, sp.head[1] * this.hScale, sp.head[2] * this.hScale).applyQuaternion(src.q).add(src.p);
      _q.copy(src.q);
      if (sp.bone === 'FootL' || sp.bone === 'FootR') {
        // Ankles flex to keep the sole near flat on the ground while the fighter is upright.
        _d.set(0, 1, 0).applyQuaternion(src.q);
        const upright = Math.min(1, Math.max(0, (_d.y - 0.5) / 0.35));
        _a.set(0, 0, -1).applyQuaternion(src.q);
        _qa.setFromAxisAngle(_d.set(0, 1, 0), Math.atan2(-_a.x, -_a.z));
        const foot = pose.feet?.[sp.bone === 'FootL' ? 0 : 1];
        if (foot) _qa.setFromAxisAngle(_d, foot.yaw).multiply(_qb.setFromAxisAngle(_a.set(1, 0, 0), -foot.pitch));
        if (pose.slackFeet) _q.copy(pose.slackFeet[sp.bone === 'FootL' ? 0 : 1]);
        else _q.slerp(_qa, foot ? upright : upright * 0.85);
      }
      if (sp.bone === 'Abdomen') {
        _qa.copy(src.q).invert().multiply(pose.pelvis.q);
        let turn = 2 * Math.atan2(_qa.y, _qa.w);
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        _q.multiply(_qa.setFromAxisAngle(_d.set(0, 1, 0), turn * 0.5));
      }
      _q.multiply(r.q);
      if (sp.bone === 'ShoulderL' || sp.bone === 'ShoulderR') {
        // The collarbone follows the shoulder as the arm lifts and reaches.
        _d.set(sp.tail![0] - sp.head[0], sp.tail![1] - sp.head[1], sp.tail![2] - sp.head[2]).applyQuaternion(src.q).normalize();
        _a.copy(pose.arms[sp.bone === 'ShoulderR' ? 0 : 1].shoulder).sub(_p).normalize();
        _q.premultiply(_qa.setFromUnitVectors(_d, _a));
      }
      _s.copy(r.s).multiply(this.stretch.get(b)!);
      b.matrixWorld.compose(_p, _q, _s);
    }
    const bend = (a: THREE.Vector3, b: THREE.Vector3, full: number) => Math.min(1, Math.max(0, a.angleTo(b) - 0.12) / full);
    const limbDir = (k: PartKey, out: THREE.Vector3) => out.set(0, 1, 0).applyQuaternion(pose[k].q);
    const elbowBend = ({ shoulder, elbow, hand }: ArmPose) => bend(_d.subVectors(elbow, shoulder), _a.subVectors(hand, elbow), 1.9);
    this.flex.value.set(
      elbowBend(pose.arms[0]) * this.armGive, elbowBend(pose.arms[1]) * this.armGive,
      bend(limbDir('thighR', _d), limbDir('shinR', _a), 1.2), bend(limbDir('thighL', _d), limbDir('shinL', _a), 1.2));
    if (this.severedHead) {
      this.severedHead.matrixWorld.compose(pose.head.p, pose.head.q, _s.set(1, 1, 1));
    }
    for (const sp of ARM_SPECS) {
      const b = this.bones.get(sp.bone);
      if (!b) continue;
      const arm = pose.arms[sp.arm];
      const r = this.rest.get(b)!;
      _qb.copy(torsoQ).multiply(r.q);
      _d.copy(r.dir).applyQuaternion(torsoQ);
      _up.subVectors(arm.elbow, arm.shoulder).normalize();
      _lo.subVectors(arm.hand, arm.elbow).normalize();
      if (sp.from === 'shoulder') {
        // Swing the arm from the shoulder, then roll it until the back of the elbow faces out of the bend.
        _qa.setFromUnitVectors(_d, _up);
        _a.set(0, 0, 1).applyQuaternion(torsoQ).applyQuaternion(_qa);
        _tip.subVectors(_up, _lo);
        _tip.addScaledVector(_up, -_tip.dot(_up));
        const roll = Math.atan2(_d.crossVectors(_a, _tip).dot(_up), _a.dot(_tip));
        // A straight arm has no bend to face, and one twisted right round could go either way.
        const sure = THREE.MathUtils.smoothstep(_up.angleTo(_lo), 0.1, 0.6) * (1 - THREE.MathUtils.smoothstep(Math.abs(roll), 2.2, 3.1));
        // The shoulder takes half the roll and the upper arm the rest; the elbow itself only ever hinges.
        armQ[sp.arm].setFromAxisAngle(_up, roll * sure).multiply(_qa);
        _qa.premultiply(_q.setFromAxisAngle(_up, roll * sure * 0.5));
      } else if (sp.to) {
        _a.copy(_lo);
        if (sp.mid) _a.add(_up).normalize();
        _qa.setFromUnitVectors(_up, _a).multiply(armQ[sp.arm]);
        _qa.premultiply(_q.setFromUnitVectors(_d.applyQuaternion(_qa), _a));
      } else {
        _qa.setFromUnitVectors(_up, _lo).multiply(armQ[sp.arm]);
      }
      _q.copy(_qa).multiply(_qb);
      _s.copy(r.s).multiply(this.stretch.get(b)!);
      b.matrixWorld.compose(arm[sp.from], _q, _s);
    }
    for (const { bone, by, local } of this.loose) {
      bone.matrixWorld.compose(by.position, by.quaternion, _s.set(1, 1, 1)).multiply(local);
      const k = ['LowerArmR', 'LowerArmL', 'LowerLegR', 'LowerLegL'].indexOf(bone.name);
      if (k >= 0) this.flex.value.setComponent(k, 0);
    }
    for (const { bone, to, local } of this.pinned) bone.matrixWorld.multiplyMatrices(to.matrixWorld, local);
    // Everything else (fingers, thumbs, end bones) follows its parent.
    for (const b of this.order) {
      if (this.driven.has(b)) continue;
      b.matrixWorld.multiplyMatrices((b.parent ?? this.root).matrixWorld, b.matrix);
    }
  }

  dispose() {
    for (const m of this.owned) m.dispose();
    for (const g of this.ownedGeos) g.dispose();
    // Each clone owns its skeleton, whose bone texture lives on the GPU.
    this.root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
    });
  }
}
