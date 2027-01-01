import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import { BEAST_SHAPES, type BeastKind } from './beastshapes';
import { buildBeast, type BeastFigure } from './beastbody';
import type { Being } from '../game/being';
import { BODY_STAINS, Stains } from '../render/blood';
import { GROUND_BIT, WALL_BIT, type ColliderInfo, type Part, type PartName } from '../fighter/fighter';
import { clamp, clamp01, curve, expDamp, lerp, pick, rand, smooth } from '../core/maths';
import type { Cry } from '../audio/cries';
import type { P3 } from './solid';
import { groups, tq, tv, UP } from '../core/util';

const { PI, sin, cos, abs, max, min, atan2, hypot, sqrt } = Math;
const V = THREE.Vector3, Q = THREE.Quaternion;
const X = new V(1, 0, 0), FRONT = new V(0, 0, -1);

/**
 * `box`: up on its hind legs, one paw after the other. `tug`: takes hold of a leg and drags. `charge`: runs them down, or
 * stops short and slams. `seize`: what a leap ends in, claws in their shoulders and teeth in an arm or the neck, bearing them
 * down. `maul`: stands over somebody on the ground and bites. `dodge`: springs out of reach.
 */
export type Act = 'swipe' | 'box' | 'bite' | 'tug' | 'pounce' | 'charge' | 'seize' | 'slam' | 'maul' | 'dodge' | 'roar' | 'hurt';
/** When each paw starts its blow while boxing. */
const BOXING = { tiger: [0.14, 0.46], wolf: [0.14, 0.46], bear: [0.26, 0.7, 1.14] };
/** How long into a blow the paw lands. */
const LANDS = 0.3;
/** Seconds a leap is gathered for, and then in the air. */
const CROUCH = 0.44, LEAP = 0.52;
/** What an animal is told to do with its feet and eyes. */
interface Order {
  /** Which way to walk (a yaw), and how fast in metres a second. */
  heading: number; speed: number;
  /** Turn on the spot to face the enemy instead. */
  square: boolean;
  /** 0 upright, 1 belly to the ground. */
  low: number;
}
/** What a move asks of the body; it gets there smoothly. */
interface Stance {
  /** Metres a second (below 0: carried along by its own weight), which way, and whether backwards (-1). */
  speed: number; heading: number; along: number;
  /** How freely it can change direction, and how quickly it changes speed. */
  turns: number; quick: number;
  /** Belly to the ground, up on the hind legs, thrown forward, and chest down: 0 to 1 or so. */
  low: number; rear: number; lunge: number; bow: number;
  /** Head stretched out to bite, and jaws apart. */
  reach: number; open: number;
}
/** One step of a move. */
interface Moment {
  act: NonNullable<Beast['act']>;
  /** Seconds into it now and a step ago; `at` is true in the one step that passes that time. */
  t: number; before: number; dt: number; at: (when: number) => boolean;
  target: Being | null;
  /** Which way the target is, and how far. */
  toward: number; gap: number;
  s: Stance;
}
interface Nature { name: string; hp: number; weight: number; walk: number; run: number; stride: number; claw: number; bite: number; pounce: number;
  /** Chest to chest when its head is right up against them. */
  gap: number;
}
const NATURE: Record<BeastKind, Nature> = {
  tiger: { name: 'Tiger', hp: 270, weight: 2.6, walk: 1.15, run: 5.2, stride: 1, claw: 17, bite: 18, pounce: 11, gap: 1.18 },
  wolf: { name: 'Wolf', hp: 150, weight: 1.2, walk: 1.25, run: 5.4, stride: 0.82, claw: 0, bite: 14, pounce: 10, gap: 0.84 },
  bear: { name: 'Bear', hp: 340, weight: 4, walk: 1, run: 4, stride: 1, claw: 20, bite: 20, pounce: 14, gap: 1.22 },
};

interface Joint { p: THREE.Vector3; q: THREE.Quaternion; p0: THREE.Vector3; q0: THREE.Quaternion; rest: THREE.Vector3 }
interface Limb {
  front: boolean; side: -1 | 1; i: number;
  /** Where the paw is, where it left the ground, and whether it is in the air (0 to 1 through the step). */
  at: THREE.Vector3; from: THREE.Vector3; step: number; lift: number;
  /** Rest place of the paw under the body, in the frame of the shoulders or the hips. */
  home: THREE.Vector3;
  root: string; mid: string; low: string; end: string;
  l1: number; l2: number; r1: THREE.Quaternion; r2: THREE.Quaternion; tail: THREE.Vector3;
  /** How much the paw leans up on its toes, and how badly the leg is hurt. */
  roll: number; lame: number;
}
/** A solid piece of the body: a rounded rod fixed to a bone. */
interface Solid extends Part { bone: string; centre: THREE.Vector3; axis: THREE.Vector3; half: number; radius: number; dynamicMass: number }

const a = new V(), b = new V(), c = new V(), d = new V(), e = new V(), qa = new Q(), qb = new Q(), qc = new Q(), m4 = new THREE.Matrix4(), m5 = new THREE.Matrix4();
/** The turn that brings x onto `dir` with y as near as can be to `pole`. */
const fx = new V(), fy = new V(), fz = new V();
function frame(dir: THREE.Vector3, pole: THREE.Vector3, out: THREE.Quaternion) {
  fx.copy(dir).normalize();
  fz.crossVectors(fx, pole).normalize();
  fy.crossVectors(fz, fx);
  return out.setFromRotationMatrix(m4.makeBasis(fx, fy, fz));
}
const turn = (from: number, to: number) => atan2(sin(to - from), cos(to - from));
const P = (p: P3, side = 1) => new V(p[0] * side, p[1], -p[2]);

/** When each paw swings through a stride: right fore, left fore, right hind, left hind. */
const WALK = [0.25, 0.75, 0, 0.5], TROT = [0, 0.5, 0.5, 0], GALLOP = [0.5, 0.62, 0, 0.1];

/**
 * An animal in the ring. Alive, its paws are planted one after another and everything above follows from where they are; the
 * pieces a weapon can hit go along with it. Dead, the same pieces fall as they will.
 */
export class Beast {
  readonly beast = true as const;
  readonly isPlayer = false;
  readonly name: string;
  readonly nature: Nature;
  readonly parts: Record<PartName, Part>;
  readonly partList: Part[] = [];
  readonly input = { moveX: 0, moveZ: 0, sprint: false, handX: 0, handY: 0, thrust: false };
  readonly order: Order = { heading: 0, speed: 0, square: true, low: 0 };
  /** Under its own mind; otherwise led by \`input\`, as on the way in. */
  awake = false;
  hp: number;
  readonly maxHp: number;
  bleed = 0;
  dead = false;
  readonly decapitated = false;
  readonly lostLeg = [false, false];
  readonly weaponWet = 0;
  readonly height = 1;
  state: 'standing' | 'down' = 'standing';
  readonly pelvisVelPre = new V();
  readonly qYaw = new Q();
  yaw: number;
  /** What it is doing, and for how long. */
  act: { kind: Act; t: number; side: -1 | 1; hit: boolean; /** The piece of them it goes for, and where that is. */ at: Part | null; to: THREE.Vector3; /** Which way a charge is going, and when it is spent. */ way: number; until: number } | null = null;
  /** Clawed or bitten somebody: which piece of them, where, which way, and how hard (1 is a full blow). */
  onStrike: ((kind: 'claw' | 'bite' | 'pounce', victim: Being, part: Part, point: THREE.Vector3, dir: THREE.Vector3, power: number) => void) | null = null;
  onCry: ((cry: Cry, power: number) => void) | null = null;
  onStep: ((x: number, z: number, force: number) => void) | null = null;

  private readonly figure: BeastFigure;
  private readonly J;
  private readonly joints: Record<string, Joint> = {};
  private readonly limbs: Limb[] = [];
  private readonly solids: Solid[] = [];
  private readonly tail: string[] = [];
  private readonly tailP: THREE.Vector3[] = [];
  private readonly tailV: THREE.Vector3[] = [];
  private readonly stains = new Stains(BODY_STAINS);
  private readonly handles: number[] = [];
  private readonly ties: { a: Solid; b: Solid; most: number; hold: number }[] = [];
  /** Where the chest is over the ground, how it moves, and how it is thrown by blows. */
  private readonly at = new V();
  private readonly vel = new V();
  private readonly knock = new V();
  private yawVel = 0;
  private hipYaw: number;
  private phase = Math.random();
  private pace = 0;
  private high = 0;
  private low = 0;
  private bow = 0;
  private rear = 0;
  private lunge = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private neck = 0;
  private jaw = 0.05;
  private jawWant = 0.05;
  private bend = 0;
  private lean = 0;
  private flinch = new V();
  private reach = 0;
  private readonly bite = new V();
  private breath = Math.random() * 6;
  private limpFor = 0;
  private wall = Infinity;

  constructor(readonly world: RAPIER.World, private readonly scene: THREE.Scene, private readonly registry: Map<number, ColliderInfo>, readonly slot: number, readonly kind: BeastKind, spawn: THREE.Vector3, yaw: number) {
    this.nature = NATURE[kind];
    this.name = this.nature.name;
    this.hp = this.maxHp = this.nature.hp;
    this.yaw = this.hipYaw = this.order.heading = yaw;
    this.at.set(spawn.x, 0, spawn.z);
    const J = (this.J = BEAST_SHAPES[kind].joints);
    this.figure = buildBeast(kind);
    scene.add(this.figure.root);
    for (const [name, rest] of Object.entries(this.figure.rest)) this.joints[name] = { p: rest.clone(), q: new Q(), p0: rest.clone(), q0: new Q(), rest };
    this.tail = Object.keys(this.joints).filter((k) => k.startsWith('Tail'));
    for (const p of J.tail) {
      this.tailP.push(P(p));
      this.tailV.push(new V());
    }
    for (const [i, [front, side]] of ([[true, 1], [true, -1], [false, 1], [false, -1]] as const).entries()) {
      const s = side > 0 ? 'R' : 'L', [p, q, r, t] = (front ? [J.shoulder, J.elbow, J.wrist, J.palm] : [J.hip, J.knee, J.hock, J.toe]).map((v) => P(v, side));
      const base = P(front ? J.chest : J.hips), pole = front ? new V(0, 0, 1) : new V(0, 0, -1);
      const d1 = q.clone().sub(p), d2 = r.clone().sub(q);
      this.limbs.push({
        front, side, i, at: new V(), from: new V(), step: -1, lift: 0, home: t.clone().sub(base).setY(0),
        root: (front ? 'Upper' : 'Thigh') + s, mid: (front ? 'Fore' : 'Shin') + s, low: (front ? 'Paw' : 'Foot') + s, end: front ? '' : 'Toes' + s,
        l1: d1.length(), l2: d2.length(), r1: frame(d1, pole, new Q()).invert(), r2: frame(d2, pole, new Q()).invert(), tail: r.clone().sub(t), roll: 0, lame: 0,
      });
    }
    this.parts = this.buildSolids(J);
    for (const l of this.limbs) this.homeOf(l, l.at).setY(0);
    this.stains.cover(this.figure.root);
    this.solve(1 / 120, null);
    this.layTail();
    this.remember();
    for (const s of this.solids) {
      this.place(s);
      s.body.setTranslation(a, false);
      s.body.setRotation(this.joints[s.bone].q, false);
    }
    this.sync(1);
  }

  private buildSolids(J: (typeof BEAST_SHAPES)[BeastKind]['joints']) {
    const parts = {} as Record<PartName, Part>, k = this.kind === 'wolf' ? 0.68 : this.kind === 'bear' ? 1.4 : 1;
    const body = 1 << (1 + 2 * this.slot), all = 0xffff & ~body, weapons = 0b101010101010100;
    const add = (name: PartName, bone: string, from: P3, to: P3, radius: number, dmgMul: number, mass: number, solid = false, side = 1) => {
      const p = P(from, side), q = P(to, side), axis = q.clone().sub(p), half = axis.length() / 2, mid = p.add(q).multiplyScalar(0.5);
      axis.normalize();
      const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(mid.x, mid.y, mid.z));
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.capsule(half, radius).setRotation(qa.setFromUnitVectors(UP, axis)).setMass(mass).setFriction(0.8).setCollisionGroups(groups(body, solid ? all & ~(GROUND_BIT | WALL_BIT) : weapons)), rb);
      const s: Solid = { name, body: rb, group: new THREE.Group(), armor: 0, dmgMul, prevP: new V(), prevQ: new Q(), bone, centre: mid.sub(this.joints[bone].rest), axis, half, radius, dynamicMass: mass };
      this.registry.set(collider.handle, { kind: 'part', fighter: this, part: s });
      this.handles.push(collider.handle);
      this.solids.push(s);
      this.partList.push(s);
      return s;
    };
    const tie = (one: Solid, two: Solid, most: number, hold: number) => this.ties.push({ a: one, b: two, most, hold });
    const chest = (parts.pelvis = add('pelvis', 'Chest', [0, J.chest[1] - 0.06 * k, J.mid[2] + 0.14 * k], [0, J.chest[1] - 0.04 * k, J.neck[2] - 0.12 * k], 0.19 * k, 1, 30 * k, true)) as Solid;
    const rump = (parts.torso = add('torso', 'Hips', [0, J.hips[1] - 0.05 * k, J.hips[2]], [0, J.mid[1] - 0.07 * k, J.mid[2]], 0.155 * k, 0.9, 26 * k, true)) as Solid;
    const neck = add('head', 'Neck', J.neck, J.head, 0.11 * k, 1.25, 7 * k);
    const head = (parts.head = add('head', 'Head', J.head, [0, J.nose[1], J.nose[2] - 0.08 * k], 0.095 * k, 1.5, 6 * k)) as Solid;
    tie(rump, chest, 0.5, 60);
    tie(chest, neck, 0.6, 26);
    tie(neck, head, 0.6, 16);
    for (const [s, side] of [['L', -1], ['R', 1]] as const) {
      const upper = add(`upper${s}`, `Upper${s}`, J.shoulder, J.elbow, 0.075 * k, 0.7, 5 * k, false, side), fore = add(`fore${s}`, `Fore${s}`, J.elbow, [J.wrist[0], J.wrist[1] - 0.05, J.wrist[2]], 0.05 * k, 0.55, 3 * k, false, side);
      const thigh = add(`thigh${s}`, `Thigh${s}`, J.hip, J.knee, 0.1 * k, 0.75, 8 * k, false, side), shin = add(`shin${s}`, `Shin${s}`, J.knee, J.hock, 0.055 * k, 0.55, 3 * k, false, side);
      const foot = add(`foot${s}`, `Foot${s}`, J.hock, J.toe, 0.04 * k, 0.45, 1.6 * k, false, side);
      parts[`upper${s}`] = upper;
      parts[`fore${s}`] = fore;
      parts[`thigh${s}`] = thigh;
      parts[`shin${s}`] = shin;
      parts[`foot${s}`] = foot;
      tie(chest, upper, 0.85, 9);
      tie(upper, fore, 1.0, 6);
      tie(rump, thigh, 0.8, 12);
      tie(thigh, shin, 0.9, 7);
      tie(shin, foot, 0.7, 3);
    }
    return parts;
  }

  // ---------------------------------------------------------------- what others ask

  pelvisPos(out: THREE.Vector3) { return out.copy(this.parts.pelvis.group.position); }
  torsoPos(out: THREE.Vector3) { return out.copy(this.parts.pelvis.group.position).lerp(this.parts.torso.group.position, 0.4); }
  headPos(out: THREE.Vector3) { return tv(this.parts.head.body.translation(), out); }
  distanceTo(other: Being) {
    const p = other.parts.pelvis.body.translation();
    return hypot(p.x - this.at.x, p.z - this.at.z);
  }
  get lowDown() { return this.dead && this.limpFor > 0.5; }
  get statusText() {
    if (this.dead) return 'DEAD';
    if (this.bleed > 1.2) return 'BLEEDING';
    return this.hp < this.maxHp * 0.35 ? 'WOUNDED' : '';
  }
  get flying() { return this.act?.kind === 'pounce' && this.high > 0.02; }
  /** How far from the middle it may go; none while it comes in by the gate. */
  set bounds(r: number) { this.wall = r; }
  pin() { /* its own weight keeps it down */ }
  forget(_: Being) { /* it holds on to nobody */ }

  // ---------------------------------------------------------------- blows

  begin(kind: Act, target: Being | null = null, side: -1 | 1 = Math.random() < 0.5 ? -1 : 1) {
    if (this.dead) return;
    const at = target && this.aim(kind, target);
    this.act = { kind, t: 0, side, hit: false, at, to: at ? tv(at.body.translation(), new V()) : this.at.clone(), way: this.yaw, until: Infinity };
    if (kind === 'roar') this.onCry?.('roar', 1);
    else if (kind === 'swipe' || kind === 'bite' || kind === 'tug' || kind === 'charge') this.onCry?.('snarl', 0.8);
    else if (kind === 'seize') this.onCry?.('snarl', 1);
    else if (kind === 'pounce' || kind === 'slam' || kind === 'box') this.onCry?.('growl', 1);
  }

  /** What it goes for. */
  private aim(kind: Act, target: Being): Part {
    const P = target.parts;
    if (kind === 'pounce' || kind === 'charge') return P.torso;
    if (kind === 'seize') {
      if (this.kind === 'wolf') return pick(target.state === 'down' ? [P.foreL, P.foreR, P.upperL, P.upperR, P.thighL, P.thighR] : [P.foreL, P.foreR, P.upperL, P.upperR]);
      return pick(target.state === 'down' ? [P.upperL, P.upperR, P.foreL, P.foreR, P.torso, P.head] : [P.upperL, P.upperR, P.torso, P.head]);
    }
    if (kind === 'maul') return pick([P.torso, P.upperL, P.upperR]);
    if (kind === 'tug') return target.state === 'down' ? pick([P.foreL, P.foreR, P.shinL, P.shinR]) : pick([P.shinL, P.shinR, P.thighL, P.thighR]);
    if (target.state === 'down') return pick([P.torso, P.torso, P.upperL, P.thighR]);
    if (kind === 'bite') return pick(this.kind === 'wolf' ? [P.foreL, P.foreR, P.thighL, P.thighR] : [P.thighL, P.thighR, P.foreR, P.foreL, P.torso]);
    return pick(kind === 'box' ? [P.head, P.torso, P.upperL, P.upperR] : [P.torso, P.torso, P.upperL, P.upperR, P.head]);
  }

  /** How firmly its claws are in somebody, 0 to 1. */
  private get grip() {
    const act = this.act;
    return act?.kind === 'seize' ? curve([[0, 0.2], [0.1, 1]], act.t) * clamp01((act.until - act.t) / 0.22) : 0;
  }

  /** How far a foreleg is into a blow; below 0 when it is not striking. */
  private blow(side: -1 | 1) {
    const act = this.act;
    if (act?.kind === 'swipe') return act.side === side ? act.t : -1;
    if (act?.kind !== 'box') return -1;
    for (const [i, from] of BOXING[this.kind].entries()) if ((i % 2 ? -act.side : act.side) === side && act.t >= from && act.t < from + 0.62) return act.t - from;
    return -1;
  }

  receiveHit(part: Part, impulse: THREE.Vector3, point: THREE.Vector3, dmg: number, bleedAdd: number, _balance: number, _consc: number) {
    if (this.dead) {
      part.body.applyImpulseAtPoint(impulse, point, true);
      return;
    }
    this.hp -= dmg;
    this.bleed = min(6, this.bleed + bleedAdd);
    const w = this.nature.weight;
    this.knock.x += (impulse.x * 0.05) / w;
    this.knock.z += (impulse.z * 0.05) / w;
    this.flinch.addScaledVector(impulse, 0.03 / sqrt(w)).clampLength(0, 1.4);
    const leg = this.limbs.find((l) => part.name === (l.front ? 'upper' : 'thigh') + (l.side > 0 ? 'R' : 'L') || part.name === (l.front ? 'fore' : 'shin') + (l.side > 0 ? 'R' : 'L') || (!l.front && part.name === 'foot' + (l.side > 0 ? 'R' : 'L')));
    if (leg) leg.lame = min(1, leg.lame + dmg / (28 * w));
    if (this.hp <= 0) return this.die(impulse, part, point);
    // Only a heavy blow breaks off what it was about to do, but anything that bites makes it let go.
    const holding = this.act?.kind === 'maul' || this.act?.kind === 'tug' || this.act?.kind === 'seize';
    if (dmg > (holding ? 7 : 14 + 6 * w) && !this.flying && this.act?.kind !== 'hurt') {
      this.begin('hurt');
      this.onCry?.('yelp', clamp01(dmg / 40));
    } else if (dmg > 5) this.onCry?.('snarl', 0.8);
  }

  private die(impulse: THREE.Vector3, part: Part, point: THREE.Vector3) {
    this.dead = true;
    this.hp = 0;
    this.act = null;
    this.state = 'down';
    this.limpFor = 0;
    this.onCry?.('dying', 1);
    const body = 1 << (1 + 2 * this.slot), over = c.set(1, 0, 0).applyQuaternion(this.qYaw), side = Math.sign(impulse.dot(over)) || 1;
    for (const s of this.solids) {
      const rb = s.body, v = this.vel, far = b.copy(s.body.translation() as THREE.Vector3Like).sub(this.at);
      rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      rb.setAngularDamping(1.2);
      rb.setLinearDamping(0.1);
      rb.setLinvel({ x: v.x + this.knock.x - far.z * this.yawVel * -1, y: 0, z: v.z + this.knock.z - far.x * this.yawVel }, true);
      rb.collider(0).setCollisionGroups(groups(body, 0xffff & ~body));
    }
    for (const t of this.ties) {
      const origin = this.joints[t.b.bone];
      const local = (s: Solid) => a.copy(origin.p).sub(s.body.translation() as THREE.Vector3Like).applyQuaternion(tq(s.body.rotation(), qa).invert()).clone();
      this.world.createImpulseJoint(RAPIER.JointData.spherical(local(t.a), local(t.b)), t.a.body, t.b.body, true);
    }
    part.body.applyImpulseAtPoint(impulse, point, true);
    // The legs go from under it and it rolls onto its side.
    const roll = FRONT.clone().applyQuaternion(this.qYaw).multiplyScalar(side * 2.6 * this.nature.weight);
    this.parts.pelvis.body.applyTorqueImpulse(roll, true);
    this.parts.torso.body.applyTorqueImpulse(roll, true);
  }

  // ---------------------------------------------------------------- every step

  preStep(dt: number, target: Being | null) {
    this.remember();
    if (this.dead) this.fall(dt);
    else {
      this.hp -= this.bleed * dt * 0.8;
      this.bleed = max(0, this.bleed - dt * 0.12);
      if (this.hp <= 0) return this.die(new V(), this.parts.pelvis, this.at);
      this.move(dt, target);
      this.solve(dt, target);
      for (const s of this.solids) {
        this.place(s);
        s.body.setNextKinematicTranslation(a);
        s.body.setNextKinematicRotation(this.joints[s.bone].q);
      }
    }
    this.swingTail(dt);
  }

  private remember() {
    for (const j of Object.values(this.joints)) {
      j.p0.copy(j.p);
      j.q0.copy(j.q);
    }
  }

  /** Where a solid belongs on its bone, in \`a\`. */
  private place(s: Solid) {
    const j = this.joints[s.bone];
    return a.copy(s.centre).applyQuaternion(j.q).add(j.p);
  }

  private homeOf(l: Limb, out: THREE.Vector3) {
    const J = this.J, long = J.chest[2] - J.hips[2];
    if (l.front) return out.copy(l.home).applyQuaternion(qa.setFromAxisAngle(UP, this.yaw)).add(this.at);
    // The hips trail behind the chest.
    const mid = this.yaw + turn(this.yaw, this.hipYaw) * 0.5;
    return out.copy(l.home).applyQuaternion(qa.setFromAxisAngle(UP, this.hipYaw)).add(this.at).add(b.set(sin(mid) * long, 0, cos(mid) * long));
  }

  /** Over the ground: speed, turning, leaping, and keeping out of other bodies and the fence. */
  /** One moment of each thing it can do: what that asks of its feet and body, and the blows that land. */
  private readonly moves: Record<Act, (m: Moment) => void> = {
    swipe: ({ act, t, at, target, gap, s }) => {
      const n = this.nature;
      s.speed = t < 0.34 ? clamp((gap - n.gap) * 6, 0, 3.4) : 0;
      s.rear = curve([[0, 0], [0.2, 0.3], [0.36, 0.12], [0.6, 0]], t);
      s.open = curve([[0, 0.1], [0.15, 0.75], [0.45, 0.6], [0.7, 0.1]], t);
      s.lunge = curve([[0.12, -0.05], [0.3, 0.16], [0.6, 0]], t);
      if (at(LANDS)) this.strike('claw', target, n.gap + 0.45, act.side);
      if (t > 0.66) this.act = null;
    },
    box: ({ act, t, at, target, gap, s }) => {
      const n = this.nature;
      // Up on its hind legs, stepping into them behind each paw.
      const starts = BOXING[this.kind], end = starts[starts.length - 1] + 0.5, tall = this.kind === 'bear' ? 0.86 : 0.6;
      s.speed = t < end ? clamp((gap - n.gap + 0.1) * 5, 0, 1.8) : 0;
      s.rear = curve([[0, 0], [0.26, tall], [end, tall], [end + 0.32, 0]], t);
      s.open = 0.75 - 0.5 * smooth(end, end + 0.3, t);
      starts.forEach((from, i) => {
        s.lunge += curve([[0.1, 0], [LANDS, 0.24], [0.5, 0]], t - from);
        if (!at(from + LANDS)) return;
        this.strike('claw', target, n.gap + 0.5, i % 2 ? -act.side as -1 | 1 : act.side, this.kind === 'bear' ? 0.55 : 0.8);
        if (target) act.at = this.aim('box', target);
        if (i === 1) this.onCry?.('snarl', 1);
      });
      if (t > end + 0.4) this.act = null;
    },
    tug: ({ act, t, dt, at, target, gap, s }) => {
      const n = this.nature;
      const down = !!target && target.state === 'down';
      if (!act.hit) {
        s.speed = t < 0.3 ? clamp((gap - n.gap + (down ? 0.35 : 0.1)) * 8, 0, 4) : 0;
        s.reach = curve([[0.06, 0], [0.22, 1], [0.32, 1], [0.5, 0]], t);
        s.bow = s.reach * 0.9;
        s.open = curve([[0, 0.2], [0.18, 1], [0.27, 0.1]], t);
        if (at(0.25)) act.hit = !!this.strike('bite', target, n.gap + 0.55, act.side, 0.7);
        if (t > 0.5) this.act = null;
      } else { // teeth in: backs off with it, head going from side to side
        const pull = t - 0.25;
        s.speed = clamp((n.gap + 0.12 - gap) * 7, 0, 1.6); // no further than its teeth reach
        s.along = -1;
        s.reach = 1;
        s.bow = 1;
        s.low = 0.5;
        s.open = 0.14;
        if (act.at && target) {
          c.subVectors(this.at, tv(act.at.body.translation(), d)).setY(0).normalize();
          const side = sin(pull * 24) * 0.6, force = 700 * n.weight * dt;
          act.at.body.applyImpulse({ x: (c.x - c.z * side) * force, y: 0.25 * force, z: (c.z + c.x * side) * force }, true);
          target.parts.pelvis.body.applyImpulse({ x: c.x * force * 0.3, y: 0, z: c.z * force * 0.3 }, true);
        }
        for (const when of [0.62, 0.98]) if (at(when)) this.strike('bite', target, n.gap + 1.1, act.side, 0.4);
        if (at(0.4)) this.onCry?.('growl', 1);
        if (t > 1.3 || gap > n.gap + 0.6) this.act = null;
      }
    },
    maul: ({ act, t, at, target, gap, s }) => {
      const n = this.nature;
      // Astride somebody on the ground, a paw on them, biting until it has had enough or is made to let go.
      s.speed = clamp((gap - n.gap * 0.62) * 6, 0, 2.6);
      s.bow = curve([[0, 0], [0.25, 1], [1.6, 1], [1.85, 0]], t);
      s.low = 0.35;
      s.reach = s.open = 0.12;
      for (const from of [0.18, 0.68, 1.18]) {
        s.reach = max(s.reach, curve([[0, 0], [0.18, 1], [0.32, 1], [0.48, 0.35]], t - from));
        s.open = max(s.open, curve([[0, 0.3], [0.16, 1], [0.24, 0.1]], t - from));
        if (!at(from + 0.22)) continue;
        const held = this.strike('bite', target, n.gap + 0.4, act.side, 0.5);
        if (held && target && !target.beast && target.state === 'down') target.knockDown(0.55);
        if (from > 0.2) this.onCry?.('snarl', 0.8);
      }
      if (t > 1.9 || !target || target.state !== 'down') this.act = null;
    },
    charge: ({ act, t, before, dt, at, target, toward, gap, s }) => {
      const n = this.nature;
      // Straight at them. It cannot turn once it is close: step aside and it goes past.
      const start = 0.5;
      s.low = 0.25;
      if (t < start) {
        s.speed = 0;
        s.open = 0.6;
        if (at(0.14) || at(0.34)) this.onStep?.(this.at.x - sin(this.yaw) * 0.3, this.at.z - cos(this.yaw) * 0.3, 0.8);
        act.way = toward;
      } else {
        if (before < start) this.onCry?.('lunge', 1);
        const off = turn(act.way, toward);
        if (gap > 1.9 && abs(off) < 1) act.way += off * expDamp(3.5, dt);
        s.heading = act.way;
        s.speed = act.hit ? 1.2 : n.run * 1.2;
        s.quick = 5;
        s.turns = 0.5;
        s.open = 0.9;
        if (act.side < 0 && !act.hit && gap < n.gap + 0.9 && abs(off) < 0.6) return this.begin('slam', target);
        if (!act.hit && gap < n.gap + 0.12 && abs(off) < 0.8) {
          act.hit = true;
          act.until = t + 0.45;
          if (this.strike('pounce', target, n.gap + 0.4, act.side) && Math.random() < 0.6) return this.begin('seize', target, act.side);
        } else if (abs(off) > 1.2 || t > start + 1.8 || hypot(this.at.x, this.at.z) > this.wall - 0.5) act.until = min(act.until, t + 0.4);
        if (t > act.until) this.act = null;
      }
    },
    seize: ({ act, t, dt, at, target, s }) => {
      const n = this.nature;
      // On them: it stands as high as they do, and comes down with them as they go over.
      const lying = !!target && target.state === 'down', torso = target ? target.parts.torso.body.translation() : act.to;
      const tall = clamp01((torso.y - 0.4) / 0.75), px = lerp(torso.x, act.to.x, 0.4), pz = lerp(torso.z, act.to.z, 0.4);
      if (!target || target.dead) act.until = min(act.until, t + 0.3);
      else act.until = lying ? 2.1 : 1.5;
      const off = hypot(px - this.at.x, pz - this.at.z) - n.gap * lerp(0.64, 0.42, tall);
      s.heading = atan2(this.at.x - px, this.at.z - pz);
      s.speed = min(4.5, abs(off) * 8);
      s.along = off < 0 ? -1 : 1;
      const hold = this.grip;
      s.rear = 0.7 * tall * hold;
      s.bow = 0.9 * (1 - tall) * hold;
      s.low = 0.3 * (1 - tall);
      s.reach = hold;
      s.open = 0.16;
      for (const [i, when] of [0.14, 0.78, 1.4].entries()) {
        if (i) s.reach = min(s.reach, curve([[-0.24, 1], [-0.12, 0.45], [0, 1]], t - when)); // lets go only to bite again
        s.open = max(s.open, curve([[-0.16, 0.16], [-0.06, 1], [0, 0.9], [0.05, 0.12]], t - when));
        if (i && at(when - 0.24) && target) act.at = this.aim('seize', target);
        if (!at(when)) continue;
        act.hit = this.strike('bite', target, n.gap + 1.2, act.side, i ? 0.3 : 0.5);
        if (lying && target && !target.beast) target.knockDown(0.6);
        if (i) this.onCry?.('snarl', 1);
      }
      if (at(0.05) && target) { // the claws go in first
        const teeth = act.at;
        act.at = target.parts.torso;
        this.strike('claw', target, n.gap + 1.2, act.side, 0.25);
        act.at = teeth;
      }
      if (act.hit && act.at && target && s.reach > 0.7) { // what it has in its teeth goes where its head goes
        const force = 420 * sqrt(n.weight) * dt, shake = sin(t * 23), held = act.at.body;
        c.subVectors(this.mouth(c), tv(held.translation(), d)).multiplyScalar(5).clampLength(0, 1);
        held.applyImpulse({ x: (c.x + cos(this.yaw) * shake * 0.6) * force, y: (c.y - (lying ? 0 : 0.5)) * force, z: (c.z - sin(this.yaw) * shake * 0.6) * force }, true);
      }
      if (t >= act.until) this.act = null;
    },
    // away and to one side, eyes still on them
    dodge: ({ act, t, before, toward, s }) => {
      const n = this.nature;
      if (before === 0) {
        c.set(sin(toward), 0, cos(toward));
        this.vel.set(c.x * 0.75 + c.z * act.side * 0.8, 0, c.z * 0.75 - c.x * act.side * 0.8).multiplyScalar(4.4 * n.stride);
      }
      s.speed = t < 0.3 ? -1 : 0;
      s.low = 0.65;
      s.open = 0.4;
      if (t > 0.48) this.act = null;
    },
    bite: ({ act, t, at, target, gap, s }) => {
      const n = this.nature;
      const down = !!target && target.state === 'down';
      s.speed = t < 0.3 ? clamp((gap - n.gap + (down ? 0.3 : 0)) * 7, 0, 3.6) : 0;
      s.reach = curve([[0.08, 0], [0.24, 1], [0.36, 1], [0.6, 0]], t);
      s.lunge = curve([[0, 0], [0.12, -0.08], [0.26, 0.2], [0.58, 0]], t);
      s.bow = down ? s.reach : s.reach * 0.25;
      s.open = curve([[0, 0.1], [0.18, 0.95], [0.25, 0.9], [0.29, 0.12], [0.5, 0.2]], t);
      if (at(0.27)) this.strike('bite', target, n.gap + 0.5, act.side);
      if (t > 0.6) this.act = null;
    },
    pounce: ({ act, t, before, target, gap, s }) => {
      const n = this.nature;
      const crouch = CROUCH, T = LEAP;
      if (t < crouch) {
        s.speed = 0;
        s.low = 1;
        s.lunge = -0.12 * smooth(0, 0.3, t);
        s.open = 0.35;
      } else if (t < crouch + T) {
        if (before < crouch) { // away: at where they will be, unless they get out of the way
          const p = target ? target.parts.pelvis.body.translation() : act.to, v = target ? target.pelvisVelPre : this.vel;
          c.set(p.x + v.x * 0.22 - this.at.x, 0, p.z + v.z * 0.22 - this.at.z);
          const far = clamp(c.length() - n.gap * 0.6, 0.8, 3.9);
          this.vel.copy(c.normalize().multiplyScalar(far / T));
          this.onCry?.('lunge', 1);
        }
        const u = (t - crouch) / T;
        this.high = 4 * u * (1 - u) * ((this.kind === 'bear' ? 0.16 : 0.4) * n.stride);
        s.speed = -1;
        s.low = 0;
        s.rear = curve([[0, 0.3], [0.35, 0.22], [1, -0.12]], u);
        s.open = 0.95;
        if (!act.hit && u > 0.35 && target && gap < n.gap + 0.1) {
          act.hit = true;
          this.vel.multiplyScalar(0.45);
          if (this.strike('pounce', target, n.gap + 0.3, act.side)) return this.begin('seize', target, act.side);
        }
      } else {
        if (before < crouch + T) {
          this.high = 0;
          this.onStep?.(this.at.x, this.at.z, 1);
          this.vel.multiplyScalar(0.5);
        }
        this.high = 0;
        s.speed = 0;
        s.low = curve([[0, 0.8], [0.3, 0.1]], t - crouch - T);
        if (t > crouch + T + 0.32) this.act = null;
      }
    },
    slam: ({ act, t, at, target, gap, s }) => {
      const n = this.nature;
      s.speed = t < 0.5 ? clamp((gap - n.gap - 0.05) * 4, 0, 1.6) : 0;
      s.rear = curve([[0, 0], [0.5, 1], [0.8, 1.02], [1.0, 0.05], [1.4, 0]], t);
      s.lunge = curve([[0.75, 0], [0.98, 0.35], [1.4, 0]], t);
      s.open = curve([[0, 0.2], [0.4, 0.9], [1, 0.7], [1.3, 0.1]], t);
      if (at(0.5)) this.onCry?.('lunge', 0.9);
      if (at(0.93)) this.strike('claw', target, n.gap + 0.55, act.side);
      if (at(1.0)) this.onStep?.(this.at.x, this.at.z, 1);
      if (t > 1.45) this.act = null;
    },
    roar: ({ t, s }) => {
      s.speed = 0;
      s.rear = this.kind === 'bear' ? curve([[0, 0], [0.6, 0.95], [1.5, 0.95], [2.1, 0]], t) : 0;
      s.low = 0.15;
      // A howl comes out of a nearly closed mouth held to the sky.
      s.open = this.kind === 'wolf' ? curve([[0, 0.1], [0.4, 0.38], [2, 0.34], [2.4, 0.05]], t) : curve([[0, 0.1], [0.25, 1], [1.2, 0.95], [1.5, 0.1]], t) + 0.05 * sin(t * 50) * (t < 1.2 ? 1 : 0);
      if (t > { tiger: 1.8, wolf: 2.5, bear: 2.3 }[this.kind]) this.act = null;
    },
    // hurt: springs back
    hurt: ({ t, s }) => {
      s.speed = curve([[0, 2.6], [0.4, 0.5], [0.55, 0]], t);
      s.along = -1;
      s.low = 0.35;
      s.open = 0.7;
      if (t > 0.6) this.act = null;
    },
  };

  private move(dt: number, target: Being | null) {
    const o = this.order, n = this.nature, act = this.act, was = b.copy(this.at).clone();
    this.breath += dt * (1.6 + this.pace * 0.5 + (1 - this.hp / this.maxHp) * 2);
    if (!this.awake) { // led in
      const go = hypot(this.input.moveX, this.input.moveZ);
      o.speed = go > 0.1 ? n.walk * (this.input.sprint ? 2 : 1.15) : 0;
      if (go > 0.1) o.heading = this.yaw - atan2(this.input.moveX, this.input.moveZ);
      o.square = go <= 0.1;
      o.low = 0.12;
    }
    const toward = target ? atan2(this.at.x - target.parts.pelvis.body.translation().x, this.at.z - target.parts.pelvis.body.translation().z) : this.yaw;
    const gap = target ? this.distanceTo(target) : 9;
    const s: Stance = { speed: o.speed, heading: o.square && target ? toward : o.heading, along: 1, turns: 1, quick: 3.2, low: o.low, rear: 0, lunge: 0, bow: 0, reach: 0, open: 0.06 + 0.04 * sin(this.breath) };
    if (act) {
      const before = act.t, t = (act.t += dt), at = (when: number) => before < when && t >= when;
      if (act.kind !== 'pounce' || !this.flying) s.heading = toward;
      if (act.at && act.kind !== 'roar') act.to.lerp(tv(act.at.body.translation(), c), expDamp(16, dt));
      this.moves[act.kind]({ act, t, before, dt, at, target, toward, gap, s });
      if (this.act && this.act !== act) return; // it went straight into another move
    }
    const lame = this.limbs.reduce((sum, l) => sum + l.lame, 0);
    if (s.speed >= 0) {
      s.speed *= 1 - 0.35 * min(1, lame);
      const off = turn(this.yaw, s.heading), most = (s.speed > 2.5 ? 2.6 : 3) * s.turns;
      this.yawVel += (clamp(off * 5, -most, most) - this.yawVel) * expDamp(9, dt);
      // Goes where it points: slows for a sharp turn.
      const go = s.along * s.speed * max(s.along < 0 ? 1 : 0.15, cos(clamp(off, -1.5, 1.5)));
      if (act && act.kind !== 'charge') s.quick = 11;
      c.set(-sin(this.yaw) * go, 0, -cos(this.yaw) * go);
      this.vel.lerp(c, expDamp(s.quick, dt));
    } else this.yawVel *= 1 - expDamp(6, dt);
    this.yaw += this.yawVel * dt;
    this.qYaw.setFromAxisAngle(UP, this.yaw);
    this.hipYaw += turn(this.hipYaw, this.yaw) * expDamp(2.2 + 2.4 * this.vel.length(), dt);
    this.hipYaw = this.yaw - clamp(turn(this.hipYaw, this.yaw), -0.65, 0.65);
    this.at.addScaledVector(this.vel, dt).addScaledVector(this.knock, dt);
    this.knock.multiplyScalar(1 - expDamp(5, dt));
    this.flinch.multiplyScalar(1 - expDamp(6, dt));
    if (act?.kind !== 'pounce') this.high = max(0, this.high - 2.6 * dt);
    if (target && target.state !== 'down' && !this.flying && act?.kind !== 'seize') { // bodies do not pass through each other
      const p = target.parts.pelvis.body.translation(), dx = this.at.x - p.x, dz = this.at.z - p.z, r = hypot(dx, dz), room = n.gap - 0.12;
      if (r < room && r > 1e-3) {
        this.at.x += (dx / r) * (room - r) * 0.2;
        this.at.z += (dz / r) * (room - r) * 0.2;
      }
    }
    const r = hypot(this.at.x, this.at.z);
    if (r > this.wall) this.at.multiplyScalar(lerp(1, this.wall / r, 0.2));
    this.pelvisVelPre.subVectors(this.at, was).divideScalar(dt);
    this.pace = this.pelvisVelPre.length();

    const k = (rate: number) => expDamp(rate, dt), fast = act ? 18 : 5;
    this.low += (s.low - this.low) * k(act ? 9 : 4);
    this.rear += (s.rear - this.rear) * k(20);
    this.lunge += (s.lunge - this.lunge) * k(24);
    this.bow += (s.bow - this.bow) * k(16);
    this.reach += (s.reach - this.reach) * k(24);
    this.jawWant = s.open;
    this.jaw += (this.jawWant - this.jaw) * k(26);
    this.look(target, k(fast), act);
    this.walk(dt);
  }

  /** Head and neck: eyes on the enemy, low when stalking, stretched out for a bite. */
  private look(target: Being | null, k: number, act: Beast['act']) {
    let yaw = 0, pitch = 0;
    if (target) {
      const p = target.headPos(c), away = hypot(p.x - this.at.x, p.z - this.at.z);
      yaw = clamp(turn(this.yaw, atan2(this.at.x - p.x, this.at.z - p.z)), -1.25, 1.25);
      pitch = clamp(atan2(p.y * 0.72 - this.J.head[1] + this.low * 0.2, max(away, 0.8)), -0.5, 0.55);
      if (act?.kind === 'roar') pitch = this.kind === 'wolf' ? 0.85 : 0.12;
      const biting = act?.kind === 'bite' || act?.kind === 'tug' || act?.kind === 'maul' || act?.kind === 'seize';
      this.bite.copy(biting ? act.to : p);
      if ((act?.kind === 'tug' || act?.kind === 'seize') && act.hit) this.bite.add(d.set(cos(this.yaw), 0, -sin(this.yaw)).multiplyScalar(sin((act.t - 0.25) * 24) * 0.14)); // shakes it
    }
    this.lookYaw += (yaw - this.lookYaw) * k;
    this.lookPitch += (pitch - this.lookPitch) * k;
    const neck = act?.kind === 'roar' ? (this.kind === 'wolf' ? 0.4 : 0.22) : act?.kind === 'pounce' ? 0.05 : -0.1 - 0.5 * this.low - 0.09 * clamp01(this.pace / 3);
    this.neck += (neck - this.neck) * k;
  }

  /** Put the paws down one after another. */
  private walk(dt: number) {
    if (this.flying) {
      for (const l of this.limbs) l.step = -1;
      return;
    }
    const v = this.pelvisVelPre, run = smooth(2.6, 4, this.pace), trot = smooth(1.5, 2.1, this.pace) * (1 - run), scale = this.nature.stride;
    const long = scale * curve([[0, 0.75], [1.2, 1.25], [2.5, 1.7], [5.5, 2.7]], this.pace);
    const turning = abs(this.yawVel) * 0.5, moving = this.pace + turning > 0.12;
    const rate = max((this.pace + turning) / long, 1.15), swing = curve([[0, 0.34], [1.5, 0.4], [3, 0.55], [5, 0.64]], this.pace);
    let settle = false;
    for (const l of this.limbs) if (l.step < 0 && this.homeOf(l, c).setY(0).distanceTo(l.at) > 0.07 * scale) settle = true;
    const busy = this.limbs.some((l) => l.step >= 0);
    if (moving || settle || busy) this.phase = (this.phase + rate * dt) % 1;
    const T = 1 / rate;
    for (const l of this.limbs) {
      const offs = run > 0.5 ? GALLOP : trot > 0.5 ? TROT : WALK;
      const own = (this.phase + offs[l.i]) % 1, home = this.homeOf(l, c).setY(0), off = home.distanceTo(l.at);
      if (l.step < 0) {
        l.at.y = 0;
        l.lift += (0 - l.lift) * expDamp(30, dt);
        const due = own < swing && own > 0 && own < 0.2;
        if ((due && (moving || off > 0.07 * scale)) || off > 0.42 * scale) {
          l.from.copy(l.at);
          l.step = 0;
        }
        // Rolls up onto the toes as the leg trails.
        const back = d.subVectors(l.at, home).dot(e.set(sin(this.yaw), 0, cos(this.yaw)));
        l.roll += (clamp01(back / (0.4 * scale)) - l.roll) * expDamp(20, dt);
        continue;
      }
      l.step += dt / (T * swing);
      const s = min(1, l.step), ahead = T * (1 - swing) * 0.5 + (1 - s) * T * swing;
      d.copy(home).addScaledVector(v, min(ahead, 0.5));
      l.at.lerpVectors(l.from, d, smooth(0, 1, s));
      l.at.y = sin(PI * min(1, s * 1.08)) * (0.075 + 0.05 * run + 0.02 * trot) * scale;
      if (l.at.y < 0) l.at.y = 0;
      l.lift = sin(PI * s);
      l.roll = lerp(1, 0, smooth(0.35, 0.9, s));
      if (s >= 1) {
        l.at.y = 0;
        l.step = -1;
        if (this.pace > 0.3) this.onStep?.(l.at.x, l.at.z, clamp(0.12 + this.pace * 0.09, 0, 0.6) * sqrt(this.nature.weight) * 0.6);
      }
    }
  }

  // ---------------------------------------------------------------- the pose

  private on(name: string, of: string) {
    const j = this.joints[name], o = this.joints[of];
    j.p.subVectors(j.rest, o.rest).applyQuaternion(o.q).add(o.p);
    return j;
  }

  /** From the paws and the state of the body to every bone. */
  private solve(dt: number, target: Being | null) {
    this.hold = target && this.act?.kind === 'seize' ? target.parts.torso : null;
    const J = this.J, B = this.joints, scale = this.nature.stride, w = this.phase * PI * 2, run = smooth(2.6, 4, this.pace), going = clamp01(this.pace / 0.8) * (1 - run);
    const cycle = sin(w), air = this.flying;
    // Hips and chest rise and fall over the legs that carry them.
    const bobF = going * 0.012 * cos(w * 2) + run * 0.05 * sin(w + 2.2), bobH = going * 0.012 * cos(w * 2 + 1.6) + run * 0.055 * sin(w + 0.6);
    let dipF = 0, dipH = 0, side = 0;
    for (const l of this.limbs) {
      if (l.lame < 0.05 || l.step >= 0) continue; // drops off a hurt leg
      if (l.front) dipF += l.lame * 0.07;
      else dipH += l.lame * 0.06;
      side += l.side * l.lame * 0.05;
    }
    const drop = this.low * 0.17 * scale, breathe = 0.005 * sin(this.breath);
    const flex = run * 0.24 * sin(w + 1.1) + (air ? 0.12 : 0);
    this.bend += (flex - this.bend) * expDamp(14, dt);
    this.lean += (clamp(this.yawVel * this.pace * 0.035, -0.2, 0.2) + side - this.lean) * expDamp(8, dt);

    const long = J.chest[2] - J.hips[2], hips = B.Hips, chest = B.Chest;
    const mid = this.yaw + turn(this.yaw, this.hipYaw) * 0.5;
    const hipY = J.hips[1] - drop * 0.9 + bobH - dipH + this.high - this.rear * 0.1 * scale, chestY = J.chest[1] - drop - this.bow * 0.26 * scale + bobF - dipF + this.high + breathe;
    hips.p.set(this.at.x + sin(mid) * long, hipY, this.at.z + cos(mid) * long);
    const level = atan2(chestY - J.chest[1] - (hipY - J.hips[1]), long), up = clamp(level + this.rear * 1.05, -0.6, 1.15);
    const shorter = long * (1 - 0.05 * abs(this.bend));
    // The chest swings up over the hips when it rears.
    const rest = J.chest[1] - J.hips[1];
    chest.p.set(-sin(mid) * (cos(up) * shorter + this.lunge) + sin(mid) * rest * sin(up), sin(up) * shorter + rest * cos(up), -cos(mid) * (cos(up) * shorter + this.lunge) + cos(mid) * rest * sin(up)).add(hips.p);
    const f = this.flinch, knockYaw = (f.x * cos(this.yaw) - f.z * sin(this.yaw)) * 0.25;
    chest.q.setFromAxisAngle(UP, this.yaw - knockYaw + going * 0.05 * cycle).multiply(qa.setFromAxisAngle(X, up * 0.95 - this.bend)).multiply(qb.setFromAxisAngle(FRONT, this.lean + going * 0.035 * cos(w)));
    hips.q.setFromAxisAngle(UP, this.hipYaw + knockYaw * 0.4 - going * 0.06 * cycle).multiply(qa.setFromAxisAngle(X, up * 0.9 + this.bend)).multiply(qb.setFromAxisAngle(FRONT, this.lean * 0.8 - going * 0.045 * cos(w)));
    const spine = B.Spine;
    this.on('Spine', 'Chest');
    a.copy(spine.p);
    this.on('Spine', 'Hips');
    const share = (J.mid[2] - J.hips[2]) / long;
    spine.p.lerp(a, share).addScaledVector(UP, this.bend * -0.12);
    spine.q.slerpQuaternions(hips.q, chest.q, share);

    // Neck and head: shared between the look and the reach of a bite.
    const neck = this.on('Neck', 'Chest'), tip = up * 0.75; // the head stays level while the chest tips
    neck.q.setFromAxisAngle(UP, this.yaw + this.lookYaw * 0.55).multiply(qa.setFromAxisAngle(X, up - tip + this.neck + this.lookPitch * 0.35 - run * 0.1 * sin(w + 2.4) + f.y * 0.3));
    const head = B.Head;
    head.q.setFromAxisAngle(UP, this.yaw + this.lookYaw).multiply(qa.setFromAxisAngle(X, this.lookPitch - (this.act?.kind === 'roar' ? 0 : 0.12) + f.length() * 0.25)).multiply(qb.setFromAxisAngle(FRONT, knockYaw * 1.2 + this.reach * 0.3 * (this.act?.side ?? 1)));
    if (this.reach > 0.01) {
      const line = b.subVectors(this.bite, neck.p), was = c.subVectors(head.rest, neck.rest);
      qc.setFromAxisAngle(UP, atan2(-line.x, -line.z));
      const pitch = clamp(atan2(line.y, hypot(line.x, line.z)), -1.15, 0.6);
      neck.q.slerp(qa.copy(qc).multiply(qb.setFromAxisAngle(X, pitch - atan2(was.y, -was.z))), this.reach * 0.85);
      head.q.slerp(qc.multiply(qb.setFromAxisAngle(X, pitch)), this.reach * 0.8);
    }
    this.on('Head', 'Neck');
    this.on('Jaw', 'Head').q.copy(head.q).multiply(qa.setFromAxisAngle(X, -this.jaw * 0.62));

    for (const l of this.limbs) this.solveLimb(l);
  }

  /** Shoulder or hip to paw. */
  private hold: Part | null = null;
  private solveLimb(l: Limb) {
    const B = this.joints, s = l.side > 0 ? 'R' : 'L', scale = this.nature.stride, act = this.act, body = l.front ? B.Chest : B.Hips;
    const root = this.on(l.root, l.front ? 'Chest' : 'Hips'), paw = d.copy(l.at), toBody = qc.copy(body.q);
    let roll = l.roll, free = 0;
    if (this.flying || (!l.front && this.high > 0)) { // stretched out in the air: forelegs before it, hind legs behind
      const u = act?.kind === 'pounce' ? clamp01((act.t - CROUCH) / LEAP) : 1;
      const fwd = l.front ? curve([[0, 0.1], [0.3, 0.42], [1, 0.3]], u) : curve([[0, -0.42], [0.5, -0.3], [1, 0.22]], u), y = l.front ? curve([[0, -0.4], [0.35, -0.2], [1, -0.62]], u) : curve([[0, -0.6], [0.5, -0.42], [1, -0.55]], u);
      paw.copy(l.home).add(e.set(0, y * scale, -fwd * scale)).applyQuaternion(toBody).add(body.p);
      paw.y = max(0, paw.y);
      l.at.copy(paw);
      roll = l.front ? 0.2 : 0.8;
      free = 1;
    } else if (l.front && this.rear > 0.35) { // forelegs hang when it stands up
      const k = smooth(0.35, 0.7, this.rear);
      e.copy(l.home).add(c.set(0, -0.42 * scale, -0.18 * scale)).applyQuaternion(toBody).add(body.p);
      if (act?.kind === 'slam') e.lerp(c.copy(act.to).addScaledVector(X.clone().applyQuaternion(this.qYaw), l.side * 0.16), smooth(0.78, 0.94, act.t));
      paw.lerp(e, k);
      free = k;
      if (k > 0.6) l.step = -1;
      if (k > 0.6) l.at.copy(paw).setY(0);
      roll = lerp(roll, 0.6, k);
    }
    const into = l.front ? this.blow(l.side) : -1;
    if (act && into >= 0) {
      const t = into, k = curve([[0, 0], [0.12, 1], [0.44, 1], [0.64, 0]], t);
      const x = curve([[0, 0.16], [0.18, 0.4], [0.27, 0.1], [0.37, -0.3], [0.6, 0]], t), y = curve([[0, -0.45], [0.18, -0.06], [0.3, -0.04], [0.4, -0.3], [0.6, -0.6]], t), z = curve([[0, 0.2], [0.18, 0.28], [0.3, 0.72], [0.4, 0.62], [0.6, 0.2]], t);
      e.set(x * l.side * scale, y * scale + 0.1, -z * scale).applyQuaternion(toBody).add(body.p);
      // Through what it is aimed at, not past it.
      e.lerp(act.to, curve([[0.18, 0], [LANDS, 0.75], [0.42, 0]], t));
      paw.lerp(e, k);
      free = max(free, k);
      roll = lerp(roll, -0.5 + 1.2 * smooth(0.2, 0.4, t), k);
      l.at.set(paw.x, k > 0.05 ? paw.y : 0, paw.z);
      if (k > 0.05) l.step = -1;
      if (t > 0.6) l.at.y = 0;
    }
    const grip = l.front ? this.grip : 0;
    if (grip > 0 && this.hold) { // a paw on either shoulder
      const torso = this.hold.body, side = c.set(cos(this.yaw), 0, -sin(this.yaw));
      e.copy(tv(torso.translation(), e)).addScaledVector(side, l.side * 0.17).add(b.set(sin(this.yaw) * 0.12, 0.14, cos(this.yaw) * 0.12));
      paw.lerp(e, grip);
      free = max(free, grip);
      roll = lerp(roll, 0.15, grip);
      l.at.copy(paw);
      l.step = -1;
    }
    if (act?.kind === 'maul' && l.front && l.side === act.side) { // holds them down with one paw
      const k = curve([[0.1, 0], [0.35, 1], [1.6, 1], [1.8, 0]], act.t);
      paw.lerp(e.copy(act.to).setY(act.to.y + 0.1), k);
      l.at.set(paw.x, k > 0.05 ? paw.y : 0, paw.z);
      l.step = -1;
    }
    if (l.front) { // the shoulder blade slides over the ribs and stands up over a loaded leg
      const load = this.flying ? 0 : 1 - l.lift, along = e.subVectors(paw, root.p).applyQuaternion(qa.copy(body.q).invert()).z;
      root.p.add(e.set(0, (load - 0.5) * 0.03 * scale + this.low * 0.05 * scale, clamp(along, -0.4, 0.4) * 0.16).applyQuaternion(body.q));
      const blade = this.on('Scap' + s, 'Chest');
      blade.p.add(e.set(0, (load - 0.5) * 0.026 * scale + this.low * 0.045 * scale, 0).applyQuaternion(body.q));
      const was = b.subVectors(root.rest, blade.rest).normalize(), is = e.subVectors(root.p, blade.p).applyQuaternion(qa.copy(body.q).invert()).normalize();
      blade.q.copy(body.q).multiply(qa.setFromUnitVectors(was, is));
    }
    // The last bone stands over the paw and rolls forward over it as the leg trails, or folds back as it swings.
    const face = l.front ? this.yaw : this.hipYaw, low = B[l.low];
    qb.setFromAxisAngle(UP, face);
    const reachBack = clamp(e.subVectors(root.p, paw).applyQuaternion(qa.copy(qb).invert()).z, -0.5, 0.5);
    const tilt = (l.front ? -0.95 : -0.55) * roll + reachBack * (l.front ? 0.5 : 0.9);
    low.q.copy(qb).multiply(qa.setFromAxisAngle(X, tilt * (1 - 0.3 * free)));
    const ankle = e.copy(l.tail).applyQuaternion(low.q).add(paw).add(b.set(0, l.front ? this.J.palm[1] : this.J.toe[1], 0));

    // Two bones between there and the shoulder.
    const line = c.subVectors(ankle, root.p), most = (l.l1 + l.l2) * 0.995;
    let far = line.length();
    if (far > most) {
      line.multiplyScalar(most / far);
      far = most;
      ankle.addVectors(root.p, line);
    }
    far = max(far, abs(l.l1 - l.l2) + 0.02);
    line.normalize();
    // Knees point the way it faces even when its back is upright, or they would fold the wrong way.
    const pole = b.set(l.side * 0.12, 0, l.front ? 1 : -1).applyQuaternion(l.front || this.flying ? body.q : qb);
    const x = (l.l1 * l.l1 - l.l2 * l.l2 + far * far) / (2 * far), y = sqrt(max(0, l.l1 * l.l1 - x * x));
    const bent = fy.copy(pole).addScaledVector(line, -pole.dot(line)).normalize();
    const mid = B[l.mid], out = bent.clone();
    mid.p.copy(root.p).addScaledVector(line, x).addScaledVector(out, y);
    frame(a.subVectors(mid.p, root.p), pole, root.q).multiply(l.r1);
    frame(a.subVectors(ankle, mid.p), pole, mid.q).multiply(l.r2);
    low.p.copy(ankle);
    if (l.end) {
      const toes = this.on(l.end, l.low);
      toes.q.copy(qb).multiply(qa.setFromAxisAngle(X, tilt * 0.25 * free - (free > 0.5 ? 0.5 : 0)));
    }
  }

  // ---------------------------------------------------------------- the tail

  private layTail() {
    const hips = this.joints.Hips;
    this.J.tail.forEach((p, i) => this.tailP[i].copy(P(p)).sub(hips.rest).applyQuaternion(hips.q).add(hips.p));
  }

  /** Hangs, sways and lashes; dragged along by the hips. */
  private swingTail(dt: number) {
    const hips = this.joints.Hips, n = this.tailP.length, lash = this.dead ? 0 : 0.1 + 0.25 * (this.act ? 1 : 0) + 0.1 * this.low;
    const t = this.breath * 1.1;
    for (let i = 0; i < n; i++) {
      const p = this.tailP[i], v = this.tailV[i], goal = a.copy(P(this.J.tail[i])).sub(hips.rest);
      if (!this.dead) {
        const u = i / (n - 1);
        goal.x += sin(t * 1.3 - u * 2.4) * lash * u * u;
        goal.y += (this.pace > 2.5 ? 0.35 : 0.04 * sin(t * 0.7 - u * 2)) * u;
      }
      goal.applyQuaternion(hips.q).add(hips.p);
      if (i === 0) {
        p.copy(goal);
        continue;
      }
      const was = b.copy(p), stiff = this.dead ? 0 : 90 / (1 + i * 0.6);
      v.addScaledVector(goal.sub(p), stiff * dt).multiplyScalar(1 - (this.dead ? 1.5 : 7) * dt);
      if (this.dead) v.y -= 9.8 * dt;
      p.addScaledVector(v, dt);
      const before = this.tailP[i - 1], length = P(this.J.tail[i]).distanceTo(P(this.J.tail[i - 1]));
      p.sub(before).setLength(length).add(before);
      p.y = max(0.035, p.y);
      v.subVectors(p, was).divideScalar(dt).clampLength(0, 8);
      if (this.dead && p.y < 0.04) v.multiplyScalar(0.8);
    }
    this.tail.forEach((name, i) => {
      const j = this.joints[name];
      j.p.copy(this.tailP[i]);
      a.subVectors(P(this.J.tail[i + 1]), P(this.J.tail[i])).normalize();
      b.subVectors(this.tailP[i + 1], this.tailP[i]).normalize().applyQuaternion(qa.copy(hips.q).invert());
      j.q.copy(hips.q).multiply(qb.setFromUnitVectors(a, b));
    });
  }

  // ---------------------------------------------------------------- dead

  private fall(dt: number) {
    this.limpFor += dt;
    const tone = max(0, 1 - this.limpFor / 0.7);
    for (const t of this.ties) { // joints only bend so far, and stiffen for a moment before they let go
      const one = t.a.body, two = t.b.body;
      const rel = qa.copy(tq(one.rotation(), qb)).invert().multiply(tq(two.rotation(), qc));
      if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
      const angle = 2 * Math.acos(clamp(rel.w, -1, 1)), over = max(0, angle - t.most * (1 - 0.4 * tone));
      a.set(rel.x, rel.y, rel.z);
      if (a.lengthSq() > 1e-8) a.normalize().applyQuaternion(qb);
      const wa = one.angvel(), wb = two.angvel();
      b.set(wb.x - wa.x, wb.y - wa.y, wb.z - wa.z);
      const k = t.hold * (this.kind === 'wolf' ? 0.35 : this.kind === 'bear' ? 1.8 : 1);
      a.multiplyScalar(-over * k * 5).addScaledVector(b, -k * (0.045 + 0.08 * tone)).multiplyScalar(dt);
      two.applyTorqueImpulse(a, true);
      one.applyTorqueImpulse(a.negate(), true);
    }
    if (this.limpFor > 9) for (const s of this.solids) if (hypot(s.body.linvel().x, s.body.linvel().y, s.body.linvel().z) < 0.05) s.body.sleep();
    for (const s of this.solids) {
      const j = this.joints[s.bone];
      tq(s.body.rotation(), j.q);
      j.p.copy(s.centre).negate().applyQuaternion(j.q).add(s.body.translation() as THREE.Vector3Like);
    }
    const B = this.joints;
    this.on('Spine', 'Chest');
    a.copy(B.Spine.p);
    this.on('Spine', 'Hips').p.lerp(a, 0.5);
    B.Spine.q.slerpQuaternions(B.Hips.q, B.Chest.q, 0.5);
    this.jaw += (0.42 - this.jaw) * expDamp(2, dt);
    this.on('Jaw', 'Head').q.copy(B.Head.q).multiply(qa.setFromAxisAngle(X, -this.jaw * 0.62));
    for (const l of this.limbs) {
      const s = l.side > 0 ? 'R' : 'L';
      if (l.front) {
        this.on('Scap' + s, 'Chest').q.copy(B.Chest.q);
        this.on(l.low, l.mid).q.copy(B[l.mid].q).multiply(qa.setFromAxisAngle(X, -0.55));
      } else this.on(l.end, l.low).q.copy(B[l.low].q).multiply(qa.setFromAxisAngle(X, -0.4));
    }
    this.at.set(this.parts.pelvis.body.translation().x, 0, this.parts.pelvis.body.translation().z);
  }

  /** Between its teeth. */
  private mouth(out: THREE.Vector3) {
    const head = this.parts.head as Solid;
    return out.copy(head.axis).multiplyScalar(head.half + head.radius * 0.5).applyQuaternion(tq(head.body.rotation(), qa)).add(head.body.translation() as THREE.Vector3Like);
  }

  /** Look for somebody where the paw or the jaws come down. */
  private strike(kind: 'claw' | 'bite' | 'pounce', target: Being | null, reach: number, side: -1 | 1, hard = 1): boolean {
    const part = this.act?.at;
    if (!target || target.dead || !part) return false;
    const p = target.parts.pelvis.body.translation();
    const dx = p.x - this.at.x, dz = p.z - this.at.z, far = hypot(dx, dz), off = abs(turn(this.yaw, atan2(-dx, -dz)));
    if (far > reach || (off > 0.75 && kind !== 'pounce' && this.act?.kind !== 'seize')) return false;
    const at = tv(part.body.translation(), new V());
    const from = kind === 'claw' ? new V(cos(this.yaw) * side, 0, -sin(this.yaw) * side) : new V();
    const dir = kind === 'claw' ? from.negate().multiplyScalar(0.8).add(new V(dx, 0, dz).normalize().multiplyScalar(0.7)).normalize() : new V(dx, 0, dz).normalize();
    at.addScaledVector(new V(-dx, 0, -dz).normalize(), 0.1);
    this.onStrike?.(kind, target, part, at, dir, hard * (1 - 0.3 * clamp01(this.limbs[side > 0 ? 0 : 1].lame)));
    return true;
  }

  // ---------------------------------------------------------------- marks and drawing

  private surface(s: Solid, point: THREE.Vector3) {
    const inv = tq(s.body.rotation(), new Q()).invert(), local = point.clone().sub(s.body.translation() as THREE.Vector3Like).applyQuaternion(inv);
    const along = clamp(local.dot(s.axis), -s.half, s.half), out = local.clone().addScaledVector(s.axis, -along);
    if (out.lengthSq() < 1e-5) out.set(1, 0, 0);
    out.normalize();
    const at = s.axis.clone().multiplyScalar(along).addScaledVector(out, s.radius), up = UP.clone().applyQuaternion(inv);
    up.addScaledVector(out, -up.dot(out));
    if (up.lengthSq() < 0.05) up.copy(s.axis).addScaledVector(out, -s.axis.dot(out));
    return { local: at, out, up: up.normalize(), inv };
  }

  addBlood(part: Part, point: THREE.Vector3, size: number, line: THREE.Vector3 | null, cut: number) {
    const s = part as Solid, { local, out, up, inv } = this.surface(s, point);
    let angle = 0;
    if (line) {
      const l = line.clone().applyQuaternion(inv), x = new V().crossVectors(up, out).normalize();
      angle = atan2(l.dot(new V().crossVectors(out, x)), l.dot(x));
    }
    this.stains.add('wound', s.group, local, up, out, size * 1.15, cut, angle);
  }
  addScratch(part: Part, point: THREE.Vector3, line: THREE.Vector3, length: number) { this.addBlood(part, point, 0.02, line, length * 0.5); }
  /** Blood round the mouth. */
  bloodyJaws() {
    const head = this.parts.head as Solid, tip = head.axis.clone().multiplyScalar(head.half + head.radius * 0.6);
    this.stains.add('spray', head.group, tip.add(new V(0, -0.05, 0)), new V(0, 1, 0), new V(0, 0, -1), rand(0.05, 0.08));
  }

  updateStains(dt: number) { this.stains.update(dt); }

  sync(alpha = 1) {
    const { bones } = this.figure;
    for (const [name, j] of Object.entries(this.joints)) {
      const w = bones[name].matrixWorld;
      w.compose(a.lerpVectors(j.p0, j.p, alpha), qa.slerpQuaternions(j.q0, j.q, alpha), b.set(1, 1, 1));
      for (const child of bones[name].children) if (child instanceof THREE.Mesh) child.matrixWorld.copy(w);
    }
    for (const s of this.solids) {
      m5.copy(bones[s.bone].matrixWorld).decompose(s.group.position, s.group.quaternion, c);
      s.group.position.add(a.copy(s.centre).applyQuaternion(s.group.quaternion));
    }
  }

  /** Forelegs and jaws, for the smear of fast movement. */
  trace(each: (key: object, from: THREE.Vector3, to: THREE.Vector3, thick: number, thickEnd: number) => void) {
    for (const l of this.limbs) if (l.front || this.pace > 2.5) {
      const m = this.figure.bones[l.mid].matrixWorld.elements, n = this.figure.bones[l.low].matrixWorld.elements;
      each(l, c.set(m[12], m[13], m[14]), d.set(n[12], n[13], n[14]), 0.05, 0.06);
    }
  }

  removeVisuals() {
    this.scene.remove(this.figure.root);
    this.figure.dispose();
    this.stains.dispose();
  }
  hidePieces(): THREE.Object3D[] { return []; }
  dispose() {
    this.removeVisuals();
    for (const h of this.handles) this.registry.delete(h);
    for (const s of this.solids) this.world.removeRigidBody(s.body);
  }
}
