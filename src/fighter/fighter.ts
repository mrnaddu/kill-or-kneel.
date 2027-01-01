import RAPIER from '@dimforge/rapier3d';
import * as THREE from 'three';
import { BODY_STAINS, Stains, WEAPON_STAINS } from '../render/blood';
import { bendHand, wristOf } from './anatomy';
import { fighterHand, KnightRig, restPose, type ArmPose, type PartKey, type RigPose } from './model';
import { ANKLE, FOREARM, HEAD_BOTTOM, HEAD_Y, HIP_X, HIP_Y, KNEE, PELVIS_Y, SHIN_Y, SHOULDER_X, SHOULDER_Y, SOLE, THIGH_HALF, THIGH_Y, TORSO_BOTTOM, TORSO_TOP, TORSO_Y, UPPER_ARM, WAIST, WRIST_TO_GRIP } from './layout';
import { SPINE_LO, SPINE_HI, HIP_L_LO, HIP_L_HI, HIP_R_LO, HIP_R_HI, KNEE_LO, KNEE_HI, ANKLE_LO, ANKLE_HI, NECK_LO, NECK_HI, ARM_L_LO, ARM_L_HI, ARM_R_LO, ARM_R_HI, ELBOW_LO, ELBOW_HI, Give, servoRot } from './muscles';
import { DIE_KNEES, DIE_SEAT, RISE_BACK, RISE_FRONT, newPose, sample, type Move } from './moves';
import type { ArmorTier, Loadout } from './loadout';
import type { WeaponDef, WeaponPart } from './weapons';
import { clamp, expDamp, lerp, soften } from '../core/maths';
import { clampLength, groups, rotationVector, tq, tv, UP } from '../core/util';
import type { Being } from '../game/being';

export type PartName = 'pelvis' | 'torso' | 'head' | 'thighL' | 'thighR' | 'shinL' | 'shinR' | 'footL' | 'footR'
  | 'upperL' | 'upperR' | 'foreL' | 'foreR';

export interface Part {
  name: PartName;
  body: RAPIER.RigidBody;
  group: THREE.Group;
  armor: ArmorTier;
  dmgMul: number;
  /** Transform before the latest physics step, for render interpolation. */
  prevP: THREE.Vector3;
  prevQ: THREE.Quaternion;
}

export type ColliderInfo =
  | { kind: 'part'; fighter: Being; part: Part }
  | { kind: 'weapon'; fighter: Fighter; wpart: WeaponPart };

interface FighterInput {
  /** -1..1, + is the fighter's right */
  moveX: number;
  /** -1..1, + is toward the opponent */
  moveZ: number;
  sprint: boolean;
  /** Hand position on the guard plane, metres from the shoulder line. + is right / up. */
  handX: number;
  handY: number;
  thrust: boolean;
  swing?: boolean;
  jump?: boolean;
  crouch?: boolean;
}

interface WeaponState {
  def: WeaponDef;
  body: RAPIER.RigidBody;
  mesh: THREE.Group;
  held: boolean;
  startP: THREE.Vector3;
  startQ: THREE.Quaternion;
  prevP: THREE.Vector3;
  prevQ: THREE.Quaternion;
  tipSpeed: number;
}

export const GROUND_BIT = 0x0001;
/** Walls stop bodies but must never be taken for the floor by the legs. */
export const WALL_BIT = 0x8000;
const ALL = 0xffff;
/** Every fighter's weapon. */
const WEAPON_BITS = 0x5554;
const RAY_GROUND = groups(ALL, GROUND_BIT);
/** Hover height the legs push toward. The body settles about 3 cm below it, which leaves the bent-kneed stance on the ground. */
const STAND_H = PELVIS_Y - 0.028;

/** Limbs fast enough to blur, and half their length. */
const TRACED = [['foreR', FOREARM / 2], ['foreL', FOREARM / 2], ['shinR', 0.2], ['shinL', 0.2]] as const;
const X_AXIS = new THREE.Vector3(1, 0, 0);

// Scratch objects (single-threaded, never held across calls).
const sA = new THREE.Vector3(), sB = new THREE.Vector3(), sC = new THREE.Vector3();
const sD = new THREE.Vector3(), sE = new THREE.Vector3(), sF = new THREE.Vector3();
const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qC = new THREE.Quaternion();
const mA = new THREE.Matrix4();
const jA = new THREE.Vector3(), jB = new THREE.Vector3(), jC = new THREE.Vector3(), jP = new THREE.Vector3(), jW = new THREE.Vector3(), jQ = new THREE.Quaternion(), jR = new THREE.Quaternion();
const gA = new THREE.Vector2();
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const bendQ = new THREE.Quaternion();
const fA = new THREE.Vector3(), fB = new THREE.Vector3(), fC = new THREE.Vector3(), fD = new THREE.Vector3(), fE = new THREE.Vector3(), fF = new THREE.Vector3(), fG = new THREE.Vector3(), fH = new THREE.Vector3();
const hA = new THREE.Vector3(), hB = new THREE.Vector3(), hC = new THREE.Vector3(), hD = new THREE.Vector3(), hE = new THREE.Vector3();

/** A severed head rests on its own outline, neck and all, rather than on the ball that stands in for it in a fight. */
function looseHead(scale: number) {
  const pts: number[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2, x = Math.cos(a), z = Math.sin(a);
    pts.push(x * 0.05, -0.2, z * 0.05);
    for (const t of [-0.9, -0.3, 0.3, 0.9]) pts.push(x * 0.09 * Math.cos(t), 0.005 + 0.13 * Math.sin(t), 0.008 + z * 0.112 * Math.cos(t));
  }
  return new RAPIER.ConvexPolyhedron(new Float32Array(pts.map((v) => v * scale)));
}
const armSide = ({ name }: Part) => (/^(upper|fore)/.test(name) ? (name.endsWith('L') ? 'L' as const : 'R' as const) : null);

/** Share of a step by which a runner's rise and fall is shifted, so that it ends up lowest over the planted foot. */
const RUN_LEAD = -0.12;
const gripAxis = new THREE.Vector3();
const tA = new THREE.Vector3(), tB = new THREE.Vector3(), tQ = new THREE.Quaternion();
const rA = new THREE.Vector3(), rB = new THREE.Vector3(), rC = new THREE.Vector3(), rQ = new THREE.Quaternion();
/** Shoulder to grip: as far as a hand is sent, and the most an arm gives before it stops the weapon dead. */
const ARM_AIM = 0.625, ARM_MAX = 0.655;
/** Seconds a weapon is lifted before it is driven down into someone on the ground, and how far away on the ground it can still reach them. */
const LIFT = 0.27;
const DOWN_REACH = { longsword: 1.4, mace: 1.3, spear: 2 } as const, DOWN_IDEAL = { longsword: 0.72, mace: 0.72, spear: 1.35 } as const;

export class Fighter {
  readonly world: RAPIER.World;
  readonly scene: THREE.Scene;
  readonly registry: Map<number, ColliderInfo>;
  readonly slot: number;
  readonly loadout: Loadout;
  readonly isPlayer: boolean;
  readonly beast = false as const;
  readonly name: string;
  readonly parts: Record<PartName, Part>;
  readonly partList: Part[] = [];
  weapon: WeaponState;
  readonly input: FighterInput = { moveX: 0, moveZ: 0, sprint: false, handX: 0.05, handY: -0.1, thrust: false };

  hp: number;
  readonly maxHp: number;
  readonly height: number;
  readonly weight: number;
  bleed = 0;
  balance = 100;
  consc = 100;
  dead = false;
  decapitated = false;
  state: 'standing' | 'down' | 'rising' = 'standing';
  strength = 1;
  yaw: number;
  readonly qYaw = new THREE.Quaternion();
  readonly pelvisVelPre = new THREE.Vector3();
  readonly handTargetW = new THREE.Vector3();
  readonly bladeDirW = new THREE.Vector3();

  private downTimer = 0;
  private tiltTime = 0;
  private readonly hand = new THREE.Vector2(0.05, -0.1);
  private thrustAmt = 0;
  /** How long the thrust has been going, in seconds. */
  private stabT = 0;
  private readonly edge = new THREE.Vector3();
  private readonly prevBladeDir = new THREE.Vector3();
  private readonly prevHandW = new THREE.Vector3();
  private readonly shoulderW = new THREE.Vector3();
  /** Left and right foot: where the sole is, and the step it is taking (`t` reaches 1 when planted). */
  private readonly feet = [-1, 1].map((side) => ({ side, p: new THREE.Vector3(), from: new THREE.Vector3(), t: 1, yaw: 0, yaw0: 0, pitch: 0, set: false, quick: 1, wide: 0, long: 0,
    aim: [0, 1, 2].map(() => ({ q: new THREE.Quaternion(), p: new THREE.Vector3() })), aimed: false }));
  /** Called as a foot comes down: where, and how hard (0 to 1). */
  onStep: ((x: number, z: number, force: number) => void) | null = null;
  private clock = Math.random() * 10;
  private yawVel = 0;
  /** Upper body following the hands: hips go first, shoulders after. */
  private twist = 0;
  /** Weight carried over one foot or into a blow, as an offset of the hips (world x, z), and the speed it adds. */
  private readonly shift = new THREE.Vector2();
  private readonly shiftVel = new THREE.Vector2();
  /** Smoothed push of the legs in the body's frame, m/s². */
  private readonly push = new THREE.Vector2();
  /** The speed the legs are carrying the body at. It changes only as fast as feet can push, and a blow changes it too. */
  private readonly going = new THREE.Vector2();
  private hover = STAND_H;
  /** Breath left for running and jumping, 0 to 1; once spent, they walk until some is back. */
  wind = 1;
  private winded = false;
  /** Crouched, and down on one knee, 0 to 1. */
  private low = 0;
  private kneel = 0;
  private lowFor = 0;
  /** A jump: knees bending for it (seconds left), then off the ground, climbing at `airVy`. */
  private load = 0;
  private air = false;
  private airT = 0;
  private airVy = 0;
  private grounded = 0;
  private jumpHeld = true;
  /** Rise and fall of a run: lowest over the planted foot, highest with both in the air. */
  private bob = 0;
  private bobV = 0;
  /** Seconds since a foot last landed, and between the last few landings. */
  private sinceStep = 0;
  private stepGap = 0.34;
  /** Knees giving as they land. */
  private readonly dip = new Give(2.2, 0.75);
  /** Squared up to someone close, 0 to 1. */
  private guard = 0;
  /** The trunk's bend forward and back, turn and sideways bend, and the hips' turn and tilt. */
  private readonly spine = { pitch: new Give(2.6, 0.85), turn: new Give(3.6, 0.85), roll: new Give(2.8, 0.9) };
  private readonly hips = { turn: new Give(4, 0.9), roll: new Give(4, 0.9) };
  /** Hands trailing the body they hang from (right, up, back), and the sway of the right and left elbow. */
  private readonly trail = { x: new Give(2.6, 0.85), y: new Give(3, 0.8), z: new Give(2.6, 0.85) };
  private readonly elbow = [new Give(2.5, 0.85), new Give(2.4, 0.85)];
  /** Arms swinging from the shoulders against the legs (forward is the right arm's), and bent up for a run, 0 to 1. */
  private readonly swing = new Give(5, 0.8);
  private running = 0;
  /** Arms thrown out into a swing, 0 to 1. */
  private thrown = 0;
  /** Weapon carried low because nobody is near, 0 to 1, and how long the hands have been still. */
  private ease = 0;
  private still = 0;
  /** Whoever lies within reach on the ground, the part of them the weapon is over, and the spot there. */
  private prey: Being | null = null;
  private lastFoe: Being | null = null;
  private preyPart: Part | null = null;
  private readonly spot = new THREE.Vector3();
  /** Standing over them, 0 to 1; the weapon's point turned down rather than swung, 0 to 1; seconds left of a swing. */
  private over = 0;
  private point = 0;
  private chop = 0;
  /** Seconds into a downward stab, or -1, and how far the body bows into it. */
  private plunge = -1;
  private bow = 0;
  private thrustHeld = false;
  /** The weapon stands in this wound: the body it is in, where and which way it went in, and how deep it is. */
  private stuck: { foe: Being; part: Part; at: THREE.Vector3; dir: THREE.Vector3; depth: number; out: number } | null = null;
  onPull: ((point: THREE.Vector3, dir: THREE.Vector3) => void) | null = null;
  /** The weapon is caught in what it hit, seconds left. */
  private bite = 0;
  /** Loosened by a blow, 0 to 1: muscles give way before they catch the body again. */
  private shock = 0;
  /** Damage to the left and right leg, 0 to 1. */
  readonly lame = [0, 0];
  /** The last blow taken: its push, where it landed, and how long ago. */
  private readonly blow = { push: new THREE.Vector3(), part: null as Part | null, at: new THREE.Vector3(), age: 9 };
  /**
   * How this one dies. `reel` counts down while they are still on their feet; then `t` runs as the body goes down:
   * onto the knees, back onto the seat, or over like a felled tree.
   */
  private readonly end = { reel: 0, reelFor: 1, t: 0, way: 'knees' as 'knees' | 'seat' | 'felled' | 'limp', dir: new THREE.Vector3(), lean: 0, sunk: false };
  /** The movement under way on or near the ground: getting up, or sinking down to die. `from` is how the body lay when it began. */
  private act: {
    move: Move; t: number; rate: number; lead: -1 | 1; at: THREE.Vector3; last: THREE.Vector3; q: THREE.Quaternion;
    from: { hips: THREE.Vector3; q: THREE.Quaternion[]; feet: THREE.Vector3[]; hand: THREE.Vector3; grip: THREE.Vector3; blade: THREE.Vector3 };
  } | null = null;
  private readonly now = newPose();
  /** The free hand on the ground, a knee or a wound: where, and how firmly, 0 to 1. */
  private readonly propAt = new THREE.Vector3();
  private prop = 0;
  /** Which way the player looks. Getting up they may face elsewhere for a while. */
  readonly qView = new THREE.Quaternion();
  private viewYaw = 0;
  private viewFree = false;
  private breath = Math.random() * 6;
  private effort = 0;
  /** Small nod of the head on each footfall: angle and speed. */
  private nod = 0;
  private nodVel = 0;
  /** Where the eyes rest for now: how much on the enemy's weapon, plus a small offset. */
  private readonly glance = { t: 0, weapon: 0, yaw: 0, pitch: 0 };
  private readonly carry = new THREE.Vector3();
  private lookYaw = 0;
  private lookPitch = 0;
  /** Damage to the right and left arm, 0 to 1. */
  readonly armHurt = [0, 0];
  /** The arms hang from their joints, no longer reaching for the weapon. */
  private armsLoose = false;
  /** Colliders with how they behave on their feet, getting up, and lying down. */
  private readonly contacts: { c: RAPIER.Collider; up: number; rise: number; down: number }[] = [];
  private contactMode = -1;
  private contactDown = 0;
  private readonly neckJoint: RAPIER.ImpulseJoint;
  /** Left and right knee; right and left elbow, once the arms hang from their joints. */
  private readonly knees: RAPIER.ImpulseJoint[] = [];
  private readonly elbows: (RAPIER.ImpulseJoint | null)[] = [null, null];
  /** Limbs cut off: right and left arm, left and right leg. `stump` is how far past the elbow or knee each was cut. */
  readonly lostArm = [false, false];
  readonly lostLeg = [false, false];
  private readonly stump = { arm: [0, 0], leg: [0, 0] };
  /** How deep each limb has been cut into so far. */
  private readonly hacked: Partial<Record<string, number>> = {};
  /** The feet they still stand on. */
  private footing = [0, 1];
  private readonly objects: THREE.Object3D[] = [];
  private readonly colliderHandles: number[] = [];
  private readonly bodyGroups: number;
  private readonly weaponGroups: number;
  /** Whose dropped weapon they are stooping for, and for how long. */
  private fetch: { from: Fighter; t: number } | null = null;
  /** How far down to it they are, 0 to 1. */
  private stoop = 0;
  /** Seconds for which the weapon in hand still passes clear of bodies, while it is swapped and lifted out. */
  private clear = 0;
  onTake: ((from: Fighter) => void) | null = null;
  private readonly ray: RAPIER.Ray;
  /** Rigged 3D model driven by the ragdoll. */
  private readonly rig: KnightRig;
  private readonly rigPose: RigPose = restPose();
  /** Shoulder, elbow and wrist of the right and left arm. */
  private readonly armPose: [ArmPose, ArmPose] = this.rigPose.arms;
  private readonly fists: THREE.Group[] = [];
  /** How far each palm leans along the grip. */
  private readonly palmLean = [0, 0];
  private readonly stains = new Stains(BODY_STAINS);
  private weaponStains = new Stains(WEAPON_STAINS);
  /** Fresh blood on the weapon that has yet to drip off, 0 to 1. */
  weaponWet = 0;

  constructor(
    world: RAPIER.World,
    scene: THREE.Scene,
    registry: Map<number, ColliderInfo>,
    slot: number,
    loadout: Loadout,
    spawn: THREE.Vector3,
    yaw: number,
    isPlayer = false,
  ) {
    this.world = world;
    this.scene = scene;
    this.registry = registry;
    this.slot = slot;
    this.loadout = loadout;
    this.isPlayer = isPlayer;
    this.name = loadout.name;
    this.hp = this.maxHp = loadout.hp;
    this.height = loadout.height ?? 1;
    this.weight = loadout.weight ?? 1;
    this.yaw = yaw;
    this.qYaw.setFromAxisAngle(UP, yaw);
    this.qView.copy(this.qYaw);
    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

    // Own body and own weapon never collide with each other.
    const bodyBit = 1 << (1 + 2 * slot);
    const weaponBit = 1 << (2 + 2 * slot);
    const filter = ALL & ~(bodyBit | weaponBit);
    this.bodyGroups = groups(bodyBit, filter);
    this.weaponGroups = groups(weaponBit, filter);
    // Legs ignore the ground while standing (the hover spring carries the body); a body lying down cannot pass through itself.
    const standing = groups(bodyBit, filter & ~(GROUND_BIT | WALL_BIT)), lying = groups(bodyBit, filter | bodyBit);
    // Arms holding a weapon can be struck, but do not snag on anything else.
    const holding = groups(bodyBit, WEAPON_BITS & ~weaponBit);

    const A = loadout.armor;
    const hScale = this.height;
    const wScale = this.weight;
    const base = new THREE.Vector3(spawn.x, PELVIS_Y * hScale, spawn.z);
    const P = {} as Record<PartName, Part>;
    const C = RAPIER.ColliderDesc;
    // Hitboxes follow the visible model: lengths scale with height, thickness with bulk (see KnightRig).
    const bulk = Math.sqrt(wScale);
    const box = (x: number, y: number, z: number) => C.cuboid(x * bulk, y * hScale, z * bulk);
    /** Capsule whose total length scales with height and radius with bulk. */
    const capsule = (halfH: number, r: number) => C.capsule(Math.max(0.01, (halfH + r) * hScale - r * bulk), r * bulk);

    const mk = (name: PartName, rel: [number, number, number], cols: RAPIER.ColliderDesc[], armor: ArmorTier, dmgMul: number) => {
      const pos = new THREE.Vector3(rel[0] * hScale, rel[1] * hScale, rel[2] * hScale).applyQuaternion(this.qYaw).add(base);
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(pos.x, pos.y, pos.z)
          .setRotation(this.qYaw)
          .setLinearDamping(0.05)
          .setAngularDamping(0.5),
      );
      const part: Part = { name, body, group: new THREE.Group(), armor, dmgMul, prevP: pos.clone(), prevQ: this.qYaw.clone() };
      for (const cd of cols) {
        const c = world.createCollider(cd.setFriction(0.8).setRestitution(0.02).setCollisionGroups(this.bodyGroups), body);
        registry.set(c.handle, { kind: 'part', fighter: this, part });
        this.colliderHandles.push(c.handle);
        const arm = name.startsWith('upper') || name.startsWith('fore'), leg = /^(thigh|shin|foot)/.test(name);
        this.contacts.push({ c, up: arm ? holding : leg ? standing : this.bodyGroups, rise: arm ? holding : this.bodyGroups, down: arm ? 0 : lying });
        this.contactDown = lying;
      }
      part.group.position.copy(pos);
      part.group.quaternion.copy(this.qYaw);
      this.addObject(part.group);
      P[name] = part;
      this.partList.push(part);
      return part;
    };

    // Positions are relative to the pelvis (see layout.ts).
    const pelvis = mk('pelvis', [0, 0, 0], [box(0.16, 0.085, 0.11).setMass(12 * wScale)], A.torso >= 2 ? 2 : A.torso, 0.9);
    const torso = mk('torso', [0, TORSO_Y - PELVIS_Y, 0], [capsule(0.1, 0.16).setMass(26 * wScale)], A.torso, 1);
    const head = mk('head', [0, HEAD_Y - PELVIS_Y, 0], [C.ball(0.125 * hScale).setMass(5 * wScale)], A.head, 1.8);
    const legParts = (side: -1 | 1) => {
      const thigh = mk(side < 0 ? 'thighL' : 'thighR', [side * HIP_X, THIGH_Y - PELVIS_Y, 0], [capsule(0.11, 0.08).setMass(8 * wScale)], A.legs, 0.55);
      const shin = mk(
        side < 0 ? 'shinL' : 'shinR',
        [side * HIP_X, SHIN_Y - PELVIS_Y, 0],
        [capsule(0.125, 0.055).setMass(3.2 * wScale)],
        A.legs,
        0.4,
      );
      const foot = mk(
        side < 0 ? 'footL' : 'footR',
        [side * HIP_X, SHIN_Y + ANKLE - PELVIS_Y, 0],
        [box(0.045, 0.03, 0.125).setTranslation(0, (SOLE + 0.03 - ANKLE) * hScale, -0.06 * hScale).setMass(1 * wScale)],
        A.legs,
        0.3,
      );
      return [thigh, shin, foot] as const;
    };
    const [thighL, shinL, footL] = legParts(-1);
    const [thighR, shinR, footR] = legParts(1);
    for (const side of [-1, 1] as const) {
      const x = side * SHOULDER_X, y = TORSO_Y + SHOULDER_Y - PELVIS_Y, tag = side < 0 ? 'L' : 'R';
      const arms = [
        mk(`upper${tag}`, [x, y - UPPER_ARM / 2, 0], [capsule(UPPER_ARM / 2 - 0.045, 0.045).setMass(2.2 * wScale)], A.torso, 0.45),
        // The forearm and the fist on the end of it.
        mk(`fore${tag}`, [x, y - UPPER_ARM - FOREARM / 2, 0], [capsule(0.167, 0.04).setTranslation(0, -0.065 * hScale, 0).setMass(1.8 * wScale)], A.torso, 0.35),
      ];
      for (const a of arms) a.body.setGravityScale(0, false);
    }
    this.parts = P;
    this.setContact(0);

    // Joints (anchors are in each body's local frame).
    const J = RAPIER.JointData;
    const at = (x: number, y: number) => ({ x: x * hScale, y: y * hScale, z: 0 });
    const waist = world.createImpulseJoint(J.spherical(at(0, WAIST), at(0, TORSO_BOTTOM)), pelvis.body, torso.body, true);
    this.neckJoint = world.createImpulseJoint(J.spherical(at(0, TORSO_TOP), at(0, HEAD_BOTTOM)), torso.body, head.body, true);
    const joined = [waist, this.neckJoint];
    for (const [s, thigh, shin, foot] of [[-1, thighL, shinL, footL], [1, thighR, shinR, footR]] as const) {
      const hip = world.createImpulseJoint(J.spherical(at(s * HIP_X, HIP_Y), at(0, THIGH_HALF)), pelvis.body, thigh.body, true);
      const knee = world.createImpulseJoint(
        J.revolute(at(0, -THIGH_HALF), at(0, KNEE), { x: 1, y: 0, z: 0 }),
        thigh.body,
        shin.body,
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      knee.setLimits(-2.4, 0.1);
      const ankle = world.createImpulseJoint(J.spherical(at(0, ANKLE), at(0, 0)), shin.body, foot.body, true);
      this.knees.push(knee);
      joined.push(hip, knee, ankle);
    }
    for (const j of joined) j.setContactsEnabled(false);

    // Arms are visual only: two-bone IK from the shoulders to the grip.
    this.rig = new KnightRig({
      cloth: loadout.cloth,
      trim: loadout.trim,
      scabbard: loadout.weapon.id === 'longsword',
      skin: loadout.skin,
      hair: loadout.hair,
      hairStyle: loadout.hairStyle,
      beard: loadout.beard,
      warriorBand: loadout.warriorBand,
      height: hScale,
      weight: wScale,
      armor: A,
    });
    this.addObject(this.rig.root);
    // Fists that close round the weapon's grip.
    for (const side of [1, -1] as const) {
      const fist = fighterHand(side, A.torso, loadout.skin);
      fist.scale.setScalar(hScale);
      fist.userData.arm = side > 0 ? 'R' : 'L';
      this.addObject(fist);
      this.fists.push(fist);
    }

    // Weapon: a free rigid body pulled toward the hands by capped forces.
    const def = loadout.weapon;
    this.computeAim();
    this.edge.copy(UP).addScaledVector(this.bladeDirW, -this.bladeDirW.y);
    if (this.edge.lengthSq() < 1e-6) this.edge.copy(X_AXIS).applyQuaternion(this.qYaw);
    this.edge.normalize();
    this.prevBladeDir.copy(this.bladeDirW);
    this.prevHandW.copy(this.handTargetW);
    const q0 = this.weaponTargetQuat(new THREE.Quaternion());
    const h = this.handTargetW;
    const wbody = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(h.x, h.y, h.z)
        .setRotation(q0)
        .setCcdEnabled(true)
        .setLinearDamping(0.2)
        .setAngularDamping(0.6),
    );
    for (const wp of def.parts) {
      const cd = wp.shape === 'box'
        ? C.cuboid(wp.size[0], wp.size[1], wp.size[2])
        : wp.shape === 'cyl'
          ? C.cylinder(wp.size[1], wp.size[0])
          : C.ball(wp.size[0]);
      cd.setTranslation(0, wp.y, 0)
        .setMass(wp.mass)
        .setFriction(0.4)
        .setRestitution(0.15)
        .setCollisionGroups(this.weaponGroups)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      const c = world.createCollider(cd, wbody);
      registry.set(c.handle, { kind: 'weapon', fighter: this, wpart: wp });
      this.colliderHandles.push(c.handle);
    }
    const wmesh = def.build();
    wmesh.position.copy(h);
    wmesh.quaternion.copy(q0);
    this.addObject(wmesh);
    this.stains.cover(...this.objects.filter((o) => o !== wmesh));
    this.weaponStains.cover(wmesh);
    this.weapon = {
      def,
      body: wbody,
      mesh: wmesh,
      held: true,
      startP: h.clone(),
      startQ: q0.clone(),
      prevP: h.clone(),
      prevQ: q0.clone(),
      tipSpeed: 0,
    };
    this.sync();
  }

  // ---------------------------------------------------------------- queries

  /** Pelvis and torso positions as drawn (interpolated), so the camera moves with the visible body. */
  pelvisPos(out: THREE.Vector3) { return out.copy(this.parts.pelvis.group.position); }
  headPos(out: THREE.Vector3) { return tv(this.parts.head.body.translation(), out); }
  torsoPos(out: THREE.Vector3) { return out.copy(this.parts.torso.group.position); }

  setFirstPerson(on: boolean) {
    this.rig.setFirstPerson(on);
    this.parts.head.group.visible = !on;
  }

  /** The middle of the weapon's grip. */
  gripPos(out: THREE.Vector3) { return this.weaponToWorld(out.set(0, this.weapon.def.mainHandY, 0), out); }

  /** Metres along the ground to the grip of a dead fighter's weapon; infinite if it cannot be taken. */
  toWeaponOf(other: Being) {
    if (other.beast || !other.dead || other.weapon.held || !this.weapon.held || this.state !== 'standing' || this.fetch) return Infinity;
    const a = this.parts.pelvis.body.translation(), g = other.gripPos(tA);
    return Math.hypot(a.x - g.x, a.z - g.z);
  }

  /** Go down to a dead fighter's weapon, leave their own there and come up with it. */
  takeWeapon(from: Fighter) {
    if (this.toWeaponOf(from) > 2.5) return;
    this.fetch = { from, t: 0 };
    // Nobody kicks it away meanwhile.
    const b = from.weapon.body;
    for (let k = 0; k < b.numColliders(); k++) b.collider(k).setCollisionGroups(groups(1 << (2 + 2 * from.slot), GROUND_BIT | WALL_BIT));
  }

  private updateFetch(dt: number) {
    const f = this.fetch, i = this.input;
    this.stoop += ((f ? 1 : 0) - this.stoop) * expDamp(f ? 7 : 5, dt);
    if (this.clear > 0 && !f && (this.clear -= dt) <= 0) this.setClear(false);
    if (!f) return;
    if (this.clear <= 0) this.setClear(true);
    this.clear = 0.6;
    f.t += dt;
    const grip = f.from.gripPos(tA), me = this.parts.pelvis.body.translation();
    const way = tB.set(grip.x - me.x, 0, grip.z - me.z), d = way.length();
    if (this.dead || this.state !== 'standing' || f.t > 3 || d > 3) {
      this.fetch = null;
      return;
    }
    way.divideScalar(d || 1).applyQuaternion(tQ.copy(this.qYaw).invert());
    const walk = clamp((d - 0.42) * 4, 0, 1);
    i.moveX = walk < 0.15 ? 0 : way.x * walk;
    i.moveZ = walk < 0.15 ? 0 : -way.z * walk;
    i.sprint = i.thrust = i.jump = i.swing = false;
    i.crouch = d < 0.8;
    const reach = this.gripPos(tB).sub(grip), hand = reach.length();
    // Caught under the body or a little too far: drawn out toward the hand.
    if (this.low > 0.85 && f.t > 0.9 && d < 0.9) f.from.weapon.body.setLinvel(clampLength(reach.multiplyScalar(7), 1.6), true);
    if (d < 0.75 && this.low > 0.85 && (hand < 0.14 || f.t > 2.4)) {
      this.swapWeapons(f.from);
      this.fetch = null;
      this.onTake?.(f.from);
    }
  }

  /** The spot on someone lying down that the weapon is over. */
  get overSpot(): THREE.Vector3 { return this.spot; }
  /** 0 on guard, 1 standing over someone on the ground. */
  get overFoe() { return this.over; }
  /** Driving the weapon down into someone on the ground. */
  get plunging() { return this.plunge >= LIFT; }
  /** Someone alive lies within reach of a downward blow, and none is under way. */
  get canFinish() { return !!this.prey && !this.prey.dead && this.over > 0.4 && this.plunge < 0; }
  /** On the ground or barely off it. */
  get lowDown() {
    return (this.dead || this.state !== 'standing') && this.parts.pelvis.body.translation().y < 0.58 * this.height && this.parts.torso.body.translation().y < 0.8 * this.height;
  }

  /** That fighter is about to be taken out of the world. */
  forget(other: Being) {
    if (this.stuck?.foe === other) this.stuck = null;
    if (this.prey === other) this.prey = this.preyPart = null;
    if (this.lastFoe === other) this.lastFoe = null;
  }

  /** Someone on the ground within reach: turn the weapon down on them, choose the spot, and time the blow. */
  private updateOver(dt: number, target: Being | null, swept: number) {
    const i = this.input, id = this.weapon.def.id, me = this.parts.pelvis.body.translation();
    const pressed = i.thrust && !this.thrustHeld;
    this.thrustHeld = i.thrust;
    const fit = this.isPlayer && !this.dead && this.state === 'standing' && this.weapon.held && !this.fetch && !this.air && this.load <= 0;
    if (target && !(this.lastFoe?.dead && this.distanceTo(this.lastFoe) < 2.5)) this.lastFoe = target;
    let prey = fit && target?.lowDown ? target : null;
    // The fallen can be struck again, as long as nobody else is near.
    if (fit && !prey && this.lastFoe?.dead && this.lastFoe.lowDown && (i.thrust || this.plunge >= 0 || this.stuck) && (!target || this.distanceTo(target) > 3.2)) prey = this.lastFoe;
    if (prey) {
      const P = prey.parts, along = sA.set(this.hand.x * 0.9, 0, -(this.hand.y + 0.1) * 1.1).applyQuaternion(this.qYaw);
      const t = P.torso.body.translation(), p = P.pelvis.body.translation();
      const base = Math.hypot(t.x - me.x, t.z - me.z) < DOWN_REACH[id] - 0.05 ? t : p;
      // The hand points out the part: further up for what lies further off, left and right for the sides.
      let best: Part | null = null, score = Infinity;
      if (prey !== this.prey) this.preyPart = null;
      if (this.plunge >= 0 && this.preyPart) best = this.preyPart;
      else for (const part of [P.torso, P.pelvis, P.head, P.thighL, P.thighR, P.shinL, P.shinR]) {
        if ((part === P.head && prey.decapitated) || (part === P.shinL && prey.lostLeg[0]) || (part === P.shinR && prey.lostLeg[1])) continue;
        const q = part.body.translation();
        const s = Math.hypot(q.x - base.x - along.x, q.z - base.z - along.z) - (part === P.torso ? 0.06 : 0) - (part === this.preyPart ? 0.08 : 0);
        if (s < score) [best, score] = [part, s];
      }
      const at = tv(best!.body.translation(), sB);
      if (!this.preyPart || this.over < 0.05) this.spot.copy(at);
      else this.spot.lerp(at, expDamp(this.plunge >= 0 ? 30 : 12, dt));
      this.preyPart = best;
      if (Math.hypot(this.spot.x - me.x, this.spot.z - me.z) > DOWN_REACH[id] + (this.over > 0.3 ? 0.2 : 0)) prey = null;
    }
    this.prey = prey;
    this.over += ((prey ? 1 : 0) - this.over) * expDamp(prey ? 9 : 7, dt);

    if (pressed && prey && this.plunge < 0) this.plunge = 0;
    else if (this.plunge >= 0) {
      this.plunge += dt;
      // Once begun it goes through, and then stays in until the button is let go.
      if (!fit || (!prey && !this.stuck) || (this.plunge > LIFT + 0.34 && !i.thrust)) this.plunge = -1;
    }
    // A quick sweep of the hand is a blow at them, not a change of mind about where to put the point.
    this.chop = this.plunge >= 0 ? 0 : swept > 2.8 ? 0.45 : Math.max(0, this.chop - dt);
    this.point += ((this.chop > 0 ? 0 : 1) - this.point) * expDamp(this.chop > 0 ? 16 : 7, dt);
    const low = clamp(0.3 - this.hand.y, 0, 1);
    const bow = this.over * (this.plunge >= LIFT ? 1 : this.plunge >= 0 ? -0.15 : lerp(low * 0.75, 0.2, this.point));
    this.bow += (bow - this.bow) * expDamp(this.plunge >= LIFT ? 15 : 8, dt);

    const s = this.stuck;
    if (!s) return;
    if (this.clear <= 0) this.setClear(true);
    this.clear = 0.3;
    if (this.plunge >= 0) {
      s.depth = Math.min(this.weapon.def.id === 'spear' ? 0.2 : 0.17, s.depth + 1.5 * dt);
      s.foe.pin();
      return;
    }
    // Drawn out the way it went in.
    s.out += dt;
    s.depth -= 1.9 * dt;
    if (s.depth > -0.12 && s.out < 0.5 && fit) return;
    this.stuck = null;
  }

  /** Held to the ground by what stands in them. */
  pin() {
    if (!this.dead && this.state === 'down') this.downTimer = Math.max(this.downTimer, 0.45);
  }

  /** The point goes in and stays in until it is drawn out again. */
  runThrough(foe: Being, part: Part, point: THREE.Vector3) {
    if (this.stuck || !this.plunging) return;
    const q = tq(part.body.rotation(), new THREE.Quaternion()).invert();
    this.stuck = {
      foe, part, depth: 0.02, out: 0, at: point.clone().sub(part.body.translation() as THREE.Vector3Like).applyQuaternion(q),
      dir: this.weaponAxis(1, new THREE.Vector3()),
    };
    this.bite = 0;
  }

  /** The weapon's aim while standing over someone: point down over them, lifted, then driven in with the weight of the body. */
  private aimDown() {
    const def = this.weapon.def, chop = this.over * (1 - this.point), low = soften(clamp((0.3 - this.hand.y) / 0.5, 0, 1));
    if (chop > 0.01 && low > 0) { // swings come down to where they lie instead of passing overhead
      const d = this.bladeDirW, end = def.hasPoint ? def.tipY * 0.9 : 0.47;
      this.handTargetW.y -= chop * low * (def.hasPoint ? 0.16 : 0.36);
      const y = clamp((this.spot.y - this.handTargetW.y) / end, -0.92, 0), flat = Math.sqrt(1 - y * y) / (Math.hypot(d.x, d.z) || 1);
      d.lerp(fA.set(d.x * flat, y, d.z * flat), chop * low).normalize();
      if (def.id !== 'longsword') { // only the head of these does any harm, so bring it over them
        const fwd = fA.set(0, 0, -1).applyQuaternion(this.qYaw);
        const off = fB.subVectors(this.spot, this.handTargetW).dot(fwd) - d.dot(fwd) * end;
        this.handTargetW.addScaledVector(fwd, clamp(off, -0.35, 0.12) * chop * low);
      }
    }
    const k = soften(clamp(this.over * this.point, 0, 1));
    if (k < 0.002) return;
    const side = this.lostArm[0] ? -1 : 1, up = this.plunge < 0 ? 0 : soften(clamp(this.plunge / (LIFT * 0.75), 0, 1)), drive = this.plunge >= LIFT;
    const from = fA, dir = fB, at = fC;
    if (this.stuck) {
      const s = this.stuck;
      dir.copy(s.dir);
      at.copy(s.at).applyQuaternion(tq(s.part.body.rotation(), qA)).add(s.part.body.translation() as THREE.Vector3Like).addScaledVector(dir, s.depth - def.tipY);
      if (s.depth < 0 && this.onPull && s.out < 9) {
        this.onPull(from.copy(at).addScaledVector(dir, def.tipY), dir);
        s.out += 9;
      }
    } else if (def.hasPoint) {
      // Held on the line from high in front of the chest to the mark.
      if (def.id === 'spear') from.set(0.33 * side, lerp(-0.2, 0.02, up), -0.16);
      else from.set(0.05 * side, lerp(-0.3, -0.1, up), -0.38);
      from.applyQuaternion(this.qYaw).add(this.shoulderW);
      dir.subVectors(this.spot, from).normalize();
      at.copy(this.spot).addScaledVector(dir, -(def.tipY + (drive ? -0.16 : lerp(0.2, 0.33, up))));
    } else {
      const head = 0.47;
      from.set(0.08 * side, -0.5, -0.42).applyQuaternion(this.qYaw).add(this.shoulderW);
      dir.subVectors(this.spot, from).normalize();
      at.copy(this.spot).addScaledVector(dir, -(head + (drive ? -0.05 : 0.26)));
      if (up > 0 && !drive) { // up over the shoulder, to come down head first
        at.lerp(from.set(0.12 * side, 0.2, -0.24).applyQuaternion(this.qYaw).add(this.shoulderW), up);
        dir.lerp(from.set(0.1 * side, 1, 0.12).applyQuaternion(this.qYaw), up).normalize();
      }
    }
    this.handTargetW.lerp(at, k);
    this.bladeDirW.lerp(dir, k).normalize();
  }

  private setClear(on: boolean) {
    const b = this.weapon.body;
    for (let k = 0; k < b.numColliders(); k++) b.collider(k).setCollisionGroups(on ? 0 : this.weaponGroups);
  }

  /** Trade weapons with a dead fighter: theirs into the hand, blood and all, and the old one left lying. */
  private swapWeapons(from: Fighter) {
    const give = (a: Fighter, b: Fighter) => {
      const w = a.weapon;
      a.objects.splice(a.objects.indexOf(w.mesh), 1);
      b.objects.push(w.mesh);
      for (let k = 0; k < w.body.numColliders(); k++) {
        const c = w.body.collider(k), info = this.registry.get(c.handle);
        c.setCollisionGroups(b.weaponGroups);
        a.colliderHandles.splice(a.colliderHandles.indexOf(c.handle), 1);
        b.colliderHandles.push(c.handle);
        if (info?.kind === 'weapon') this.registry.set(c.handle, { ...info, fighter: b });
      }
      return w;
    };
    const old = give(this, from), found = give(from, this);
    this.weapon = found;
    from.weapon = old;
    [this.weaponStains, from.weaponStains] = [from.weaponStains, this.weaponStains];
    this.loadout.weapon = found.def;
    from.loadout.weapon = old.def;
    this.setClear(true);
    found.held = true;
    old.held = false;
    found.body.setAngularDamping(0.6);
    old.body.setAngularDamping(1);
    old.body.setLinvel(clampLength(tv(old.body.linvel(), tA), 1), true);
    found.body.wakeUp();
    this.bite = 0;
  }

  distanceTo(other: Being) {
    const a = this.parts.pelvis.body.translation();
    const b = other.parts.pelvis.body.translation();
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  weaponTip(out: THREE.Vector3) {
    const rb = this.weapon.body;
    return out.set(0, this.weapon.def.tipY, 0).applyQuaternion(tq(rb.rotation(), qC)).add(rb.translation() as THREE.Vector3Like);
  }

  /** World point -> this fighter's guard-plane frame (x right, y up, -z forward), relative to the shoulders. */
  toAimLocal(p: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p).sub(this.shoulderW).applyQuaternion(qC.copy(this.qYaw).invert());
  }

  /** World point -> weapon local coordinates. */
  weaponLocal(p: THREE.Vector3, out: THREE.Vector3) {
    const rb = this.weapon.body;
    return out.copy(p).sub(tv(rb.translation(), sF)).applyQuaternion(tq(rb.rotation(), qC).invert());
  }

  weaponAxis(axis: 0 | 1 | 2, out: THREE.Vector3) {
    return out.set(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0).applyQuaternion(tq(this.weapon.body.rotation(), qC));
  }

  weaponToWorld(local: THREE.Vector3, out: THREE.Vector3) {
    const rb = this.weapon.body;
    return out.copy(local).applyQuaternion(tq(rb.rotation(), qC)).add(rb.translation() as THREE.Vector3Like);
  }

  /** Velocity of a weapon point just before this physics step (pre-impact). */
  weaponPointVelocity(p: THREE.Vector3, dt: number, out: THREE.Vector3) {
    const w = this.weapon;
    const local = this.weaponLocal(p, new THREE.Vector3());
    const a = local.clone().applyQuaternion(w.startQ).add(w.startP);
    const b = local.applyQuaternion(w.prevQ).add(w.prevP);
    return out.copy(a).sub(b).divideScalar(dt);
  }

  neckPoint(out: THREE.Vector3, dirOut: THREE.Vector3) {
    const t = this.parts.torso.body;
    const q = tq(t.rotation(), qC);
    dirOut.copy(UP).applyQuaternion(q);
    return out.set(0, TORSO_TOP * this.height, 0).applyQuaternion(q).add(t.translation() as THREE.Vector3Like);
  }

  get statusText() {
    if (this.dead) return 'DEAD';
    if (this.state === 'down') return this.consc < 50 ? 'KNOCKED OUT' : 'DOWN';
    if (this.state === 'rising') return 'GETTING UP';
    if (this.bleed > 1.2) return 'BLEEDING';
    if (this.strength < 0.7) return 'STAGGERED';
    return '';
  }

  // ---------------------------------------------------------------- simulation

  /** Note where everything is before the step, for interpolation and for how fast things were going at impact. */
  private remember(dt: number) {
    const w = this.weapon;
    for (const p of this.partList) {
      tv(p.body.translation(), p.prevP);
      tq(p.body.rotation(), p.prevQ);
    }
    w.prevP.copy(w.startP);
    w.prevQ.copy(w.startQ);
    tv(w.body.translation(), w.startP);
    tq(w.body.rotation(), w.startQ);
    const tipL = sA.set(0, w.def.tipY, 0);
    const t1 = sB.copy(tipL).applyQuaternion(w.startQ).add(w.startP);
    const t0 = sC.copy(tipL).applyQuaternion(w.prevQ).add(w.prevP);
    w.tipSpeed = t1.distanceTo(t0) / dt;
    tv(this.parts.pelvis.body.linvel(), this.pelvisVelPre);
  }

  /** Turn to the opponent, or to what they are picking up. */
  private face(dt: number, target: Being | null) {
    if (target || this.fetch || this.prey) {
      const me = this.parts.pelvis.body.translation();
      const tp = this.fetch ? this.fetch.from.gripPos(tA) : this.prey ? this.spot : target!.parts.pelvis.body.translation();
      const dx = tp.x - me.x, dz = tp.z - me.z;
      if (dx * dx + dz * dz > 0.01) {
        const desired = Math.atan2(-dx, -dz);
        let diff = desired - this.yaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        // The head has already turned; the body follows and settles.
        const most = 4.4 * (0.25 + 0.75 * this.strength);
        this.yawVel += (clamp(diff * 8, -most, most) - this.yawVel) * expDamp(12, dt);
      }
    } else this.yawVel *= 1 - expDamp(8, dt);
    this.yaw += this.yawVel * dt;
    this.qYaw.setFromAxisAngle(UP, this.yaw);
  }

  /** Called before every physics step: muscles, balance and weapon control. */
  preStep(dt: number, target: Being | null) {
    const w = this.weapon;
    this.remember(dt);

    this.updateState(dt);
    this.blow.age += dt;
    if (this.dead) this.updateDying(dt);
    this.tendWound(dt);
    this.limitNeck();
    if (this.state === 'down') this.slack(dt);
    // The ankle of a leg that lies on the ground still only bends so far.
    if (!this.dead || this.end.t < 4) this.lostLeg.forEach((gone, i) => {
      if (gone) this.bend(i ? this.parts.shinR.body : this.parts.shinL.body, i ? this.parts.footR.body : this.parts.footL.body, 0.2, 0.03, -0.45, 0, 12, 5, ANKLE_LO, ANKLE_HI, dt);
    });
    this.updateView(dt, target);
    if (this.act) return this.perform(dt, target);
    if (this.dead && this.end.reel <= 0) return;
    this.clutch(dt);
    const s = this.strength;
    const L = this.loadout.strength;

    this.updateFetch(dt);
    this.face(dt, target);

    const swept = Math.hypot(this.input.handX - this.hand.x, this.input.handY - this.hand.y) * 28;
    this.hand.x += (this.input.handX - this.hand.x) * expDamp(28, dt);
    this.hand.y += (this.input.handY - this.hand.y) * expDamp(28, dt);
    // Drawn back a hand's breadth, then driven in with the whole body.
    this.updateOver(dt, target, swept);
    const stab = this.input.thrust && this.plunge < 0 && !this.stuck && this.over < 0.5;
    this.stabT = stab ? this.stabT + dt : 0;
    this.thrustAmt += ((stab ? (this.stabT < 0.1 ? -0.45 : 1) : 0) - this.thrustAmt) * expDamp(stab ? 20 : 7, dt);

    this.twist += (this.hand.x - this.twist) * expDamp(15, dt);
    this.thrown += (clamp((swept - 1.2) / 3.5, 0, 1) - this.thrown) * expDamp(swept > 2 ? 16 : 5, dt);
    this.still = this.fetch ? 1 : swept > 0.8 || this.thrustAmt > 0.1 ? 0 : this.still + dt;
    this.bite = Math.max(0, this.bite - dt);
    const alone = !target || !!this.fetch || this.distanceTo(target) > 4.2;
    this.ease += ((alone && this.still > 0.7 && this.state === 'standing' && !this.dead ? 1 : 0) - this.ease) * expDamp(alone && this.still > 0.7 ? 2.5 : 8, dt);
    this.shock = Math.max(0, this.shock - 2.2 * dt);
    /** Strength of the upper body and of the legs' push, less whatever the last blow knocked out of them. */
    const m = s * (1 - 0.65 * this.shock);
    const worn = 1 - clamp(this.hp / this.maxHp, 0, 1), limp = Math.max(this.lame[0], this.lame[1]);
    // Out of breath after hard work, and when hurt.
    const running = this.sprinting && this.pelvisVelPre.length() > 2;
    this.wind = clamp(this.wind + (running ? -1 / 8 : 0.09 + 0.05 * this.low + 0.2 * this.kneel) * dt, 0, 1);
    if (this.wind <= 0) this.winded = true;
    else if (this.wind > 0.3) this.winded = false;
    const toil = clamp((running ? 0.7 : 0) + (1 - this.wind) * 0.5 + swept * 0.07 + worn * 0.4, 0, 1);
    this.effort += (toil - this.effort) * expDamp(toil > this.effort ? 0.35 : 0.12, dt);
    this.breath += dt * (1.7 + 3 * this.effort);
    const breath = Math.sin(this.breath) * (0.012 + 0.024 * this.effort);

    // Upper body floats on "muscle" while conscious; full gravity when limp.
    const gs = this.air ? 1 : 1 - 0.88 * s;
    this.parts.torso.body.setGravityScale(gs, true);
    if (!this.decapitated) this.parts.head.body.setGravityScale(gs, true);

    if (s > 0.02) {
      const pel = this.parts.pelvis.body;
      const pp = pel.translation();
      this.ray.origin = { x: pp.x, y: pp.y, z: pp.z };
      const hit = this.world.castRay(this.ray, 2, true, undefined, RAY_GROUND);
      const v = tv(pel.linvel(), sA);
      v.x -= this.shiftVel.x; // the sway of the hips is not travel
      v.z -= this.shiftVel.y;
      let dvy = 0;
      const amtWalk = clamp(Math.hypot(v.x, v.z) / 2.6, 0, 1);
      const ground = hit ? pp.y - hit.timeOfImpact : 0;
      this.leap(dt, s, limp, pp.y - ground, v, ground);
      const sit = !!this.input.crouch && this.state === 'standing' && !this.dead && this.footing.length === 2 && !this.air && this.load <= 0;
      this.low += ((sit ? 1 : 0) - this.low) * expDamp(8, dt);
      // Stay down without moving and they settle onto one knee.
      this.lowFor = sit && !this.input.moveX && !this.input.moveZ && Math.hypot(v.x, v.z) < 0.4 ? this.lowFor + dt : 0;
      this.kneel += ((this.lowFor > 0.35 ? 1 : 0) - this.kneel) * expDamp(this.lowFor > 0.35 ? 5 : 8, dt);
      this.stepFeet(dt, v, s, ground);
      // Hips sink as the feet spread and rise as they pass, which is what makes a walk bob.
      const spread = Math.max(0, ...this.footing.map((i) => this.feet[i]).map((f) => (f.t < 1 ? 0 : Math.hypot(f.p.x - pp.x, f.p.z - pp.z) - 0.09)));
      const legLen = 2 * THIGH_HALF + KNEE - ANKLE;
      const reachH = Math.sqrt(Math.max(0.3, (legLen * 1.0) ** 2 - (spread / this.height) ** 2)) + (ANKLE - SOLE) - HIP_Y + 0.012;
      const legs = this.footing.length, solo = legs === 1 ? this.footing[0] : -1;
      const only = legs < 2 ? solo : this.feet[0].t < 1 ? 1 : this.feet[1].t < 1 ? 0 : -1; // the foot carrying the body alone
      // On one leg every step is a hop; with none they stand on the stumps.
      const hop = solo >= 0 && this.feet[solo].t < 1 ? Math.sin(this.feet[solo].t * Math.PI) * 0.075 : 0;
      const near = target ? clamp((4.5 - this.distanceTo(target)) / 1.5, 0, 1) : 0;
      this.guard += (near - this.guard) * expDamp(4, dt);
      // Knees bend near an enemy, give under a thrust, and buckle on a wounded leg.
      const crouch = 0.04 * near * (1 - this.low) + 0.035 * this.thrustAmt + 0.15 * this.bow + 0.04 * this.shock + (only < 0 ? 0 : 0.05 * this.lame[only])
        + (this.dead ? 0.11 * (1 - this.end.reel / this.end.reelFor) : 0);
      // The body vaults over each planted leg: highest as the feet pass, lowest with both down.
      const pass = legs === 2 ? Math.max(...this.feet.map((f) => (f.t < 1 ? Math.sin(f.t * Math.PI) : 0))) : 0.6;
      const vault = (pass - 0.62) * 0.022 * amtWalk;
      const tall = legs
        ? Math.min(STAND_H + 0.02 * amtWalk * (1 - 0.6 * near), Math.max(reachH, STAND_H - 0.065)) + vault - crouch + hop - (solo >= 0 ? 0.03 : 0)
        : 2 * THIGH_HALF - HIP_Y + Math.max(...this.stump.leg) + 0.03 + 0.012 * Math.abs(Math.sin(this.clock * 6)) * amtWalk;
      const run = legs === 2 ? this.running : 0;
      if (run > 0) {
        // In time with the footfalls, and early by as much as the body lags behind its legs.
        const turn = Math.PI * 2, at = (Math.min(this.sinceStep / this.stepGap, 1.2) + RUN_LEAD) * turn;
        this.bob = -0.031 * run * Math.cos(at);
        this.bobV = 0.031 * run * Math.sin(at) * turn / this.stepGap;
      } else {
        this.bob *= 1 - expDamp(12, dt);
        this.bobV = 0;
      }
      const sunk = 0.2 * this.low + 0.15 * this.kneel + 0.17 * this.stoop * this.low + (this.load > 0 ? 0.12 : 0) + this.dip.to(0, dt);
      this.hover += (lerp(tall, STAND_H - 0.012, run) - sunk + breath * 0.1 - this.hover) * expDamp(20, dt);
      const hover = this.hover;
      const fwd = sC.set(this.feet[0].p.x - this.feet[1].p.x, 0, this.feet[0].p.z - this.feet[1].p.z).applyQuaternion(qA.copy(this.qYaw).invert());
      /** How far the left foot leads the right. */
      const stride = legs === 2 ? clamp(-fwd.z, -0.8, 0.8) : legs ? 0 : Math.sin(this.clock * 6) * 0.5 * amtWalk;
      const lifted = legs === 1 ? (solo ? 0.8 : -0.8) + 0.35 * Math.sin(this.clock * 3.1) : legs === 0 ? Math.sin(this.clock * 6) * amtWalk : this.feet[0].t < 1 ? Math.sin(this.feet[0].t * Math.PI) : this.feet[1].t < 1 ? -Math.sin(this.feet[1].t * Math.PI) : 0;
      const vLocal = sC.set(v.x, 0, v.z).applyQuaternion(qA);
      const leanF = clamp(-vLocal.z / 2.6, -1, 1.4), leanS = clamp(vLocal.x / 2.6, -1, 1);
      if (this.air) dvy = clamp(this.airVy - v.y, -240 * dt, 240 * dt);
      else if (hit && hit.timeOfImpact < 1.6) {
        const vyDes = clamp(((hover + this.bob) * this.height - hit.timeOfImpact) * 16 + this.bobV * this.height, -2.5, 3.0);
        const landing = this.airT > 0 && this.grounded < 0.4; // the legs brake the trunk as well as the hips
        const most = landing ? 110 : 60;
        dvy = clamp(vyDes - v.y, -60 * dt * s, most * dt * s);
        if (landing) for (const k of ['torso', 'head'] as const) {
          if (k === 'head' && this.decapitated) continue;
          const b = this.parts[k].body, lv = b.linvel();
          b.setLinvel({ x: lv.x, y: lv.y + clamp(vyDes - lv.y, 0, 70 * dt * s), z: lv.z }, true);
        }
      }
      const standing = this.state === 'standing';
      const mx = standing ? this.input.moveX : 0;
      const mz = standing ? this.input.moveZ : 0;
      const mag = Math.hypot(mx, mz);
      const fast = this.sprinting;
      const speed = (fast ? 4.3 : [0.5, 1.05, 1.5][legs] * (1 - 0.42 * this.low)) * (0.6 + 0.4 * L) * (1 - 0.45 * limp) / Math.max(1, mag);
      let ahead = mz * speed * (mz < 0 ? 0.8 : 1);
      if (target && standing && !this.dead && target.state !== 'down') {
        // Nobody walks onto a blade: they stop where their own weapon still has room to work, and give ground when crowded.
        const room = this.distanceTo(target) - (this.loadout.weapon.reach - (this.loadout.weapon.id === 'mace' ? 0.34 : 0.2));
        ahead = Math.min(ahead, room > 0 ? room * 3.2 : Math.max(room * 7, -1.7));
      }
      if (this.prey && this.over > 0.3) { // a step in with the blow, but nobody walks over them
        const gap = Math.hypot(this.spot.x - pp.x, this.spot.z - pp.z) - DOWN_IDEAL[this.weapon.def.id];
        ahead = this.plunge >= 0 ? clamp(gap * 5, -0.8, 1.7) : Math.min(ahead, Math.max(gap * 4, -0.6));
      }
      const want = sB.set(mx * speed * 0.45, 0, -ahead).applyQuaternion(this.qYaw);
      // A body has to be pushed up to speed and slowed down again by its feet.
      const go = this.going, dv = clampLength(sC.set(want.x - go.x, 0, want.z - go.y), (this.air ? 0.6 : fast ? 5.6 : 4.6) * dt * m);
      go.set(go.x + dv.x, go.y + dv.z);
      const drive = dv.divideScalar(dt).applyQuaternion(qA);
      const dh = clampLength(sD.set(go.x - v.x, 0, go.y - v.z), (legs === 1 ? 15 : 24) * dt * m);
      const vx = v.x + dh.x, vz = v.z + dh.z;
      // Blocked or shoved by something solid: give way to it.
      if (Math.hypot(go.x - vx, go.y - vz) > 0.5) go.lerp(gA.set(vx, vz), expDamp(10, dt));
      this.push.x += (drive.x - this.push.x) * expDamp(9, dt);
      this.push.y += (-drive.z - this.push.y) * expDamp(9, dt);
      // Weight goes over the standing foot, across with a swing, and forward into a thrust.
      const idle = (1 - amtWalk) * 0.008 * (Math.sin(this.clock * 0.9) + 0.5 * Math.sin(this.clock * 2.3 + 1));
      const swayX = lifted * (0.012 + 0.012 * amtWalk) + idle + (solo < 0 ? 0 : solo ? 0.05 : -0.05) + this.hand.x * 0.07 * near;
      const swayF = this.thrustAmt * 0.21 + this.bow * 0.08 + this.thrown * (this.loadout.weapon.id === 'mace' ? 0.13 : 0.07) + (0.5 - Math.abs(this.hand.x)) * 0.04 * near;
      const over = sC.set(standing ? swayX : 0, 0, standing ? -swayF : 0).applyQuaternion(this.qYaw);
      const k = expDamp(9, dt);
      this.shiftVel.set((over.x - this.shift.x) * k, (over.z - this.shift.y) * k);
      this.shift.add(this.shiftVel);
      this.shiftVel.divideScalar(dt);
      pel.setLinvel({ x: vx + this.shiftVel.x, y: v.y + dvy, z: vz + this.shiftVel.y }, true);
      // The hip of the leading leg comes forward; the hip of the lifted leg drops a little. Hips open a swing.
      qA.setFromAxisAngle(UP, this.hips.turn.to(-stride * 0.13 - this.hand.x * 0.36 * (1 - this.ease), dt));
      qB.setFromAxisAngle(Z_AXIS, this.hips.roll.to(lifted * (0.03 + 0.02 * amtWalk) + idle, dt));
      servoRot(pel, qC.copy(this.qYaw).multiply(qA).multiply(qB), 20, 420 * s, dt);

      // Torso twists with the swing, counter-rotates with stride, and leans into thrusts.
      // A spearman stands side-on, front shoulder toward the enemy, and turns into the thrust.
      const sideOn = this.weapon.def.id === 'spear' && this.weapon.held ? 0.42 - 0.34 * this.thrustAmt : 0;
      // Shoulders wind up against the hips with every stride, and a swing carries them round.
      const counter = stride * (0.17 - 0.07 * near) * amtWalk;
      qA.setFromAxisAngle(UP, this.spine.turn.to(-this.twist * 0.8 * (1 - this.ease) - 0.12 - sideOn + counter, dt));
      // Lean into a start, back against a stop, and stoop when worn down; raised hands open the chest.
      qB.setFromAxisAngle(X_AXIS, this.spine.pitch.to(-0.05 - 0.72 * this.stoop * this.low - 0.3 * this.low * (1 - 0.6 * this.kneel) - 0.05 * this.running - (this.load > 0 ? 0.2 : 0) - this.dip.at * 1.6 - 0.09 * near - this.thrustAmt * 0.22 - this.bow * { mace: 0.68, longsword: 0.5, spear: 0.24 }[this.weapon.def.id] - this.thrown * 0.12 - 0.09 * leanF - clamp(this.push.y * 0.034, -0.17, 0.2)
        - 0.13 * worn - (this.dead ? this.end.lean * (1 - this.end.reel / this.end.reelFor) : 0) + this.hand.y * 0.16 * (1 - this.ease) + breath - vault * 1.4, dt));
      qA.multiply(qB);
      const favour = only < 0 ? 0 : (only ? -1 : 1) * this.lame[only] * 0.14; // thrown over the bad leg
      qB.setFromAxisAngle(Z_AXIS, this.spine.roll.to(-leanS * 0.06 - clamp(this.push.x * 0.028, -0.16, 0.16) - lifted * 0.014 - this.hand.x * 0.1 * this.thrown + favour, dt));
      servoRot(this.parts.torso.body, qC.copy(this.qYaw).multiply(qA).multiply(qB), 16, 260 * m, dt);
      // Hands ride along with the walk and the breath.
      // They hang from moving shoulders by their own weight, so they come after the body and swing past it.
      const free = 1 - 0.65 * this.ease;
      this.carry.set(
        this.trail.x.to((counter * 0.3 + lifted * 0.01 * amtWalk - this.push.x * 0.004) * free, dt),
        this.trail.y.to(-vault * 1.3 - (this.air ? this.airVy * 0.03 : 0) + breath * 0.35 + this.nod * 0.16, dt),
        this.trail.z.to((Math.abs(stride) * 0.05 * amtWalk + this.push.y * 0.006) * free, dt));
      this.running += (clamp((Math.hypot(v.x, v.z) - 2) / 1.6, 0, 1) - this.running) * expDamp(5, dt);
      this.swing.to(stride * amtWalk, dt);
      for (const [i, e] of this.elbow.entries()) e.to((i ? 1 : -1) * (counter * 0.5 + lifted * 0.03 * amtWalk) + this.thrown * 0.15, dt);
      if (!this.decapitated) this.lookAbout(dt, target, { near, amtWalk, stride, leanS, breath, turning: mx, m });
      this.driveLegs(dt, s, ground);
    }

    this.computeAim();
    if (this.fetch && this.low > 0.3) { // the hand goes down to it, their own blade held flat over the ground
      const k = soften(clamp((this.low - 0.3) / 0.6, 0, 1)), flat = tB.set(-0.75, 0.12, -0.65).normalize().applyQuaternion(this.qYaw);
      this.bladeDirW.lerp(flat, k).normalize();
      this.handTargetW.lerp(this.fetch.from.gripPos(tA).addScaledVector(this.bladeDirW, -w.def.mainHandY).setY(tA.y + 0.05), k);
    }
    this.updateEdge(dt);
    // A wounded arm swings weaker and slower.
    const oneHand = this.lostArm[0] || this.lostArm[1];
    if (w.held) this.driveWeapon(dt, s, L * (oneHand ? 0.62 : 1) * (1 - 0.35 * this.armHurt[0] - 0.2 * this.armHurt[1]));
    this.driveArms(dt);
  }

  /** While they hold the weapon, the arms go where the hands on its grip need them. */
  /** The head: eyes on the opponent, turning and tilting toward theirs with a small lag, over the jolt of each footfall. */
  private lookAbout(dt: number, target: Being | null, { near, amtWalk, stride, leanS, breath, turning, m }: Record<'near' | 'amtWalk' | 'stride' | 'leanS' | 'breath' | 'turning' | 'm', number>) {
    let ly = 0, lp = 0;
    const g = this.glance;
    if ((g.t -= dt) <= 0) { // eyes flick between the face, the weapon and the ground around
      const r = Math.random();
      g.t = 0.8 + Math.random() * (r < 0.6 ? 2.4 : 0.7);
      g.weapon = r > 0.6 && r < 0.88 ? 0.55 : 0;
      g.yaw = (Math.random() - 0.5) * (r > 0.88 ? 0.3 : target ? 0.05 : 0.16);
      g.pitch = (Math.random() - 0.5) * 0.04 - (r > 0.88 ? 0.07 : 0);
    }
    if (this.dead) lp = -0.55 * (1 - this.end.reel / this.end.reelFor);
    else if (target) {
      const to = target.headPos(sC).sub(this.headPos(fA));
      if (g.weapon > 0 && !target.beast && target.weapon.held) to.lerp(target.weaponTip(fB).sub(this.headPos(fA)), g.weapon);
      ly = Math.atan2(-to.x, -to.z) - this.yaw;
      ly = clamp(Math.atan2(Math.sin(ly), Math.cos(ly)), -1.1, 1.1);
      lp = clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -0.6, 0.45) - 0.05 * near; // chin down
    } else {
      ly = -turning * 0.45;
      lp = -0.1 * amtWalk - 0.5 * this.stoop;
    }
    this.lookYaw += (ly + g.yaw - this.lookYaw) * expDamp(6, dt);
    this.lookPitch += (lp + g.pitch - this.lookPitch) * expDamp(6, dt);
    // Each footfall jolts the head; the neck soaks it up.
    this.nodVel += (-190 * this.nod - 17 * this.nodVel) * dt;
    this.nod += this.nodVel * dt;
    qA.setFromAxisAngle(UP, this.lookYaw + stride * 0.03);
    qA.multiply(qB.setFromAxisAngle(X_AXIS, this.lookPitch + this.nod - 0.02 + breath * 0.5));
    qA.multiply(qB.setFromAxisAngle(Z_AXIS, -this.twist * 0.16 - leanS * 0.03));
    servoRot(this.parts.head.body, qC.copy(this.qYaw).multiply(qA), 18, 420 * m, dt);
  }

  private driveArms(dt: number) {
    if (this.armsLoose) return;
    const torso = this.parts.torso.body, w = this.weapon.body;
    this.reach(tv(torso.translation(), jP), tq(torso.rotation(), jQ), tv(w.translation(), jW), tq(w.rotation(), jR));
    for (let i = 0; i < 2; i++) {
      for (const [k, part] of this.armParts(i).entries()) {
        if (k && this.lostArm[i]) continue;
        this.armFrame(i, k, hA, qA);
        const b = part.body, v = tv(b.linvel(), hB), now = hC.copy(b.localCom() as THREE.Vector3Like).applyQuaternion(qA).add(hA).sub(b.worldCom() as THREE.Vector3Like);
        // Slip straight there if left far behind (just spawned).
        if (now.lengthSq() > 0.25) {
          b.setTranslation(hA, true);
          b.setRotation(qA, true);
          continue;
        }
        b.setLinvel(v.add(clampLength(clampLength(now.divideScalar(dt), 18).sub(v), 8)), true);
        const turn = rotationVector(qB.copy(qA).multiply(tq(b.rotation(), qC).invert()), hD).divideScalar(dt);
        b.setAngvel(clampLength(turn, 40), true);
      }
    }
  }

  /** With both arms whole, the left lets go of the weapon while nobody is near. */
  private get freeHand() {
    return !!this.weapon?.held && !this.lostArm[0] && !this.lostArm[1];
  }

  private armParts(i: number): [Part, Part] {
    return i === 0 ? [this.parts.upperR, this.parts.foreR] : [this.parts.upperL, this.parts.foreL];
  }

  /** Middle and turn of the upper arm (`k` 0) or forearm (1): y toward the shoulder, x along the elbow's hinge. */
  private armFrame(i: number, k: number, p: THREE.Vector3, q: THREE.Quaternion) {
    const { shoulder, elbow, hand } = this.armPose[i], from = k ? elbow : shoulder, to = k ? hand : elbow;
    const x = jA.subVectors(hand, elbow).cross(jB.subVectors(shoulder, elbow));
    if (x.lengthSq() < 1e-7) x.set(1, 0, 0).applyQuaternion(this.parts.torso.group.quaternion);
    const y = jB.subVectors(from, to).normalize();
    x.addScaledVector(y, -x.dot(y)).normalize();
    q.setFromRotationMatrix(mA.makeBasis(x, y, jC.crossVectors(x, y)));
    p.addVectors(from, to).multiplyScalar(0.5);
  }

  /**
   * Footwork. A foot stays exactly where it was put until the body has moved too far from it,
   * then swings to where the body is going. Walking, circling, turning on the spot and
   * stumbling after a hit all come from this one rule.
   */
  private stepFeet(dt: number, v: THREE.Vector3, s: number, ground: number) {
    this.clock += dt;
    this.sinceStep += dt;
    if (this.air) return this.airFeet(dt, v, ground);
    const h = this.height;
    const pp = this.parts.pelvis.body.translation();
    const spd = Math.hypot(v.x, v.z), amt = clamp(spd / 2.2, 0, 1);
    const dx = spd > 0.05 ? v.x / spd : 0, dz = spd > 0.05 ? v.z / spd : 0;
    // Sidesteps are shorter and quicker than strides.
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const across = (dx * rx + dz * rz) ** 2;
    const feet = this.footing.map((i) => this.feet[i]), solo = feet.length === 1;
    const limit = solo ? (0.06 + 0.08 * spd) * h : Math.min(0.5, 0.085 + (0.215 - 0.035 * across) * spd) * h;
    /** Walking 0, running 1. */
    const run = solo ? 0 : clamp((spd - 2.1) / 1.5, 0, 1) * (1 - across);
    const T = solo ? 0.3 : lerp(clamp(0.51 - (0.03 + 0.05 * across) * spd, 0.37, 0.48), 0.49, run);
    // Guard stance: left foot leads, right foot back; feet pass each other when moving.
    const home = (f: (typeof this.feet)[number], out: THREE.Vector3) => out
      .set(f.side * (solo ? 0.05 : 0.14 + 0.02 * this.guard - 0.06 * amt + f.wide), 0, solo ? 0 : (f.side < 0 ? -0.18 - 0.07 * this.guard - 0.06 * this.kneel : 0.16 + 0.06 * this.guard * (1 - this.kneel) + 0.24 * this.kneel) * (1 - amt) + f.long).multiplyScalar(h)
      .applyQuaternion(this.qYaw).add(fB.set(pp.x - this.shift.x, 0, pp.z - this.shift.y)).setY(ground);
    const toe = (f: (typeof this.feet)[number]) => this.yaw - f.side * (f.side < 0 ? 0.12 : 0.42) * (1 - 0.6 * amt);
    let worst: (typeof this.feet)[number] | null = null, worstBy = 0;
    for (const f of feet) {
      const at = home(f, fA);
      const ex = at.x - f.p.x, ez = at.z - f.p.z, dist = Math.hypot(ex, ez);
      if (!f.set || s < 0.25 || dist > 1.2 * h) { // just spawned, or getting up
        f.p.copy(at);
        f.yaw = toe(f);
        f.t = 1;
        f.pitch = 0;
        f.set = true;
        f.aimed = false;
        continue;
      }
      if (f.t < 1) continue;
      const trail = ex * dx + ez * dz;
      const short = limit * (1 - 0.45 * this.lame[f.side < 0 ? 0 : 1]); // off a bad leg quickly
      const side = Math.sqrt(Math.max(0, dist * dist - trail * trail));
      let over = spd > 0.35 ? Math.max(trail, side * 0.9, -trail - 0.2 * h) - short : dist - short;
      let turn = this.yaw - (f.yaw + f.side * (f.side < 0 ? 0.12 : 0.42));
      turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
      over = Math.max(over, (turn - 0.4) * 0.3);
      if (over > worstBy) {
        worstBy = over;
        worst = f;
      }
      // Heel peels off the ground as the body leaves the foot behind.
      f.pitch += (Math.max(clamp((trail - 0.14 * h) / (0.34 * h), 0, 1) * (0.8 + 0.25 * run), f.side > 0 ? this.kneel * 0.95 : 0) - f.pitch) * expDamp(24, dt);
    }
    // One foot at a time, except that at a run the next may leave just before the last lands.
    if (worst && feet.every((f) => f === worst || f.t >= (spd > 2.6 ? 0.6 : 1 - 0.3 * across * amt))) {
      worst.from.copy(worst.p);
      worst.quick = 0.96 + Math.random() * 0.08;
      worst.wide = (Math.random() - 0.5) * 0.012;
      worst.long = (Math.random() - 0.5) * 0.02;
      worst.yaw0 = worst.yaw;
      worst.t = 0;
    }
    for (const f of feet) {
      if (f.t >= 1) continue;
      f.t = Math.min(1, f.t + dt / (T * f.quick));
      if (f.t === 1) {
        this.stepGap += (clamp(this.sinceStep, 0.22, 0.6) - this.stepGap) * 0.4;
        this.sinceStep = 0;
        const force = clamp(spd / 3.8, 0.1, 1);
        this.nodVel -= 1.6 * force;
        this.hover -= 0.008 * force;
        this.onStep?.(f.p.x, f.p.z, force);
      }
      const k = f.t * f.t * (3 - 2 * f.t);
      const to = home(f, fA);
      // A runner's foot comes down nearly under the body, a walker's well ahead of it.
      const ahead = spd * T * (1 - f.t) + limit * (0.78 - 0.2 * run) * clamp(spd / 0.6, 0, 1);
      to.x += dx * ahead;
      to.z += dz * ahead;
      // Never step across the other foot.
      const other = this.feet[f.side < 0 ? 1 : 0], wide = (0.14 - 0.03 * amt) * h;
      const gap = ((to.x - other.p.x) * rx + (to.z - other.p.z) * rz) * f.side;
      if (gap < wide && !solo) {
        to.x += rx * f.side * (wide - gap);
        to.z += rz * f.side * (wide - gap);
      }
      // Running, the heel whips up behind first, then the knee drives through and the foot reaches down.
      const fold = Math.sin(Math.pow(f.t, 0.72) * Math.PI);
      f.p.lerpVectors(f.from, to, k).setY(ground + (Math.sin(f.t * Math.PI) * (0.04 + 0.04 * amt) + fold * fold * 0.36 * run) * h);
      let turn = toe(f) - f.yaw0;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      f.yaw = f.yaw0 + turn * k;
      const step = f.t < 0.5 ? 0.8 * amt * (1 - f.t / 0.5) + 0.08 * (1 - f.t / 0.5) : -0.3 * amt * Math.sin(((f.t - 0.5) / 0.5) * Math.PI / 2); // lands on the heel
      f.pitch = lerp(step, f.t < 0.3 ? 1.05 + f.t * 1.2 : 1.41 * (1 - soften((f.t - 0.3) / 0.7)) - 0.06, run); // or, running, on the middle of the foot
    }
  }

  /** Running, with the breath and both legs for it. */
  private get sprinting() {
    const i = this.input;
    return i.sprint && i.moveZ >= 0 && (i.moveZ > 0 || i.moveX !== 0) && !this.winded && this.low < 0.4 && this.footing.length === 2 && this.state === 'standing';
  }

  /** How fast they are travelling, m/s. */
  get pace() {
    return Math.hypot(this.going.x, this.going.y);
  }

  /** Knees bend, both legs drive the body up, and from then on only gravity decides. */
  private leap(dt: number, s: number, limp: number, above: number, v: THREE.Vector3, ground: number) {
    const fit = this.state === 'standing' && !this.dead && this.footing.length === 2, h = this.height;
    const asked = !!this.input.jump && !this.jumpHeld;
    this.jumpHeld = !!this.input.jump;
    if (!fit) {
      this.air = false;
      this.load = 0;
      return;
    }
    if (!this.air) {
      this.grounded += dt;
      if (this.load > 0) {
        if ((this.load -= dt) > 0) return;
        this.air = true;
        this.airT = 0;
        this.airVy = 2.95 * Math.sqrt(h) / Math.pow(this.weight, 0.4) * (1 - 0.45 * limp) * (0.75 + 0.25 * this.wind);
        this.wind = Math.max(0, this.wind - 0.14);
        for (const k of ['pelvis', 'torso', 'head'] as const) {
          const b = this.parts[k].body, lv = b.linvel();
          if (k !== 'head' || !this.decapitated) b.setLinvel({ x: lv.x, y: this.airVy, z: lv.z }, true);
        }
        this.onStep?.(this.feet[0].p.x, this.feet[0].p.z, 0.5);
      } else if (asked && s > 0.6 && this.grounded > 0.2 && this.wind > 0.1 && !this.winded) this.load = 0.12;
      return;
    }
    this.airT += dt;
    this.airVy -= 9.81 * dt;
    if (this.airT < 0.12 || this.airVy > 0 || above > (STAND_H - 0.02) * h) return;
    // Down: the knees soak it up, and some of the speed goes into the ground.
    this.air = false;
    this.grounded = 0;
    this.hover = above / h;
    this.dip.speed += Math.min(5, -this.airVy * 1.3);
    this.nodVel += this.airVy * 0.9;
    this.going.multiplyScalar(0.75);
    for (const f of this.feet) {
      f.p.y = ground;
      f.t = 1;
      this.onStep?.(f.p.x, f.p.z, 0.9);
    }
    v.y = this.airVy;
  }

  /** Off the ground the legs trail, tuck, and reach down again for the landing. */
  private airFeet(dt: number, v: THREE.Vector3, ground: number) {
    const h = this.height, pp = this.parts.pelvis.body.translation(), run = clamp(Math.hypot(v.x, v.z) / 2.5, 0, 1);
    const up = clamp(this.airT / 0.2, 0, 1), down = clamp((-this.airVy - 0.5) / 1.6, 0, 1), tuck = up * (1 - down);
    for (const f of this.feet) {
      const lead = f.side < 0;
      f.p.x += v.x * dt;
      f.p.y += this.airVy * dt;
      f.p.z += v.z * dt;
      const at = fA.set(f.side * 0.12, 0, lead ? -0.14 - 0.2 * run : 0.12 + 0.2 * run * (1 - down)).multiplyScalar(h).applyQuaternion(this.qYaw);
      at.x += pp.x;
      at.z += pp.z;
      at.y = pp.y - (STAND_H + 0.03 - (lead ? 0.2 : 0.14) * tuck) * h;
      f.p.lerp(at, expDamp(16, dt));
      f.p.y = Math.max(f.p.y, ground);
      f.t = 1;
      f.pitch += ((lead ? 0.25 : 0.7) * tuck + 0.45 * (1 - up) + 0.12 * down - f.pitch) * expDamp(18, dt);
    }
  }

  /** The neck joint itself turns freely, so stop the head where a real neck would: about 40 degrees of tilt, 75 of turn. */
  private limitNeck() {
    if (this.decapitated) return;
    const head = this.parts.head.body, torso = this.parts.torso.body;
    const hq = tq(head.rotation(), qA), tqn = tq(torso.rotation(), qB);
    const up = fA.copy(UP).applyQuaternion(tqn), crown = fB.copy(UP).applyQuaternion(hq);
    const w = tv(head.angvel(), fC), rel = tv(torso.angvel(), fD).negate().add(w);
    /** Turn the head back about `axis` when it is `over` radians past its range. */
    const hold = (axis: THREE.Vector3, over: number) => {
      if (over <= 0) return;
      const push = clamp(over * 30 - rel.dot(axis), 0, 40);
      w.addScaledVector(axis, push);
      rel.addScaledVector(axis, push);
    };
    const tilt = up.angleTo(crown);
    if (tilt > 0.7) {
      const axis = fE.crossVectors(crown, up);
      // Exactly upside down has no shortest way back: tip it forward.
      if (axis.lengthSq() < 1e-6) axis.copy(X_AXIS).applyQuaternion(tqn);
      hold(axis.normalize(), tilt - 0.7);
    }
    const r = tqn.invert().multiply(hq);
    let turn = 2 * Math.atan2(r.y, r.w);
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    hold(fE.copy(up).multiplyScalar(-Math.sign(turn)), Math.abs(turn) - 1.3);
    head.setAngvel(w, false);
  }

  /** Falling, one hand goes to the wound. */
  private tendWound(dt: number) {
    const hurt = this.blow.part;
    if (!this.armsLoose || this.lostArm[1] || this.decapitated || this.end.way === 'felled' || !hurt || this.end.t > 1.5) return;
    if (hurt !== this.parts.torso && hurt !== this.parts.pelvis) return;
    const fore = this.parts.foreL.body, m = fore.mass();
    const fist = fA.set(0, -(FOREARM / 2 + WRIST_TO_GRIP) * this.height, 0).applyQuaternion(tq(fore.rotation(), qA)).add(fore.translation() as THREE.Vector3Like);
    const to = fB.copy(this.blow.at).applyQuaternion(tq(hurt.body.rotation(), qB)).add(hurt.body.translation() as THREE.Vector3Like).sub(fist);
    const want = clampLength(to.multiplyScalar(8), 3).add(hurt.body.linvel() as THREE.Vector3Like).sub(fore.velocityAtPoint(fist) as THREE.Vector3Like);
    fore.applyImpulseAtPoint(clampLength(want.multiplyScalar(0.5 * m), 60 * m * dt * (1 - this.end.t / 1.5)), fist, true);
  }

  /** Bend hips and knees so each ankle sits on its foot. */
  private driveLegs(dt: number, s: number, ground: number) {
    const h = this.height, upper = 2 * THIGH_HALF * h, lower = (KNEE - ANKLE) * h;
    const pel = this.parts.pelvis.body;
    const pq = tq(pel.rotation(), qA);
    for (const f of this.feet) {
      const hip = fA.set(f.side * HIP_X, HIP_Y, 0).multiplyScalar(h).applyQuaternion(pq).add(pel.translation() as THREE.Vector3Like);
      // A lifted heel raises the ankle and carries it over the toes.
      const tip = Math.max(0, f.pitch), back = fB.set(-Math.sin(f.yaw), 0, -Math.cos(f.yaw));
      const ankle = fC.copy(f.p).addScaledVector(back, (1 - Math.cos(tip)) * 0.12 * h);
      ankle.y = Math.max(ankle.y, ground) + ((ANKLE - SOLE) + Math.sin(tip) * 0.13) * h;
      const gone = this.lostLeg[f.side < 0 ? 0 : 1];
      if (gone) { // the stump hangs a little forward and swings with each hop, or carries the body if both are gone
        const other = this.feet[f.side < 0 ? 1 : 0], kick = other.t < 1 ? Math.sin(other.t * Math.PI) : 0;
        const waddle = Math.sin(this.clock * 6) * Math.min(1, this.pelvisVelPre.length() / 0.4);
        fD.set(f.side * 0.05, this.footing.length ? -0.62 : -0.8, this.footing.length ? 0.2 - 0.14 * kick : f.side * waddle * 0.25);
        ankle.copy(hip).add(fD.multiplyScalar(h).applyQuaternion(this.qYaw));
      }
      const line = fD.subVectors(ankle, hip);
      const d = clamp(line.length(), Math.abs(upper - lower) + 0.05, (upper + lower) * 0.998);
      line.normalize();
      // The knee points between where the body faces and where the foot points.
      const up = this.act ? this.now.kneesUp : 0, out = this.act && f.side !== this.act.lead ? this.now.trailOut : 0;
      const pole = fE.set(f.side * (0.1 + 0.1 * up + out), up, up - 1).applyQuaternion(this.qYaw).addScaledVector(back, 1 - up);
      pole.addScaledVector(line, -pole.dot(line)).normalize();
      const along = (upper * upper - lower * lower + d * d) / (2 * d);
      const knee = fF.copy(hip).addScaledVector(line, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
      const end = fC.copy(hip).addScaledVector(line, d);
      const x = fB.crossVectors(line, pole).normalize(); // hinge axis: the fighter's right
      const pose = (a: THREE.Vector3, b: THREE.Vector3, out: THREE.Quaternion) => {
        const y = fD.subVectors(a, b).normalize();
        return out.setFromRotationMatrix(mA.makeBasis(x, y, fE.crossVectors(x, y)));
      };
      // Muscles steer both the turn and the travel of each bone; steering the turn alone lets its
      // own momentum swing it past the mark. Both are capped, so a hit still knocks the leg away.
      const drive = (body: RAPIER.RigidBody, i: number, q: THREE.Quaternion, a: THREE.Vector3, b: THREE.Vector3) => {
        const aim = f.aim[i];
        const at = fE.copy(body.localCom() as THREE.Vector3Like).applyQuaternion(q).addScaledVector(a, 0.5).addScaledVector(b, 0.5);
        const v = tv(body.linvel(), fG), want = fH.subVectors(at, body.worldCom() as THREE.Vector3Like).multiplyScalar(34);
        if (f.aimed) {
          want.add(fD.subVectors(at, aim.p).divideScalar(dt));
          clampLength(rotationVector(qC.copy(q).multiply(aim.q.invert()), fD).divideScalar(dt), 14);
        } else fD.set(0, 0, 0);
        aim.q.copy(q);
        aim.p.copy(at);
        body.setLinvel(v.add(clampLength(clampLength(want, 10).sub(v), 130 * s * dt)), true);
        servoRot(body, q, 34, 700 * s, dt, 26, fD);
      };
      drive(f.side < 0 ? this.parts.thighL.body : this.parts.thighR.body, 0, pose(hip, knee, qB), hip, knee);
      if (gone) {
        f.aimed = true;
        continue;
      }
      drive(f.side < 0 ? this.parts.shinL.body : this.parts.shinR.body, 1, pose(knee, end, qB), knee, end);
      qB.setFromAxisAngle(UP, f.yaw).multiply(qC.setFromAxisAngle(X_AXIS, -f.pitch));
      drive(f.side < 0 ? this.parts.footL.body : this.parts.footR.body, 2, qB, end, end);
      f.aimed = true;
    }
  }

  /** Mouse/AI hand position -> world grip target and blade direction. */
  private computeAim() {
    this.aimGuard();
    if (this.over > 0.01) this.aimDown();
  }

  private aimGuard() {
    const def = this.loadout.weapon;
    this.shoulderW.set(0, SHOULDER_Y * this.height, 0).applyQuaternion(this.qYaw).add(this.parts.torso.body.translation() as THREE.Vector3Like);
    const t = this.thrustAmt;
    // Riding on the walking body.
    this.shoulderW.add(sB.copy(this.carry).applyQuaternion(this.qYaw));
    if (def.id === 'spear') {
      // Too long to hold in front of you: the shaft runs past the right side, pivoting on the rear hand at the hip.
      // Without the right arm, on the left.
      const flip = this.lostArm[0] ? -1 : 1, { x, y } = this.hand, left = Math.max(0, -x * flip), right = Math.max(0, x * flip);
      this.bladeDirW.set(x * 1.25 - (0.15 + 0.03 * t) * flip, y * (1.15 - 0.4 * Math.max(0, t)) + 0.2, -1).normalize();
      this.handTargetW
        .set((0.29 + right * 0.2) * flip, -0.4 + y * (y < 0 ? 0.12 : 0.3) + 0.08 * t, 0.02 - left * 0.38)
        .addScaledVector(this.bladeDirW, -def.mainHandY + t * 0.42);
      if (this.freeHand && this.ease > 0.001) { // sloped up in one hand
        const up = sB.set(0.06, 0.8, -0.6);
        this.handTargetW.lerp(sC.set(0.27, -0.44 + 0.06 * this.running, -0.14 - this.swing.at * 0.06).addScaledVector(up, -def.mainHandY), this.ease);
        this.bladeDirW.lerp(up, this.ease).normalize();
      }
      this.handTargetW
        .applyQuaternion(this.qYaw)
        .add(this.shoulderW);
      this.bladeDirW.applyQuaternion(this.qYaw);
      return;
    }
    this.handTargetW
      .set(this.hand.x * 0.95 + (this.lostArm[0] ? -0.13 : this.lostArm[1] ? 0.13 : 0), this.hand.y - 0.05 - 0.12 * (1 - this.thrown) * (1 - Math.max(0, t)), -(def.reachZ + t * 0.36 + this.thrown * 0.15))
      .lerp(this.freeHand ? sB.set(0.27, -0.59 + (0.2 + this.swing.at * 0.09) * this.running, -0.1 - 0.12 * this.running - this.swing.at * (0.13 + 0.12 * this.running)) : sB.set(0.08, -0.52, -0.3), this.ease)
      .applyQuaternion(this.qYaw)
      .add(this.shoulderW);
    // Held up in guard; a cut levels out and reaches for them as it comes round.
    const guard = sB.set(this.hand.x * 1.4, this.hand.y * (1.4 - 0.6 * this.thrown) + 0.55 - (def.id === 'mace' ? 0.8 : 0.59) * this.thrown, -0.55 - 0.45 * this.thrown).normalize();
    const lunge = sC.set(this.hand.x * 0.25, this.hand.y * 0.25 + 0.04, -1).normalize();
    this.bladeDirW.copy(guard).lerp(lunge, t);
    if (this.ease > 0.001) this.bladeDirW.lerp(sB.set((this.freeHand ? 0.06 : -0.22) + this.trail.x.at * 0.5, (this.freeHand ? -0.26 : -0.5) + this.trail.y.at * 2 + this.swing.at * 0.07, -0.95), this.ease);
    this.bladeDirW.normalize().applyQuaternion(this.qYaw);
  }

  /** Turn the edge into the direction of travel so swings land edge-first. */
  private updateEdge(dt: number) {
    const d = this.bladeDirW;
    const m = sD.copy(d).sub(this.prevBladeDir).multiplyScalar(0.9).add(sE.copy(this.handTargetW).sub(this.prevHandW));
    m.addScaledVector(d, -m.dot(d));
    if (m.length() / dt > 0.6) {
      m.normalize();
      if (m.dot(this.edge) < 0) m.negate();
      this.edge.lerp(m, expDamp(14, dt));
    }
    this.edge.addScaledVector(d, -this.edge.dot(d));
    if (this.edge.lengthSq() < 1e-6) {
      this.edge.copy(X_AXIS).applyQuaternion(this.qYaw).addScaledVector(d, -this.edge.dot(d));
    }
    this.edge.normalize();
    this.prevBladeDir.copy(d);
    this.prevHandW.copy(this.handTargetW);
  }

  private weaponTargetQuat(out: THREE.Quaternion) {
    const z = sF.crossVectors(this.edge, this.bladeDirW);
    mA.makeBasis(this.edge, this.bladeDirW, z);
    return out.setFromRotationMatrix(mA);
  }

  private driveWeapon(dt: number, s: number, L: number) {
    const rb = this.weapon.body;
    const def = this.weapon.def;
    const m = rb.mass();
    const p = tv(rb.translation(), sA);
    const com = tv(rb.worldCom(), sB);
    const ang = tv(rb.angvel(), sC);
    const vO = sD.copy(ang).cross(com.sub(p).negate()).add(rb.linvel() as THREE.Vector3Like);
    const pwr = this.input.swing ? 1.2 : 1;
    const caught = this.bite > 0 ? 0.1 : 1; // held by what it cut into
    const lunge = (this.stabT > 0.1 && this.stabT < 0.4) || (this.plunging && this.plunge < LIFT + 0.35) ? 1 : 0;
    const force = def.force * (1 + 1.1 * lunge) * L * (0.3 + 0.7 * s) * pwr * caught;
    const to = this.weaponTargetQuat(qA);
    for (let pass = 0; pass < 2; pass++) this.overreach(this.handTargetW, to, ARM_AIM, (back, by) => { if (by > 0) this.handTargetW.addScaledVector(back, by); });
    const vDes = sE.copy(this.handTargetW).sub(p), gap = vDes.length();
    // No faster than the arms can stop it again.
    clampLength(vDes.multiplyScalar(18), Math.min(def.maxSpeed * pwr, 0.4 + Math.sqrt(1.7 * (force / m) * gap)));
    vDes.x += this.pelvisVelPre.x;
    vDes.z += this.pelvisVelPre.z;
    const imp = clampLength(vDes.sub(vO), (force / m) * dt).multiplyScalar(m);
    rb.applyImpulse(imp, true);
    // Newton's third law: swinging pulls the body subtly without throwing it off balance.
    this.parts.torso.body.applyImpulseAtPoint({ x: -imp.x * 0.35, y: -imp.y * 0.1, z: -imp.z * 0.35 }, this.shoulderW, true);
    const turn = def.angAcc * L * (0.3 + 0.7 * s) * pwr * caught;
    this.weaponTargetQuat(to);
    servoRot(rb, to, 22, turn, dt, Math.min(24, 0.8 + Math.sqrt(1.7 * turn * to.angleTo(tq(rb.rotation(), qB)))));
    if (def.id === 'spear' && !this.stuck) this.clearShaft(dt);
    // At full stretch the arms stop it, and it tugs the shoulders along.
    const torso = this.parts.torso.body;
    this.overreach(p, tq(rb.rotation(), qA), ARM_MAX, (back, by, grip, shoulder) => {
      const v = tv(rb.velocityAtPoint(grip), sD).sub(torso.velocityAtPoint(shoulder) as THREE.Vector3Like);
      const over = -v.dot(back) + by * 25;
      if (over <= 0) return;
      rb.setLinvel(tv(rb.linvel(), sE).addScaledVector(back, over), true);
      torso.applyImpulseAtPoint(back.multiplyScalar(-over * m * 0.35), shoulder, true);
    });
  }

  /** A weapon passes through its owner in the physics, so push a long shaft off the trunk when it is knocked or swung into it. */
  private clearShaft(dt: number) {
    const rb = this.weapon.body, o = tv(rb.translation(), sA), along = sB.copy(UP).applyQuaternion(tq(rb.rotation(), qA));
    const keep = 0.225 * Math.sqrt(this.weight), butt = -0.76, head = 1.3;
    for (const part of [this.parts.torso, this.parts.pelvis]) {
      const mid = tv(part.body.translation(), sC), spine = sD.copy(UP).applyQuaternion(tq(part.body.rotation(), qB));
      // Closest approach of the shaft to the spine.
      const r = sE.subVectors(o, mid), b = along.dot(spine), d = along.dot(r), e = spine.dot(r), den = 1 - b * b;
      const y = clamp(den > 0.02 ? (b * e - d) / den : -d, butt, head), at = clamp(e + y * b, -0.24, 0.24);
      const p = sF.copy(o).addScaledVector(along, y), away = r.copy(p).sub(mid).addScaledVector(spine, -at);
      const gap = away.length();
      if (gap > keep) continue;
      // Always out through the front or the right side, where the hands are.
      away.addScaledVector(mid.set(this.lostArm[0] ? -0.6 : 0.6, 0, -0.8).applyQuaternion(this.qYaw), 0.12).normalize();
      const v = rb.velocityAtPoint(p), pv = part.body.linvel();
      const out = (v.x - pv.x) * away.x + (v.y - pv.y) * away.y + (v.z - pv.z) * away.z;
      const push = clamp(Math.min((keep - gap) * 22, 4) - out, 0, 220 * dt) * rb.mass() * 0.6;
      rb.applyImpulseAtPoint(away.multiplyScalar(push), p, true);
    }
  }

  private updateState(dt: number) {
    if (this.dead) return;
    if (this.bleed > 0) {
      this.hp -= this.bleed * dt;
      this.bleed = Math.max(this.lostArm[0] && this.lostArm[1] ? 1.5 : 0, this.bleed - 0.12 * dt);
    }
    if (this.hp <= 0) {
      this.die();
      return;
    }
    this.balance = Math.min(100, this.balance + 30 * dt);
    this.consc = Math.min(100, this.consc + 6 * dt);

    const up = sA.copy(UP).applyQuaternion(tq(this.parts.torso.body.rotation(), qA));
    this.setContact(this.state === 'standing' || this.act ? 0 : this.state === 'down' ? 2 : 1);
    if (this.state === 'standing') {
      // Bending down for a weapon is not falling.
      this.tiltTime = up.y < 0.5 - 0.5 * this.stoop ? this.tiltTime + dt : 0;
      if (this.tiltTime > 0.35) this.knockDown(1.4);
      this.strength = Math.min(1, this.strength + dt * 2.5);
    } else if (this.state === 'down') {
      this.strength = 0;
      this.going.set(0, 0);
      this.downTimer -= dt;
      if (this.downTimer <= 0) this.getUp();
    } else if (!this.act) {
      this.strength = Math.min(1, this.strength + dt / (this.footing.length < 2 ? 1.7 : 1.1));
      if (this.strength >= 1) {
        this.state = 'standing';
        this.balance = 60;
      }
    }
  }

  /** 0 on their feet, 1 getting up, 2 lying down, 3 sinking down with the arms hanging. */
  private setContact(mode: number) {
    if (mode === this.contactMode) return;
    this.contactMode = mode;
    for (const k of this.contacts) k.c.setCollisionGroups(mode === 3 ? (k.down ? k.up : this.contactDown) : mode === 0 ? k.up : mode === 1 ? k.rise : k.down || (this.armsLoose ? this.contactDown : k.up));
  }

  knockDown(seconds: number) {
    if (this.dead) return;
    this.act = null;
    this.plunge = -1;
    this.setContact(2);
    this.state = 'down';
    this.downTimer = Math.max(this.downTimer, seconds);
    this.strength = 0;
    this.tiltTime = 0;
  }

  receiveHit(part: Part, impulse: THREE.Vector3, point: THREE.Vector3, dmg: number, bleedAdd: number, balanceDmg: number, conscDmg: number) {
    part.body.applyImpulseAtPoint(impulse, point, true);
    if (this.dead) {
      // Struck again on their knees, they go over at once.
      if (this.act && impulse.length() > 6) {
        this.end.dir.set(impulse.x, 0, impulse.z).normalize();
        this.letGo();
      }
      return;
    }
    const blow = this.blow;
    blow.push.copy(impulse);
    blow.part = part;
    blow.at.copy(point).sub(part.body.translation() as THREE.Vector3Like).applyQuaternion(tq(part.body.rotation(), qA).invert());
    blow.age = 0;
    // The blow travels into the hips, so the feet have to step to stay under the body.
    this.parts.pelvis.body.applyImpulse({ x: impulse.x * 0.35, y: 0, z: impulse.z * 0.35 }, true);
    this.going.x += impulse.x * 0.034 / this.weight;
    this.going.y += impulse.z * 0.034 / this.weight;
    this.flinch(impulse, point);
    this.shock = Math.min(1, this.shock + impulse.length() / 50 + balanceDmg * 0.012);
    const left = part.name.endsWith('L');
    if (/^(thigh|shin|foot)/.test(part.name)) this.lame[left ? 0 : 1] = Math.min(1, this.lame[left ? 0 : 1] + dmg / 40);
    else if (/^(upper|fore)/.test(part.name)) {
      this.armHurt[left ? 1 : 0] = Math.min(1, this.armHurt[left ? 1 : 0] + dmg / 40);
      // A struck arm is knocked aside, and the weapon with it.
      if (this.weapon.held) this.weapon.body.applyImpulse({ x: impulse.x * 0.3, y: impulse.y * 0.3, z: impulse.z * 0.3 }, true);
      this.parts.torso.body.applyImpulse({ x: impulse.x * 0.35, y: 0, z: impulse.z * 0.35 }, true);
    }
    this.hp -= dmg;
    this.bleed = Math.min(7, this.bleed + bleedAdd);
    this.balance -= balanceDmg * (this.footing.length === 1 ? 1.7 : 1);
    this.consc -= conscDmg;
    if (this.state === 'standing') this.strength = Math.max(0.25, this.strength - balanceDmg * 0.012);
    if (this.hp <= 0) this.die();
    else if (this.consc <= 0) {
      this.knockDown(3.5);
      this.consc = 45;
    } else if (this.balance <= 0) {
      this.knockDown(1.1 + Math.random() * 0.8);
      this.balance = 40;
    }
  }

  /** The trunk gives with a blow: it folds over one in the belly, rocks back from one in the chest, and turns with one to the side. */
  private flinch(impulse: THREE.Vector3, point: THREE.Vector3) {
    const inv = qA.copy(this.qYaw).invert(), k = 0.2 / this.weight;
    const push = sA.copy(impulse).applyQuaternion(inv), at = sB.copy(point).sub(this.parts.torso.body.translation() as THREE.Vector3Like).applyQuaternion(inv);
    const high = clamp((at.y / this.height + 0.06) / 0.18, -1, 1.2), spine = this.spine;
    spine.pitch.speed = clamp(spine.pitch.speed + push.z * k * high, -5.5, 5.5);
    spine.roll.speed = clamp(spine.roll.speed - push.x * k * high, -5, 5);
    spine.turn.speed = clamp(spine.turn.speed + (at.z * push.x - at.x * push.z) * k * 4, -6, 6);
    this.hips.turn.speed += (at.z * push.x - at.x * push.z) * k * 1.5;
    this.trail.y.speed -= Math.min(1.6, push.length() * 0.05);
    this.trail.z.speed += clamp(push.z * 0.04, -1, 1);
  }

  /** What the weapon hit takes hold of it (flesh) or throws it back (steel, shield, wood). */
  landed(caught: boolean, point: THREE.Vector3) {
    const rb = this.weapon.body, v = tv(rb.linvel(), sA), w = tv(rb.angvel(), sB);
    if (caught) {
      this.bite = 0.11;
      rb.setLinvel(v.multiplyScalar(0.3), true);
      rb.setAngvel(w.multiplyScalar(0.2), true);
    } else {
      this.bite = 0.06;
      const at = tv(rb.velocityAtPoint(point), sC);
      rb.setLinvel(v.addScaledVector(at, -0.45), true);
      rb.setAngvel(w.multiplyScalar(-0.25), true);
    }
    this.thrown *= 0.4;
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.hp = Math.min(this.hp, 0);
    this.act = null;
    const end = this.end, blow = this.blow, fresh = blow.age < 0.1;
    const head = this.decapitated || (fresh && blow.part?.name === 'head');
    const fwd = sA.set(0, 0, -1).applyQuaternion(this.qYaw), right = sB.set(1, 0, 0).applyQuaternion(this.qYaw);
    // They go the way they were struck, or slump forward and a little to one side.
    end.dir.set(blow.push.x, 0, blow.push.z);
    const force = fresh ? end.dir.length() : 0;
    if (force < 4) end.dir.copy(fwd).addScaledVector(right, (Math.random() - 0.5) * 1.4);
    end.dir.normalize();
    const back = -end.dir.dot(fwd);
    if (this.state !== 'standing') end.way = 'limp';
    else if (head && !this.decapitated) end.way = 'felled';
    else end.way = back > 0.35 && Math.random() < 0.35 + force / 60 ? 'seat' : 'knees';
    if (end.way === 'knees' && back > 0) end.dir.addScaledVector(fwd, back * 1.7).normalize(); // folds over the wound
    end.reelFor = end.way === 'limp' ? 0 : end.way === 'felled' ? 0.07 : this.decapitated ? 0.45 : 0.35 + Math.random() * 0.3 + (fresh ? 0 : 0.25);
    end.reel = end.reelFor;
    end.lean = this.decapitated ? 0.12 : end.way === 'knees' ? 0.4 : end.way === 'seat' ? -0.05 : 0;
    end.t = 0;
    if (fresh) {
      this.going.x += blow.push.x * 0.018 / this.weight;
      this.going.y += blow.push.z * 0.018 / this.weight;
      clampLength(sA.set(this.going.x, 0, this.going.y), 2.2);
      this.going.set(sA.x, sA.z);
    }
    if (end.reel <= 0) this.letGo();
  }

  /** The legs stop holding: from here on the body falls. */
  private letGo() {
    if (this.clear > 0) this.setClear(false);
    this.clear = 0;
    this.fetch = null;
    this.act = null;
    this.prop = 0;
    this.end.reel = 0;
    this.state = 'down';
    this.strength = 0;
    for (const p of this.partList) {
      p.body.setGravityScale(1, true);
      p.body.setAngularDamping(0.8);
    }
    this.weapon.held = false;
    this.hangArms();
    this.contactMode = -1;
    this.setContact(2);
    this.weapon.body.setAngularDamping(1);
    // Shoulders have width, so a body comes to rest on its back or front rather than rolling like a log.
    const h = this.height;
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.19 * h, 0.07 * h, 0.09 * h).setTranslation(0, 0.13 * h, 0).setMass(0).setFriction(1).setCollisionGroups(groups(ALL, GROUND_BIT)),
      this.parts.torso.body,
    );
  }

  /** Let go of the weapon: the arms are now held only by the shoulders and elbows. */
  private hangArms() {
    if (this.armsLoose) return;
    this.armsLoose = true;
    const h = this.height, J = RAPIER.JointData;
    for (let i = 0; i < 2; i++) {
      const [upper, fore] = this.armParts(i), side = i === 0 ? 1 : -1, gone = this.lostArm[i];
      for (const part of gone ? [upper] : [upper, fore]) {
        part.body.setGravityScale(1, true);
        // Hands move fast in a swing; that speed belongs to the weapon now.
        part.body.setLinvel(clampLength(tv(part.body.linvel(), sA), 4), true);
        part.body.setAngvel(clampLength(tv(part.body.angvel(), sA), 6), true);
      }
      const shoulder = this.world.createImpulseJoint(J.spherical({ x: side * SHOULDER_X * h, y: SHOULDER_Y * h, z: 0 }, { x: 0, y: (UPPER_ARM / 2) * h, z: 0 }), this.parts.torso.body, upper.body, true);
      shoulder.setContactsEnabled(false);
      if (gone) continue;
      const elbow = this.world.createImpulseJoint(J.revolute({ x: 0, y: (-UPPER_ARM / 2) * h, z: 0 }, { x: 0, y: (FOREARM / 2) * h, z: 0 }, { x: 1, y: 0, z: 0 }), upper.body, fore.body, true) as RAPIER.RevoluteImpulseJoint;
      elbow.setLimits(0, 2.5);
      elbow.setContactsEnabled(false);
      this.elbows[i] = elbow;
    }
  }

  private updateDying(dt: number) {
    const end = this.end, inp = this.input;
    if (end.reel > 0) { // still up: guard drops, knees shake
      inp.moveX = inp.moveZ = 0;
      inp.thrust = inp.sprint = false;
      inp.handX += (0.1 - inp.handX) * expDamp(5, dt);
      inp.handY += (-0.55 - inp.handY) * expDamp(5, dt);
      this.strength = 0.35 + 0.4 * (end.reel / end.reelFor);
      end.reel -= dt;
      if (end.reel > 0) return;
      if ((end.way === 'knees' || end.way === 'seat') && this.footing.length === 2) this.sink();
      else this.letGo();
      return;
    }
    if (this.act) return;
    const before = end.t;
    end.t += dt;
    if (before < 3 && end.t >= 3) { // the last of the movement dies away
      for (const p of this.partList) {
        p.body.setLinearDamping(4);
        p.body.setAngularDamping(8);
      }
    }
    // Weight stays on the feet until the body is well on its way down.
    const planted = end.way !== 'limp' && end.t < 0.45 ? 5 : 1;
    for (const leg of [this.parts.shinL, this.parts.shinR, this.parts.footL, this.parts.footR]) if (!this.lostLeg[leg.name.endsWith('L') ? 0 : 1] && leg.body.gravityScale() !== planted) leg.body.setGravityScale(planted, true);
    if (end.way === 'limp' || end.t > 0.75) return;
    const pel = this.parts.pelvis.body, torso = this.parts.torso.body, high = pel.translation().y / this.height;
    // Failing legs still slow the drop for a moment.
    const most = end.way === 'felled' ? 0.25 + end.t * 5 : 1.1 + end.t * 3.2, v = pel.linvel();
    if (high > 0.4 && v.y < -most) pel.setLinvel({ x: v.x, y: Math.min(-most, v.y + 34 * dt), z: v.z }, true);
    // Weight tips over the way they are falling: hips first when sitting down or kneeling, shoulders when felled.
    const fwd = sA.set(0, 0, -1).applyQuaternion(this.qYaw);
    const lead = (body: RAPIER.RigidBody, dir: THREE.Vector3, speed: number, acc: number) => {
      const now = body.linvel(), along = now.x * dir.x + now.z * dir.z, add = clamp(speed - along, 0, acc * dt) * body.mass();
      body.applyImpulse({ x: dir.x * add, y: 0, z: dir.z * add }, true);
    };
    if (end.way === 'felled') lead(torso, end.dir, 1.9, 9);
    else if (end.way === 'seat') {
      if (!end.sunk) lead(pel, end.dir, 0.9, 12);
      if (end.t > 0.25 || end.sunk) lead(torso, end.dir, 1.5, 9);
    } else if (end.t < 0.4 && !end.sunk) lead(pel, fwd, 0.75, 12);
    else lead(torso, end.dir, 1.4, 13);
  }

  /** What is left in an unconscious body: joints that stop where real ones do, some stiffness, and fading muscle. */
  private slack(dt: number) {
    const P = this.parts, end = this.end;
    if (this.dead && end.t > 4) return; // settled: let the physics put it to sleep
    let spine = -0.25, hip = 0.45, knee = -0.8, tone = 0.12;
    if (this.dead && end.way !== 'limp') {
      const t = end.t;
      if (end.way === 'felled') {
        tone = clamp(1.1 - t * 1.5, 0, 1);
        spine = 0.02;
        hip = 0.08;
        knee = -0.2;
      } else {
        tone = clamp(1.25 - t * 1.5, 0, 1);
        if (end.way === 'knees') {
          spine = -0.5;
          hip = 0.3;
          knee = -1.75;
        } else {
          spine = -0.3;
          hip = 1.25;
          knee = -1.35;
        }
      }
      if (tone < 0.3) { // at rest: nearly straight, one leg drawn up
        spine = -0.1;
        hip = 0.2;
        knee = -0.45;
      }
    }
    // A leg still jerks once or twice before it is over.
    const jerk = this.dead && end.t > 1 && end.t < 3 ? Math.max(0, Math.sin(end.t * 5.3 + this.breath)) ** 10 * (1 - (end.t - 1) / 2) : 0;
    if (jerk > 0.05) tone = Math.max(tone, 0.16);
    const hold = 260 * tone, w = this.dead ? 5 + 6 * clamp(end.t - 1, 0, 1) : 5;
    this.bend(P.pelvis.body, P.torso.body, 0.3, 1, spine, 0, hold, w, SPINE_LO, SPINE_HI, dt);
    for (const side of [-1, 1] as const) {
      const thigh = side < 0 ? P.thighL.body : P.thighR.body, shin = side < 0 ? P.shinL.body : P.shinR.body;
      const uneven = side * (end.lean ? 0.14 : 0.2) + (side > 0 ? 0.5 * jerk : 0);
      this.bend(P.pelvis.body, thigh, 1, 0.3, hip + uneven, side * 0.12, hold, w, side < 0 ? HIP_L_LO : HIP_R_LO, side < 0 ? HIP_L_HI : HIP_R_HI, dt);
      if (this.lostLeg[side < 0 ? 0 : 1]) continue;
      this.bend(thigh, shin, 0.4, 0.2, Math.min(-0.1, knee - uneven), 0, hold, w, KNEE_LO, KNEE_HI, dt);
      this.bend(shin, side < 0 ? P.footL.body : P.footR.body, 0.2, 0.03, -0.45, 0, 12, w, ANKLE_LO, ANKLE_HI, dt);
    }
    if (!this.decapitated) this.bend(P.torso.body, P.head.body, 1, 0.12, -0.15, 0, 0.3 * hold, w, NECK_LO, NECK_HI, dt);
    this.slackArms(tone, dt);
  }

  private slackArms(tone: number, dt: number) {
    if (!this.armsLoose) return;
    for (let i = 0; i < 2; i++) {
      const [upper, fore] = this.armParts(i), side = i === 0 ? 1 : -1;
      this.bend(this.parts.torso.body, upper.body, 1, 0.08, 0.25, side * 0.3, 10 * tone, 3.5, i ? ARM_L_LO : ARM_R_LO, i ? ARM_L_HI : ARM_R_HI, dt);
      if (!this.lostArm[i]) this.bend(upper.body, fore.body, 0.1, 0.08, 0.5, 0, 10 * tone, 3.5, ELBOW_LO, ELBOW_HI, dt);
    }
  }

  /** The body as it is now, to start a movement from. */
  private begin(move: Move, lead: -1 | 1, rate: number) {
    const P = this.parts, h = this.height, hips = tv(P.pelvis.body.translation(), new THREE.Vector3());
    const sole = (body: RAPIER.RigidBody) => {
      const p = tv(body.translation(), new THREE.Vector3());
      p.y = Math.max(0, p.y - (ANKLE - SOLE) * h);
      return p;
    };
    const w = this.weapon.body, q = tq(w.rotation(), new THREE.Quaternion());
    this.act = {
      move, lead, rate, t: 0, at: hips.clone().setY(0), last: hips.clone(), q: this.qYaw.clone(),
      from: {
        hips, q: [P.pelvis, P.torso, P.head].map((p) => tq(p.body.rotation(), new THREE.Quaternion())), feet: [sole(P.footL.body), sole(P.footR.body)],
        hand: new THREE.Vector3(0, -(FOREARM / 2 + WRIST_TO_GRIP) * h, 0).applyQuaternion(tq(P.foreL.body.rotation(), qA)).add(P.foreL.body.translation() as THREE.Vector3Like),
        grip: tv(w.translation(), new THREE.Vector3()), blade: new THREE.Vector3(0, 1, 0).applyQuaternion(q),
      },
    };
    for (const f of this.feet) f.aimed = false;
  }

  /** Conscious again: over onto the hands or up on the seat, whichever way they lie, then onto a knee and up. */
  private getUp() {
    this.state = 'rising';
    this.downTimer = 0;
    if (!this.footing.length) return;
    const q = tq(this.parts.torso.body.rotation(), qA), up = sA.set(0, 1, 0).applyQuaternion(q), front = sB.set(0, 0, -1).applyQuaternion(q);
    const back = front.y > 0.2;
    // Lying down, the front is where the head points, or away from it when on the back. Half up already, it is where the chest points.
    const way = sC.copy(up).multiplyScalar(back ? -1 : 1).setY(0).multiplyScalar(1 - Math.abs(up.y)).addScaledVector(sD.copy(front).setY(0), Math.abs(up.y));
    if (!this.viewFree) this.viewYaw = this.yaw;
    this.viewFree = true;
    if (way.lengthSq() > 1e-4) this.yaw = Math.atan2(-way.x, -way.z);
    this.yawVel = 0;
    this.qYaw.setFromAxisAngle(UP, this.yaw);
    // They stand up on the leg opposite the hand that props them, or on the only one they have.
    const lead = this.footing.length === 1 ? (this.footing[0] ? 1 : -1) : back ? 1 : -1;
    const load = (this.loadout.armor.torso + this.loadout.armor.legs) / 6, worn = 1 - clamp(this.hp / this.maxHp, 0, 1);
    this.begin(back ? RISE_BACK : RISE_FRONT, lead, 1.18 / (1 + 0.22 * load + 0.25 * worn + 0.2 * Math.max(...this.lame)));
  }

  /** Dying, the weapon falls and the legs give. */
  private sink() {
    if (this.clear > 0) this.setClear(false);
    this.clear = 0;
    this.fetch = null;
    this.weapon.held = false;
    this.weapon.body.setAngularDamping(1);
    this.hangArms();
    this.setContact(3);
    this.end.sunk = true;
    this.begin(this.end.way === 'seat' ? DIE_SEAT : DIE_KNEES, -1, this.decapitated ? 1.3 : 0.85 + Math.random() * 0.35);
  }

  /** Push the body through the movement. Muscles have limits, so it carries its weight and a blow still knocks it off course. */
  private perform(dt: number, target: Being | null) {
    const a = this.act!, h = this.height, P = this.parts, pel = P.pelvis.body, k = this.now, dying = this.dead;
    a.t += dt * a.rate;
    this.clock += dt;
    this.breath += dt * 3.5;
    const first = a.move.times[0], b = soften(clamp(a.t / first, 0, 1)), done = clamp(a.t / a.move.end, 0, 1);
    sample(a.move, a.t, k);
    const grit = dying ? 0.75 : 0.35 + 0.65 * clamp(a.t / 0.5, 0, 1);
    this.strength = dying ? 0.3 : 0.35 + 0.6 * done;
    const solo = this.footing.length === 1 ? soften(clamp((done - 0.6) / 0.4, 0, 1)) : 0;
    const place = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(x, y, z).multiplyScalar(h).applyQuaternion(a.q).add(a.at);
    // Loaded muscles tremble, and a dying body sways.
    const sway = dying ? 0.05 * b : 0.012, rock = sway * Math.sin(this.clock * 2.3), tip = sway * Math.sin(this.clock * 1.7 + 1);
    const breath = Math.sin(this.breath) * 0.03;

    for (const p of [P.pelvis, P.torso, P.head]) if (p !== P.head || !this.decapitated) p.body.setGravityScale(1 - 0.85 * grit, true);
    const at = place(k.x * a.lead + solo * 0.05 * a.lead, k.y, k.z + solo * (k.leadZ - k.z), fA).lerpVectors(a.from.hips, fA, b);
    const v = tv(pel.linvel(), fB), want = fC.subVectors(at, pel.translation() as THREE.Vector3Like).multiplyScalar(13).add(fD.subVectors(at, a.last).divideScalar(dt));
    a.last.copy(at);
    pel.setLinvel(v.add(clampLength(clampLength(want, 3.2).sub(v), (dying ? 90 : 70) * grit * dt)), true);
    const free = -1; // the left hand is the one that is free
    const turn = (body: RAPIER.RigidBody, i: number, pitch: number, yaw: number, roll: number, gain: number, acc: number) => {
      qA.copy(a.q).multiply(qB.setFromAxisAngle(UP, yaw)).multiply(qB.setFromAxisAngle(X_AXIS, pitch)).multiply(qB.setFromAxisAngle(Z_AXIS, roll));
      servoRot(body, qC.slerpQuaternions(a.from.q[i], qA, b), gain, acc * grit, dt, 9);
    };
    turn(pel, 0, k.hips, 0, -free * k.roll * 0.6 + rock * 0.5, 15, 320);
    turn(P.torso.body, 1, k.chest + breath + tip, 0, -free * k.roll + rock, 13, 240);
    if (!this.decapitated) {
      let look = 0, nod = k.head;
      if (!dying && target) { // eyes on the enemy as soon as the head is up
        const to = target.headPos(fA).sub(this.headPos(fB)), up = clamp((1.2 + k.chest) / 0.6, 0.2, 1);
        look = Math.atan2(-to.x, -to.z) - this.yaw;
        look = clamp(Math.atan2(Math.sin(look), Math.cos(look)), -1, 1) * up;
        nod = lerp(nod, clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -0.5, 0.5), 0.5 * up);
      }
      turn(P.head.body, 2, nod, look, rock, 11, 260);
    }

    const ground = 0;
    for (const [i, f] of this.feet.entries()) {
      const lead = f.side === a.lead, out = lead ? 0 : k.trailOut * 0.05;
      place(f.side * (0.11 + out), lead ? k.leadUp : k.trailUp, lead ? k.leadZ : k.trailZ, fA);
      f.p.lerpVectors(a.from.feet[i], fA, b).setY(Math.max(ground, f.p.y));
      f.yaw = this.yaw - f.side * 0.16;
      f.pitch = (lead ? k.leadTip : k.trailTip) * b;
      f.t = 1;
      f.set = true;
    }
    this.driveLegs(dt, grit * (dying ? 0.8 : 1), ground);

    if (this.armsLoose) this.slackArms(dying ? 0.15 : 0.6, dt);
    else {
      place(free * k.handX, k.handY, k.handZ, this.propAt).lerpVectors(a.from.hand, this.propAt, b);
      this.prop = k.hold;
      this.computeAim();
      const mine = this.lostArm[0] ? -1 : 1, blade = fA.set(-0.12 * mine, k.blade, -1).normalize().applyQuaternion(a.q);
      const grip = place(mine * k.gripX, k.gripY, k.gripZ, fB).addScaledVector(blade, -this.weapon.def.mainHandY);
      this.handTargetW.lerp(grip.lerpVectors(a.from.grip, grip, b), k.hold);
      this.bladeDirW.lerp(blade.lerpVectors(a.from.blade, blade, b), k.hold).normalize();
      this.updateEdge(dt);
      if (this.weapon.held) this.driveWeapon(dt, this.strength, this.loadout.strength * (this.lostArm[0] || this.lostArm[1] ? 0.62 : 1));
      this.driveArms(dt);
    }

    if (dying ? a.t < a.move.end && this.footing.length === 2 : a.t < a.move.end) return;
    if (dying) return this.letGo();
    this.act = null;
    this.prop = 0;
    this.state = 'standing';
    this.strength = 1;
    this.balance = Math.max(this.balance, 60);
    this.tiltTime = this.low = this.kneel = this.lowFor = 0;
    this.hover = pel.translation().y / h;
    this.going.set(0, 0);
    this.shift.set(0, 0);
    this.shiftVel.set(0, 0);
    this.spine.pitch.at = k.chest;
  }

  /** Mortally hurt but still on their feet, the free hand goes to the wound. */
  private clutch(dt: number) {
    const on = this.dead && this.end.way !== 'felled' && !this.decapitated;
    this.prop += ((on ? 1 : 0) - this.prop) * expDamp(on ? 11 : 8, dt);
    if (!on) return;
    const hurt = this.blow.part === this.parts.pelvis ? this.parts.pelvis : this.parts.torso, body = hurt.body;
    if (this.blow.part === hurt) this.propAt.copy(this.blow.at);
    else this.propAt.set(0.03, 0.02, -0.17).multiplyScalar(this.height);
    this.propAt.applyQuaternion(tq(body.rotation(), qA)).add(body.translation() as THREE.Vector3Like);
  }

  private updateView(dt: number, target: Being | null) {
    if (this.viewFree) {
      const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
      let to = this.act ? this.viewYaw : this.yaw;
      if (target) {
        const me = this.parts.pelvis.body.translation(), at = target.parts.pelvis.body.translation();
        to = Math.atan2(me.x - at.x, me.z - at.z);
      }
      this.viewYaw += wrap(to - this.viewYaw) * expDamp(4, dt);
      if (!this.act && this.state === 'standing' && Math.abs(wrap(this.yaw - this.viewYaw)) < 0.04) this.viewFree = false;
    }
    this.qView.setFromAxisAngle(UP, this.viewFree ? this.viewYaw : this.yaw);
  }

  /**
   * Turn body `b` about `a`: toward a pitch of `goal` and a roll of `roll` with acceleration up to `hold`, losing speed at
   * `drag` per second, never past `lo`..`hi` (radians about a's right, up and back axes). What one gains the other loses.
   */
  private bend(a: RAPIER.RigidBody, b: RAPIER.RigidBody, ia: number, ib: number, goal: number, roll: number, hold: number, drag: number, lo: number[], hi: number[], dt: number) {
    const q = tq(a.rotation(), qA), inv = qB.copy(q).invert();
    const at = rotationVector(qC.copy(inv).multiply(tq(b.rotation(), bendQ)), sA).toArray();
    const wa = tv(a.angvel(), sB), wb = tv(b.angvel(), sC), rate = sD.subVectors(wb, wa).applyQuaternion(inv).toArray();
    const add = [0, 0, 0], aim = [goal, 0, roll], slow = 1 - expDamp(drag, dt);
    for (let k = 0; k < 3; k++) {
      let v = rate[k] * slow;
      v += clamp(clamp((aim[k] - at[k]) * 9, -7, 7) - v, -hold * dt, hold * dt);
      if (at[k] < lo[k]) v = Math.max(v, Math.min((lo[k] - at[k]) * 20, 7));
      else if (at[k] > hi[k]) v = Math.min(v, Math.max((hi[k] - at[k]) * 20, -7));
      add[k] = v - rate[k];
    }
    const turn = sE.fromArray(add).applyQuaternion(q);
    b.setAngvel(wb.addScaledVector(turn, ia / (ia + ib)), false);
    a.setAngvel(wa.addScaledVector(turn, -ib / (ia + ib)), false);
  }

  decapitate() {
    if (this.decapitated) return;
    this.decapitated = true;
    this.rig.decapitate();
    const { group } = this.parts.torso, top = this.neckPoint(new THREE.Vector3(), new THREE.Vector3());
    for (const z of [-1, 1]) {
      this.stains.add('wound', group, this.surface(this.parts.torso, top).local.setZ(z * 0.07), UP.clone(), new THREE.Vector3(0, 0, z), 0.1);
      this.stains.add('wound', this.parts.head.group, new THREE.Vector3(0, -0.17, z * 0.05), UP.clone(), new THREE.Vector3(0, 0, z), 0.13);
    }
    this.world.removeImpulseJoint(this.neckJoint, true);
    this.parts.head.body.setGravityScale(1, true);
    this.parts.head.body.collider(0).setShape(looseHead(this.height));
    this.die();
  }

  /**
   * A blade bites into a limb with `force` (what it would have done to a bare body). Enough of it, in one blow or several,
   * takes the limb off; armour makes that far harder. Returns what came off.
   */
  hack(part: Part, force: number, dir: THREE.Vector3): 'arm' | 'leg' | null {
    const arm = /^(upper|fore)/.test(part.name), leg = /^(thigh|shin|foot)/.test(part.name);
    if ((!arm && !leg) || force < 3) return null;
    const key = (arm ? 'arm' : 'leg') + part.name.slice(-1);
    const deep = (this.hacked[key] = (this.hacked[key] ?? 0) + force);
    if (deep < (arm ? [30, 38, 70, 125] : [17, 25, 65, 130])[part.armor]) return null;
    return this.sever(part, dir) ? (arm ? 'arm' : 'leg') : null;
  }

  /** Cut off the arm or leg that `part` belongs to, above or below the joint depending on which half it is. */
  sever(part: Part, dir: THREE.Vector3): boolean {
    const P = this.parts, h = this.height, left = part.name.endsWith('L');
    const arm = /^(upper|fore)/.test(part.name), high = /^(upper|thigh)/.test(part.name);
    const i = arm ? (left ? 1 : 0) : (left ? 0 : 1), lost = arm ? this.lostArm : this.lostLeg;
    if (lost[i]) return false;
    const at = arm ? (high ? -0.07 : 0.07) : high ? -0.1 : 0.08, tag = left ? 'L' : 'R';
    const stay = arm ? this.armParts(i)[0] : left ? P.thighL : P.thighR;
    const gone = arm ? [this.armParts(i)[1]] : left ? [P.shinL, P.footL] : [P.shinR, P.footR];
    if (arm) this.rig.sever(`Arm${tag}`, at, [{ bones: [`LowerArm${tag}`, `Palm${tag}`], by: gone[0].group }], this.rigPose);
    else this.rig.sever(`Leg${tag}`, at, [{ bones: [`LowerLeg${tag}`], by: gone[0].group }, { bones: [`Foot${tag}`], by: gone[1].group }], this.rigPose);
    lost[i] = true;
    (arm ? this.stump.arm : this.stump.leg)[i] = at;

    const joint = arm ? this.elbows[i] : this.knees[i];
    if (joint) this.world.removeImpulseJoint(joint, true);
    const spin = { x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 6, z: (Math.random() - 0.5) * 9 }, toss = 1 + Math.random() * 0.6;
    for (const { body } of gone) {
      body.setGravityScale(1, true);
      body.setLinearDamping(0.2);
      body.setAngularDamping(2.5);
      const v = clampLength(tv(body.linvel(), sA), 3).addScaledVector(dir, 1.6);
      v.y = toss;
      body.setLinvel(v, true);
      body.setAngvel(spin, true);
    }
    // It lies on the ground and gets in nobody's way.
    for (let k = this.contacts.length - 1; k >= 0; k--) {
      const { c } = this.contacts[k];
      if (!gone.some((g) => g.body.handle === c.parent()?.handle)) continue;
      c.setCollisionGroups(groups(1 << (1 + 2 * this.slot), GROUND_BIT | WALL_BIT));
      this.registry.delete(c.handle);
      this.contacts.splice(k, 1);
    }

    // Soaked on both sides of the cut.
    const side = arm ? (left ? 'L' as const : 'R' as const) : null, r = arm ? 0.04 : 0.065;
    const low = -(arm ? UPPER_ARM / 2 : THIGH_HALF) - at, top = (arm ? FOREARM / 2 : KNEE) - at;
    for (const z of [-1, 1]) {
      const out = new THREE.Vector3(0, 0, z);
      this.stains.add('wound', stay.group, new THREE.Vector3(0, (low + 0.03) * h, z * r * h), UP, out, arm ? 0.085 : 0.11, 0, 0, side);
      this.stains.add('wound', gone[0].group, new THREE.Vector3(0, (top - 0.02) * h, z * r * h), UP, out, arm ? 0.07 : 0.09, 0, 0, side);
    }

    if (arm) {
      this.armHurt[i] = 0;
      if (this.lostArm[0] && this.lostArm[1]) { // nothing left to hold it with
        this.weapon.held = false;
        this.weapon.body.setAngularDamping(1);
      }
    } else {
      this.lame[i] = 0;
      this.feet[i].aimed = false;
      this.footing = [0, 1].filter((k) => !this.lostLeg[k]);
    }
    if (this.dead) return true;
    this.hp -= 6;
    this.bleed = Math.min(7, this.bleed + (arm ? 1.7 : 2));
    this.shock = 1;
    if (this.hp <= 0) this.die();
    else if (arm) this.strength = Math.min(this.strength, 0.35);
    else this.knockDown(1.5);
    return true;
  }

  /** Where a stump ends and which way it points. */
  stumpPoint(arm: boolean, i: number, out: THREE.Vector3, dirOut: THREE.Vector3) {
    const part = arm ? this.armParts(i)[0] : i ? this.parts.thighR : this.parts.thighL;
    dirOut.set(0, -1, 0).applyQuaternion(tq(part.body.rotation(), qC));
    return out.copy(dirOut).multiplyScalar((arm ? UPPER_ARM / 2 + this.stump.arm[i] : THIGH_HALF + this.stump.leg[i]) * this.height).add(part.body.translation() as THREE.Vector3Like);
  }

  // ---------------------------------------------------------------- visuals

  /**
   * Open a wound at a world point. `line` is the direction a blade was drawn across the body (none for a thrust or a
   * blow), `cut` the half length of the cut it left.
   */
  addBlood(part: Part, point: THREE.Vector3, size: number, line: THREE.Vector3 | null, cut: number) {
    this.mark('wound', part, point, size, line, cut);
  }

  private mark(kind: 'wound' | 'scratch', part: Part, point: THREE.Vector3, size: number, line: THREE.Vector3 | null, cut: number) {
    const { local, out, up } = this.surface(part, point);
    let angle = 0;
    if (line) {
      const inv = tq(part.body.rotation(), qA).invert(), l = sA.copy(line).applyQuaternion(inv), x = sB.crossVectors(up, out).normalize();
      angle = Math.atan2(l.dot(sC.crossVectors(out, x)), l.dot(x));
    }
    this.stains.add(kind, part.group, local, up, out, size, cut, angle, armSide(part));
  }

  /** Someone else's blood, thrown over the nearest part of this fighter. */
  addSpray(from: THREE.Vector3, size: number) {
    const part = [this.parts.torso, this.parts.foreR, this.parts.upperR, this.parts.head][Math.floor(Math.random() * 4)];
    const at = new THREE.Vector3((Math.random() - 0.5) * 0.12, (Math.random() - 0.4) * 0.2, 0).add(part.body.translation() as THREE.Vector3Like);
    const { local, out, up } = this.surface(part, at.addScaledVector(sA.subVectors(from, at).setY(0).normalize(), 0.12));
    this.stains.add('spray', part.group, local, up, out, size, 0, 0, armSide(part));
  }

  /** A world point in a part's frame, the way out of its surface there, and which way is up along it. */
  private surface(part: Part, point: THREE.Vector3) {
    const inv = tq(part.body.rotation(), new THREE.Quaternion()).invert();
    const local = point.clone().sub(part.body.translation() as THREE.Vector3Like).applyQuaternion(inv);
    const out = local.clone();
    if (part.name !== 'head') out.y = 0; // the rest are upright and round
    if (out.lengthSq() < 1e-5) out.set(0, 0, -1);
    out.normalize();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(inv);
    up.addScaledVector(out, -up.dot(out));
    if (up.lengthSq() < 0.05) up.set(0, 1, 0).addScaledVector(out, -out.y);
    return { local, out, up: up.normalize() };
  }

  /** A blade that did not get through leaves its line in the metal. */
  addScratch(part: Part, point: THREE.Vector3, line: THREE.Vector3, length: number) {
    this.mark('scratch', part, point, 0.012, line, length);
  }

  addWeaponBlood(point: THREE.Vector3, size: number) {
    const local = this.weaponLocal(point, new THREE.Vector3());
    local.set(0, Math.min(local.y, this.weapon.def.tipY - 0.05), 0);
    this.weaponStains.add('smear', this.weapon.mesh, local, UP, Z_AXIS, size);
    this.weaponWet = 1;
  }

  /** Let the blood run and dry, once per drawn frame. */
  updateStains(dt: number) {
    this.stains.update(dt);
    this.weaponStains.update(dt);
    this.weaponWet = Math.max(0, this.weaponWet - dt / 5);
  }

  /**
   * Place the meshes between the last two physics states (alpha 0..1). Without this,
   * slow motion shows the same pose for several frames and then jumps.
   */
  sync(alpha = 1) {
    for (const p of this.partList) {
      p.group.position.lerpVectors(p.prevP, tv(p.body.translation(), sA), alpha);
      p.group.quaternion.slerpQuaternions(p.prevQ, tq(p.body.rotation(), qA), alpha);
    }
    const w = this.weapon;
    w.mesh.position.lerpVectors(w.startP, tv(w.body.translation(), sA), alpha);
    w.mesh.quaternion.slerpQuaternions(w.startQ, tq(w.body.rotation(), qA), alpha);

    if (this.armsLoose) this.drawLooseArms();
    else {
      this.reach(this.parts.torso.group.position, this.parts.torso.group.quaternion, w.mesh.position, w.mesh.quaternion);
      for (let i = 0; i < 2; i++) {
        this.armParts(i).forEach((part, k) => {
          if (!k || !this.lostArm[i]) this.armFrame(i, k, part.group.position, part.group.quaternion);
        });
        if (this.lostArm[i]) this.drawLooseHand(i);
        else if (this.fists[i]) bendHand(this.fists[i], this.palmLean[i]);
      }
    }
    const rp = this.rigPose;
    for (const p of this.partList) {
      const to = rp[p.name as PartKey];
      if (!to) continue; // arms and feet are passed on below
      to.p.copy(p.group.position);
      to.q.copy(p.group.quaternion);
    }
    const limp = this.state === 'down';
    rp.slackFeet = limp ? [this.parts.footL.group.quaternion, this.parts.footR.group.quaternion] : undefined;
    rp.feet = limp ? undefined : [this.feet[0], this.feet[1]];
    this.rig.pose(rp);
  }

  /** Everything on this fighter that can move fast, as lines with a thickness at either end, for motion blur. */
  trace(each: (key: object, from: THREE.Vector3, to: THREE.Vector3, thick: number, thickEnd: number) => void) {
    const w = this.weapon, a = sA, b = sB;
    a.set(0, -0.12, 0).applyQuaternion(w.mesh.quaternion).add(w.mesh.position);
    b.set(0, w.def.tipY, 0).applyQuaternion(w.mesh.quaternion).add(w.mesh.position);
    each(w, a, b, 0.03, w.def.id === 'mace' ? 0.09 : 0.03);
    for (const [k, half] of TRACED) {
      const p = this.parts[k], l = half * this.height;
      a.set(0, l, 0).applyQuaternion(p.group.quaternion).add(p.group.position);
      b.set(0, -l * 1.25, 0).applyQuaternion(p.group.quaternion).add(p.group.position);
      each(p, a, b, 0.06, 0.06);
    }
  }

  private drawLooseArms() {
    const h = this.height;
    for (let i = 0; i < 2; i++) {
      const [upper, fore] = this.armParts(i), a = this.armPose[i];
      a.shoulder.set(0, (UPPER_ARM / 2) * h, 0).applyQuaternion(upper.group.quaternion).add(upper.group.position);
      a.elbow.set(0, (FOREARM / 2) * h, 0).applyQuaternion(fore.group.quaternion).add(fore.group.position);
      a.hand.set(0, (-FOREARM / 2) * h, 0).applyQuaternion(fore.group.quaternion).add(fore.group.position);
      this.drawLooseHand(i);
    }
  }

  /** The hand on the end of a forearm that holds nothing. */
  private drawLooseHand(i: number) {
    const fist = this.fists[i], { group } = this.armParts(i)[1];
    if (!fist) return;
    bendHand(fist, 0);
    const y = hA.set(0, 1, 0).applyQuaternion(group.quaternion), x = hB.set(1, 0, 0).applyQuaternion(group.quaternion);
    fist.quaternion.setFromRotationMatrix(mA.makeBasis(x, hC.crossVectors(y, x), y));
    fist.position.copy(group.position).addScaledVector(y, -(FOREARM / 2 + WRIST_TO_GRIP) * this.height);
  }

  /** Bend both arms so the hands meet the weapon's grip, given where the trunk and the weapon are. */
  private reach(tp: THREE.Vector3, torsoQ: THREE.Quaternion, wp: THREE.Vector3, weaponQ: THREE.Quaternion) {
    const tqn = qB.copy(torsoQ), wq = qA.copy(weaponQ);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const shoulder = sA.set(side * SHOULDER_X * this.height, SHOULDER_Y * this.height, 0).applyQuaternion(tqn).add(tp);
      if (this.lostArm[i]) { // held out from the side, shaking
        const a = this.armPose[i], shake = Math.sin(this.clock * 23) * 0.05 * Math.min(1, this.bleed);
        const d = sC.set(side * (0.42 + shake), -1, -0.3 + shake - 0.2 * this.thrustAmt).normalize().applyQuaternion(tqn);
        a.shoulder.copy(shoulder);
        a.elbow.copy(shoulder).addScaledVector(d, UPPER_ARM * this.height);
        a.hand.copy(a.elbow).addScaledVector(d, FOREARM * this.height).add(sD.set(0, 0, -0.08).applyQuaternion(tqn));
        continue;
      }
      const target = sB.set(0, this.gripAt(i, shoulder, wp, wq), 0).applyQuaternion(wq).add(wp);
      const loose = i === 1 && this.freeHand ? soften(clamp((this.ease - 0.12) / 0.7, 0, 1)) : 0;
      const prop = i === 1 && this.freeHand ? this.prop : 0;
      if (loose > 0) {
        const fwd = this.swing.at * 0.24, run = this.running;
        target.lerp(hA.set(side * (0.09 - 0.05 * run), -0.64 + 0.27 * run + Math.abs(fwd) * 0.22 * (1 - run) - fwd * 0.55 * run, -0.07 - 0.13 * run + fwd * (1 + 0.75 * run))
          .multiplyScalar(this.height).applyQuaternion(tqn).add(shoulder), loose);
      }
      if (prop > 0) target.lerp(this.propAt, prop);
      // Lifting or reaching carries the shoulder with the hand, and raised hands bring the elbows up and out.
      const reach = hA.subVectors(target, shoulder), len = reach.length() || 1;
      const lift = hB.copy(reach).applyQuaternion(qC.copy(tqn).invert()).y / this.height;
      shoulder.addScaledVector(reach, (0.045 * this.height * clamp((len / this.height - 0.3) / 0.35, 0, 1)) / len);
      const high = Math.max(clamp((lift + 0.1) / 0.45, 0, 1), 0.7 * this.over * this.point); // both fists over the pommel, elbows out
      const pole = sC.set(side * ((0.14 + 0.93 * high) + this.elbow[i].at * 1.4) * (1 - 0.85 * this.ease), -1 + 0.35 * high, 0.4 - 0.15 * high + 0.9 * this.ease).applyQuaternion(tqn);
      this.poseHand(i, shoulder, target, pole, tqn, wq, Math.max(loose, prop));
    }
  }

  /** Where on the weapon hand `i` holds it. */
  private gripAt(i: number, shoulder: THREE.Vector3, at: THREE.Vector3, q: THREE.Quaternion) {
    const def = this.weapon.def;
    if (i === 0 || this.lostArm[0]) return def.mainHandY; // the left hand takes over the main grip if it must
    return def.id === 'spear' ? this.slideTo(def.offHandY - 0.25 * this.thrustAmt, shoulder, at, q) : def.offHandY; // a shaft slides through the front hand
  }

  /**
   * How far the weapon at `at`, turned `q`, is out of the hands' reach: calls `pull` for each hand that would have to let go, with the way
   * back to its shoulder, the distance beyond `arm`, the grip and the shoulder.
   */
  private overreach(at: THREE.Vector3, q: THREE.Quaternion, arm: number, pull: (back: THREE.Vector3, by: number, grip: THREE.Vector3, shoulder: THREE.Vector3) => void) {
    const torso = this.parts.torso.body;
    for (let i = 0; i < 2; i++) {
      if (this.lostArm[i] || (i === 1 && this.freeHand && this.ease > 0.05)) continue;
      const shoulder = rA.set((i ? -1 : 1) * SHOULDER_X, SHOULDER_Y, 0).multiplyScalar(this.height).applyQuaternion(tq(torso.rotation(), rQ)).add(torso.translation() as THREE.Vector3Like);
      const grip = rB.set(0, this.gripAt(i, shoulder, at, q), 0).applyQuaternion(q).add(at);
      const back = rC.subVectors(shoulder, grip), d = back.length();
      pull(back.divideScalar(d || 1), d - arm * this.height, grip, shoulder);
    }
  }

  /** The nearest place to `y` on the shaft that the front hand can reach. */
  private slideTo(y: number, shoulder: THREE.Vector3, at: THREE.Vector3, q: THREE.Quaternion) {
    const far = (UPPER_ARM + FOREARM + WRIST_TO_GRIP) * 0.95 * this.height;
    const d = hA.subVectors(at, shoulder), b = d.dot(hB.copy(UP).applyQuaternion(q)), root = Math.sqrt(Math.max(0, b * b - d.lengthSq() + far * far));
    return Math.max(clamp(y, -b - root, -b + root), this.weapon.def.mainHandY + 0.11);
  }

  /** Close a hand round the grip, then bend the arm so the forearm meets that hand's wrist. */
  private poseHand(i: number, shoulder: THREE.Vector3, grip: THREE.Vector3, pole: THREE.Vector3, torsoQ: THREE.Quaternion, weaponQ: THREE.Quaternion, loose = 0) {
    const arm = this.rigPose.arms[i];
    const fist = this.fists[i];
    const g = hA.copy(grip), pl = hB.copy(pole);
    // First guess: aim the forearm straight at the grip to find where the elbow goes.
    this.solveArm(i, shoulder, grip, pole);
    // Hand frame: +Y along the grip (the weapon's axis, or across the hand when empty),
    // +Z back toward the elbow, so the wrist meets the forearm.
    const y = hC, z = hD;
    if (this.weapon.held) y.set(0, 1, 0).applyQuaternion(weaponQ);
    else y.copy(arm.hand).sub(arm.elbow).cross(hE.set(1, 0, 0).applyQuaternion(torsoQ));
    if (y.lengthSq() < 1e-8) y.set(0, 1, 0);
    y.normalize();
    // An empty hand hangs with the thumb forward, in line with the forearm.
    if (loose > 0) y.lerp(hE.set(0.25, 0.1, -1).applyQuaternion(torsoQ).normalize(), loose).normalize();
    const axis = gripAxis.copy(y), wrist = rA;
    let palm = 0;
    for (let pass = 0; pass < 3; pass++) {
      z.copy(arm.elbow).sub(g);
      z.addScaledVector(axis, -z.dot(axis));
      if (z.lengthSq() < 1e-8) z.set(0, 0, 1).addScaledVector(axis, -axis.z);
      z.normalize();
      // The grip lies slantwise across the palm, so the palm leans along it toward the forearm; the wrist bends for the rest.
      const f = hE.copy(arm.elbow).sub(g).normalize(), off = Math.asin(clamp(f.dot(axis), -1, 1));
      palm = clamp(off * 0.65, -0.6, 0.6) * (1 - loose);
      const lean = off * loose, cos = Math.cos(lean), sin = Math.sin(lean);
      y.copy(axis).multiplyScalar(cos).addScaledVector(z, -sin);
      z.multiplyScalar(cos).addScaledVector(axis, sin);
      const [up, rear] = wristOf(palm);
      wrist.copy(y).multiplyScalar(up * this.height).addScaledVector(z, rear * this.height);
      this.solveArm(i, shoulder, sB.copy(g).add(wrist), sC.copy(pl));
    }
    mA.makeBasis(hE.crossVectors(y, z), y, z);
    fist.quaternion.setFromRotationMatrix(mA);
    // Out of reach, the hand stays on the arm rather than on the weapon.
    fist.position.copy(arm.hand).sub(wrist);
    this.palmLean[i] = palm;
  }

  private solveArm(i: number, shoulder: THREE.Vector3, target: THREE.Vector3, pole: THREE.Vector3) {
    const a = UPPER_ARM * this.height, b = FOREARM * this.height;
    const d = sD.copy(target).sub(shoulder);
    let dist = d.length();
    if (dist < 1e-4) d.set(0, -1, 0);
    else d.divideScalar(dist);
    dist = clamp(dist, Math.abs(a - b) + 0.05, a + b - 0.001);
    const x = (a * a - b * b + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, a * a - x * x));
    const perp = pole.addScaledVector(d, -pole.dot(d));
    if (perp.lengthSq() < 1e-6) perp.set(0, -1, 0).addScaledVector(d, -d.y);
    perp.normalize();
    const elbow = sE.copy(shoulder).addScaledVector(d, x).addScaledVector(perp, h);
    const handP = sF.copy(shoulder).addScaledVector(d, dist);
    const pose = this.armPose[i];
    pose.shoulder.copy(shoulder);
    pose.elbow.copy(elbow);
    pose.hand.copy(handP);
  }

  private addObject(o: THREE.Object3D) {
    this.scene.add(o);
    this.objects.push(o);
  }

  /** Remove meshes only (the physics world is being thrown away). */
  removeVisuals() {
    for (const o of this.objects) {
      this.scene.remove(o);
      o.traverse((c) => {
        if (c instanceof THREE.Mesh && !c.userData.shared) c.geometry.dispose();
      });
    }
    this.objects.length = 0;
    this.stains.dispose();
    this.weaponStains.dispose();
    this.rig.dispose();
  }

  /** Hide everything drawn, and hand it over to be shown again bit by bit. */
  hidePieces(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const o of this.objects) o.traverse((c) => {
      if (!(c instanceof THREE.Mesh) || !c.visible) return;
      c.visible = false;
      out.push(c);
    });
    return out;
  }

  /** Remove from both the scene and a still-live physics world. */
  dispose() {
    this.removeVisuals();
    for (const h of this.colliderHandles) this.registry.delete(h);
    for (const p of this.partList) this.world.removeRigidBody(p.body);
    this.world.removeRigidBody(this.weapon.body);
  }
}
