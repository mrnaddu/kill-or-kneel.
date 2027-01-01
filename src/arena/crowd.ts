import * as THREE from 'three';
import { crowdMaterial, crowdTime, figure, HEADGEAR, HELD, type Figure, type Headgear } from './crowdbody';
import { skinTone } from '../fighter/outfit';
import { clamp, expDamp, pick, rand } from '../core/maths';

/**
 * The townsfolk round the ring. Each has a favourite, a temper and a way of standing; they watch the fight, talk to their
 * neighbours, and answer what happens in it a moment later, one after another, as people do.
 */
const CLOTH = [0x4a3f2f, 0x5a3a28, 0x3d4730, 0x4a3b4e, 0x6b2a22, 0x2f3d55, 0x6b6048, 0x3e3832, 0x5e4226, 0x66614f, 0x7a6233, 0x4d5a5c];
const SKIN = [0xe8bf9a, 0xd6a47c, 0xdcae86, 0xb07e58, 0x8a5a3c, 0xf1cfb0, 0xe3b48e];
const HAIRS = [0x1c1510, 0x2e2118, 0x4a3220, 0x6b4a2b, 0x7d5a30, 0x8f8a80];
const LINEN = [0xa9a08a, 0x8f846e, 0x6b5640, 0x54432f, 0x6a3a32, 0x465040, 0x3b475c];
const WOOL = [0x5b4632, 0x44372b, 0x55302a, 0x3a4334, 0x2f3947, 0x4a4038];
const FAVOUR = { player: [0x8a1f1a, 0x9c3a22], enemy: [0xa07a2a, 0x2c4468] };

type Side = 'player' | 'enemy';
type Rest = 'hang' | 'crossed' | 'hips' | 'rail' | 'clasped' | 'chin' | 'hold';
type Act = 'cheer' | 'fist' | 'clap' | 'call' | 'shock' | 'cover' | 'point' | 'shake' | 'wave' | 'crane' | 'beat' | 'slump';
/** What can happen in the ring. */
type Happening = 'hit' | 'clash' | 'gore' | 'kill' | 'down' | 'enter';
type Voice = 'roar' | 'ooh' | 'groan' | 'gasp' | 'beat' | 'claps';

// Sixteen numbers a person, in the order crowdbody.ts reads them.
const RX = 0, RY = 1, RZ = 2, MOUTH = 3, LX = 4, LY = 5, LZ = 6, CURL = 7, YAW = 8, PITCH = 9, TWIST = 10, LEAN = 11, SWAY = 12, JUMP = 13, KNEE = 14, TILT = 15, N = 16;
/** How quickly each moves, relative to the person's own pace: hands and mouth quick, trunk slow. */
const PACE = [1.4, 1.4, 1.4, 2, 1.4, 1.4, 1.4, 1.5, 0.9, 0.9, 0.5, 0.55, 0.35, 1, 1.6, 0.6];
/** Seconds between the beats of a chant. */
const BEAT = 0.62;

interface Person {
  pos: THREE.Vector3; yaw: number; tall: number; fan: Side; zeal: number; pace: number; phase: number; right: boolean;
  held: keyof typeof HELD | null; rail: boolean;
  rest: Rest; restFor: number; act: Act | null; t: number; lasts: number; power: number;
  /** What they are about to do, and when it gets to them. */
  next: { act: Act; at: number; lasts: number; power: number }[];
  glance: number; glanceFor: number; chat: number;
  /** A cap thrown in the air: seconds until it goes up, and seconds since. */
  throwing: number; toss: number;
  at: Float32Array; v: Float32Array;
}

export class Crowd {
  /** What they are watching. */
  readonly focus = new THREE.Vector3(0, 1, 0);
  /** Two fighters alive and at it, so silence between them is worth a chant. */
  fighting = false;
  /** Told whenever many of them make the same sound at once. */
  onVoice: ((voice: Voice, power: number) => void) | null = null;
  private readonly people: Person[] = [];
  private readonly batches: { who: Person[]; hat: boolean; moving: THREE.InstancedBufferAttribute[] }[] = [];
  private excitement = 0.2;
  private time = 0;
  private quiet = 0;
  /** A chant: beats left, and time to the next one. */
  private readonly chant = { left: 0, t: 0, for: 'player' as Side };
  private readonly voiced = new Map<Voice, number>();
  private readonly goal = new Float32Array(N);

  /** Spots are feet positions, on the stands or along the rails; those in `front` can lean on them. */
  constructor(scene: THREE.Scene, spots: { p: THREE.Vector3; front: boolean }[]) {
    const bodies: Record<Figure, Person[]> = { tunic: [], coat: [], gown: [] };
    const heads = Object.fromEntries(Object.keys(HEADGEAR).map((k) => [k, []])) as unknown as Record<Headgear, Person[]>;
    const held = { pennant: [] as Person[], mug: [] as Person[] };
    const looks = new Map<Person, { cloth: THREE.Color; skin: THREE.Color; hair: THREE.Color; hat: THREE.Color; look: number[] }>();
    for (const { p: pos, front } of spots) {
      const woman = Math.random() < 0.36, child = front && Math.random() < 0.14, old = !child && Math.random() < 0.2;
      const kind: Figure = woman ? 'gown' : !child && Math.random() < 0.38 ? 'coat' : 'tunic', carries = child ? 1 : Math.random();
      const p: Person = {
        pos: pos.clone(), yaw: Math.atan2(pos.x, pos.z) + rand(-0.2, 0.2), tall: child ? rand(0.64, 0.8) : woman ? rand(0.88, 0.98) : rand(0.94, 1.06),
        fan: Math.random() < 0.6 ? 'player' : 'enemy', zeal: old ? rand(0.25, 0.7) : rand(0.5, 1.25), pace: rand(9, 15) * (old ? 0.75 : 1), phase: rand(0, 40), right: Math.random() < 0.7,
        held: carries < 0.08 ? 'pennant' : carries < 0.15 && !front ? 'mug' : null, rail: front,
        rest: 'hang', restFor: 0, act: null, t: 0, lasts: 0, power: 0, next: [], glance: 0, glanceFor: rand(1, 9), chat: 0, toss: -1, throwing: 0,
        at: new Float32Array(N), v: new Float32Array(N),
      };
      this.people.push(p);
      this.settle(p);
      bodies[kind].push(p);
      if (p.held) held[p.held].push(p);
      const wear = (options: [Headgear, number][]) => {
        let r = Math.random();
        for (const [k, share] of options) if ((r -= share) < 0) return k;
        return options[0][0];
      };
      const hat = woman ? wear([['veil', 0.45], ['long', 0.35], ['coif', 0.2]]) : wear([['short', 0.4], ['hood', 0.2], ['cap', 0.17], ['straw', 0.12], ['coif', 0.11]]);
      heads[hat].push(p);
      const hair = new THREE.Color(old ? pick([0x8f8a80, 0xb3aea2, 0x6f675c]) : pick(HAIRS));
      const dye = hat === 'straw' ? [0x9a8250, 0x7d6840] : hat === 'veil' || hat === 'coif' ? [0xb3aa94, 0x9a917c, 0x8a7a62] : hat === 'hood' ? WOOL : LINEN;
      looks.set(p, {
        cloth: new THREE.Color(pick(CLOTH)).multiplyScalar(rand(0.6, 1.05)), skin: skinTone(pick(SKIN)), hair,
        hat: hat === 'short' || hat === 'long' ? hair : new THREE.Color(pick(dye)).multiplyScalar(rand(0.75, 1.1)),
        // Any number, beard, how pale the hose or apron is, and whether there is an apron.
        look: [Math.random(), woman || child ? 0 : Math.random() < 0.55 ? rand(0.55, 1) : rand(0, 0.25), Math.random() ** 1.5, +(woman && Math.random() < 0.6)],
      });
    }

    const at = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), size = new THREE.Vector3();
    const place = (im: THREE.InstancedMesh, who: Person[]) => {
      who.forEach((p, i) => im.setMatrixAt(i, at.compose(p.pos, q.setFromAxisAngle(up, p.yaw), size.setScalar(p.tall))));
      im.frustumCulled = false;
      scene.add(im);
    };
    const add = (geo: THREE.BufferGeometry, who: Person[], mat: THREE.Material, wear: 'body' | 'hat' | 'held') => {
      if (!who.length) return;
      const fixed = (name: string, width: number, value: (p: Person) => number[]) => geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(who.flatMap(value)), width));
      const of = (p: Person) => looks.get(p)!;
      fixed('aCloth', 3, (p) => (wear === 'held' ? new THREE.Color(pick(FAVOUR[p.fan])) : wear === 'hat' ? of(p).hair : of(p).cloth).toArray());
      fixed('aSkin', 3, (p) => of(p).skin.toArray());
      fixed('aHair', 3, (p) => (wear === 'hat' ? of(p).hat : of(p).hair).toArray());
      fixed('aLook', 4, (p) => of(p).look);
      const moving = ['aHR', 'aHL', 'aB', 'aS'].map((name) => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(who.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(name, a);
        return a;
      });
      place(new THREE.InstancedMesh(geo, mat, who.length), who);
      this.batches.push({ who, hat: wear === 'hat', moving });
    };
    const body = crowdMaterial(), hats = crowdMaterial('HEADGEAR');
    hats.side = THREE.DoubleSide;
    for (const k of Object.keys(bodies) as Figure[]) add(figure(k), bodies[k], body, 'body');
    for (const k of Object.keys(heads) as Headgear[]) add(HEADGEAR[k](), heads[k], hats, 'hat');
    add(HELD.pennant(), held.pennant, crowdMaterial('PENNANT'), 'held');
    add(HELD.mug(), held.mug, body, 'held');

    // They darken the ground they stand on.
    const disc = new THREE.CircleGeometry(0.42, 14).rotateX(-Math.PI / 2).translate(0, 0.012, 0), n = disc.attributes.position.count;
    disc.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, (_, i) => [0, 0, 0, i ? 0 : 0.62]).flat(), 4));
    place(new THREE.InstancedMesh(disc, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), this.people.length), this.people);
    for (const p of this.people) {
      this.pose(p, 0);
      p.at.set(this.goal);
    }
    this.upload();
  }

  get energy() { return this.excitement; }

  /** A swell of noise and movement with no particular cause. */
  excite(amount: number) {
    this.excitement = Math.min(1.5, this.excitement + amount);
    if (amount < 0.7) return;
    for (const p of this.people) if (Math.random() < 0.55 * p.zeal * amount) this.plan(p, this.joy(p), rand(0.05, 0.9), rand(1, 2.6), amount);
    this.say('roar', Math.min(1, 0.5 * amount));
  }

  /** Something happened in the ring. `by` is whoever it went well for. */
  react(what: Happening, power: number, by: Side) {
    this.quiet = Math.min(this.quiet, 0);
    this.excitement = Math.min(1.5, this.excitement + { hit: 0.55 * power, clash: 0.1 * power, gore: 1, kill: 1.25, down: 0.35, enter: 0.7 }[what]);
    if (what !== 'clash') this.chant.left = 0;
    for (const p of this.people) {
      const mine = p.fan === by, z = p.zeal, r = Math.random();
      // It takes a moment to see it, longer from farther off.
      const wait = rand(0.09, 0.34) + p.pos.distanceTo(this.focus) * 0.008 + (Math.random() > 0.7 ? rand(0, 0.5) : 0);
      if (what === 'clash') {
        if (r < 0.14 * power * z) this.plan(p, 'crane', wait, rand(0.6, 1.4), power);
      } else if (what === 'hit') {
        if (r > (0.18 + 0.7 * power) * z) continue;
        if (mine) this.plan(p, power > 0.45 ? this.joy(p) : pick(['fist', 'clap', 'call'] as const), wait, rand(0.7, 1.5) + power, power);
        else this.plan(p, pick<Act>(power > 0.5 ? ['shock', 'cover', 'shake'] : ['shake', 'crane', 'cover']), wait, rand(0.7, 1.6), power);
      } else if (what === 'down') {
        if (r < 0.75 * z) this.plan(p, mine ? this.joy(p) : pick(['shock', 'crane', 'call'] as const), wait, rand(0.9, 2), 0.7);
      } else if (what === 'enter') {
        if (r < 0.7 * z) this.plan(p, mine ? this.joy(p) : pick(['point', 'crane', 'shake', 'call'] as const), rand(0.1, 1.6), rand(1.2, 3), 0.7);
      } else if (what === 'gore') {
        // Horror first, and then the roar.
        const first = rand(0.7, 1.5);
        if (r < 0.75) this.plan(p, pick(['shock', 'cover', 'shock', 'crane'] as const), wait, first, 1);
        if (Math.random() < (mine ? 0.85 : 0.3) * z) this.plan(p, this.joy(p), wait + first, rand(1.2, 2.6), 1);
      } else if (mine) {
        this.plan(p, this.joy(p), wait, rand(2.2, 4.5), 1.2);
        if (Math.random() < 0.6) this.plan(p, pick(['clap', 'cheer', 'fist'] as const), wait + rand(2.5, 4), rand(1.5, 3.5), 0.8);
        if (Math.random() < 0.3) p.throwing = -rand(0.3, 1.6);
      } else {
        this.plan(p, pick(['shock', 'cover', 'slump'] as const), wait, rand(1.4, 2.6), 1);
        this.plan(p, pick(['slump', 'slump', 'shake', 'clap'] as const), wait + 2, rand(2, 4), 0.5);
      }
    }
    const good = by === 'player';
    if (what === 'hit' && power > 0.25) this.say(good ? 'roar' : 'ooh', power * (good ? 0.6 : 0.75));
    else if (what === 'down') this.say('ooh', 0.8);
    else if (what === 'enter') this.say('roar', 0.55);
    else if (what === 'gore') this.say('gasp', 1);
    else if (what === 'kill') {
      this.say(good ? 'roar' : 'groan', 1);
      if (good) this.say('claps', 1);
    }
  }

  private joy(p: Person): Act {
    if (p.held) return p.held === 'mug' ? 'fist' : 'wave';
    const r = Math.random();
    return r < 0.36 * p.zeal ? 'cheer' : r < 0.66 ? 'fist' : r < 0.86 ? 'clap' : 'call';
  }

  /** The same cry not twice in a breath. */
  private say(voice: Voice, power: number) {
    if (voice !== 'beat' && this.time - (this.voiced.get(voice) ?? -9) < 1.1) return;
    this.voiced.set(voice, this.time);
    this.onVoice?.(voice, power);
  }

  private plan(p: Person, act: Act, wait: number, lasts: number, power: number) {
    const at = this.time + wait;
    p.next = p.next.filter((n) => n.at < at - 0.4);
    p.next.push({ act, at, lasts, power });
  }

  private settle(p: Person) {
    p.restFor = rand(6, 24);
    if (p.held) p.rest = 'hold';
    else if (p.rail && Math.random() < 0.7) p.rest = 'rail';
    else p.rest = pick(['hang', 'hang', 'crossed', 'hips', 'clasped', 'chin', 'crossed'] as const);
  }

  /** Where this person's body wants to be right now, into `goal`. */
  private pose(p: Person, dt: number) {
    const g = this.goal, t = this.time + p.phase, e = Math.min(1.2, this.excitement * p.zeal);
    const hands = (rx: number, ry: number, rz: number, lx = -rx, ly = ry, lz = rz) => {
      g[RX] = rx; g[RY] = ry; g[RZ] = rz; g[LX] = lx; g[LY] = ly; g[LZ] = lz;
    };
    /** One hand up, the other wherever it was. */
    const one = (x: number, y: number, z: number) => {
      if (p.right || p.held) { g[RX] = x; g[RY] = y; g[RZ] = z; } else { g[LX] = -x; g[LY] = y; g[LZ] = z; }
    };
    g.fill(0);
    // Weight goes from one foot to the other, and nobody holds quite still.
    const drift = Math.sin(t * 0.31) + 0.6 * Math.sin(t * 0.83 + p.phase), breath = Math.sin(t * 1.5) * 0.006;
    g[SWAY] = clamp(drift * 0.05, -0.05, 0.05);
    g[LEAN] = 0.03 + 0.06 * e;
    g[TILT] = 0.05 * Math.sin(t * 0.47);
    g[CURL] = 0.35;
    switch (p.rest) {
      case 'hang': hands(0.235, 0.83 + breath, -0.03 + 0.02 * Math.sin(t * 0.6)); break;
      case 'crossed': hands(-0.1, 1.17 + breath, -0.215, 0.1, 1.125 + breath, -0.245); break;
      case 'hips': hands(0.185, 1.0, -0.05); g[CURL] = 0.8; break;
      case 'rail': hands(0.25, 1.17 / p.tall ** 0.4, -0.43); g[LEAN] += 0.17; g[CURL] = 0.9; break;
      case 'clasped': hands(0.03, 0.96 + breath, -0.21); break;
      case 'chin': hands(0.02, 1.47, -0.165, 0.09, 1.13, -0.215); g[CURL] = 0.8; break;
      case 'hold': hands(0.23, 1.15 + breath, -0.27, -0.235, 0.83, -0.03); g[CURL] = 0.9; break;
    }

    // Eyes on the fight, except now and then for a word with whoever is next to them.
    const dx = this.focus.x - p.pos.x, dz = this.focus.z - p.pos.z, turn = Math.atan2(-dx, -dz) - p.yaw;
    const off = clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -1.3, 1.3);
    g[TWIST] = off * 0.4;
    g[YAW] = off * 0.95 + 0.05 * Math.sin(t * 0.9);
    g[PITCH] = clamp(Math.atan2(p.pos.y + 1.6 * p.tall - this.focus.y, Math.hypot(dx, dz)), -0.1, 0.45);
    if ((p.glanceFor -= dt) < 0) {
      const calm = this.excitement < 0.55 && !p.act;
      p.glance = calm && !p.glance ? (Math.random() < 0.5 ? -1 : 1) * rand(0.7, 1.15) : 0;
      p.glanceFor = p.glance ? rand(0.8, 2.8) : rand(3, 13);
      p.chat = Math.random() < 0.7 ? 1 : 0;
    }
    if (p.glance && !p.act) {
      g[YAW] = p.glance;
      g[PITCH] = 0;
      g[TWIST] += p.glance * 0.2;
    }
    const talk = Math.max(0, Math.sin(t * 11) * Math.sin(t * 3.1 + 1) + 0.15);
    if (p.glance ? p.chat : e > 0.3) g[MOUTH] = talk * (0.3 + 0.5 * e);
    if (!p.act) return;

    const u = p.t, k = p.power, beat = u * p.pace * 0.75, wag = Math.sin(beat), hop = k > 0.75 && p.zeal > 0.75 ? 1 : 0;
    const leap = () => {
      const s = Math.sin(beat * 0.62);
      g[JUMP] = hop * Math.max(0, s) * 0.13 * p.zeal;
      g[KNEE] = hop * Math.max(0, -s) * 0.8;
    };
    switch (p.act) {
      case 'cheer':
        hands(0.27 + 0.05 * wag, 1.86 + 0.06 * Math.sin(beat * 1.3), -0.1 + 0.07 * wag, -0.27 + 0.05 * wag, 1.87 - 0.05 * wag, -0.1 - 0.06 * wag);
        g[MOUTH] = 0.75 + 0.25 * wag; g[LEAN] = -0.05; g[PITCH] -= 0.12; g[CURL] = p.right ? 1 : 0.1;
        leap();
        break;
      case 'fist': // punched up and drawn back down
        one(0.21, 1.55 + 0.3 * Math.max(0, wag) ** 0.6, -0.24 + 0.08 * wag);
        g[MOUTH] = 0.3 + 0.7 * Math.max(0, wag); g[CURL] = 1; g[LEAN] += 0.05 * wag;
        leap();
        break;
      case 'clap': {
        const open = Math.abs(Math.sin(beat * 0.95)), y = 1.22 + 0.18 * k * (p.zeal > 0.9 ? 1 : 0);
        hands(0.035 + 0.14 * open, y, -0.31, -0.035 - 0.12 * open, y - 0.02, -0.32);
        g[CURL] = 0; g[MOUTH] = 0.25 * k;
        break;
      }
      case 'call': // hands round the mouth
        hands(0.085, 1.53, -0.15);
        g[MOUTH] = 0.55 + 0.45 * Math.sin(u * 7); g[LEAN] += 0.16; g[CURL] = 0.2;
        break;
      case 'shock':
        hands(0.115, 1.72, -0.01);
        g[MOUTH] = 0.7; g[LEAN] = -0.1; g[CURL] = 0.3; g[KNEE] = 0.25;
        break;
      case 'cover': // cannot watch
        one(0.01, 1.555, -0.15);
        g[LEAN] = -0.09; g[YAW] = off + (p.right ? 0.55 : -0.55) * (u > 0.35 ? 1 : 0); g[PITCH] += 0.2; g[CURL] = 0.15;
        break;
      case 'point':
        one((p.right ? -1 : 1) * Math.sin(off) * 0.4 + 0.12, 1.42 + 0.03 * wag, -0.54 * Math.cos(off));
        g[MOUTH] = talk; g[LEAN] += 0.08; g[CURL] = 0.6;
        break;
      case 'shake': // a fist shaken at them
        one(0.2, 1.5 + 0.07 * wag, -0.37 - 0.05 * wag);
        g[MOUTH] = 0.45 + 0.4 * Math.sin(u * 8); g[LEAN] += 0.13; g[CURL] = 1; g[TILT] += 0.05 * wag;
        break;
      case 'wave': // a pennant swept from side to side
        one(0.2 + 0.24 * Math.sin(beat * 0.55), 1.8 - 0.06 * Math.cos(beat * 1.1), -0.14);
        g[MOUTH] = 0.7 + 0.3 * wag; g[CURL] = 1; g[SWAY] = 0.05 * Math.sin(beat * 0.55);
        leap();
        break;
      case 'crane': // up on the toes to see
        g[LEAN] += 0.16; g[JUMP] = 0.035; g[PITCH] -= 0.06; g[MOUTH] = 0.2;
        break;
      case 'beat': { // all together
        const s = Math.exp((-3.2 * Math.max(0, u)) / BEAT);
        one(0.2, 1.5 + 0.34 * s, -0.24);
        g[MOUTH] = s; g[CURL] = 1; g[KNEE] = 0.5 * (1 - s); g[LEAN] += 0.06;
        break;
      }
      case 'slump':
        hands(0.23, 0.82, -0.04);
        g[LEAN] = 0.14; g[PITCH] = 0.42 + 0.03 * Math.sin(u * 3); g[YAW] = off * 0.5 + 0.14 * Math.sin(u * 4) * Math.exp(-u); g[MOUTH] = 0;
        break;
    }
  }

  /** When nothing happens for a while they take up a beat. */
  private keepTime(dt: number) {
    const c = this.chant;
    if (this.fighting) this.quiet += dt;
    else this.quiet = c.left = 0;
    if (this.quiet > 8 && c.left <= 0) {
      this.quiet = -14;
      c.left = 9;
      c.t = 0;
      c.for = Math.random() < 0.7 ? 'player' : 'enemy';
    }
    if (c.left <= 0 || (c.t -= dt) > 0) return;
    // It starts with a few and is taken up by the rest.
    const joined = clamp((10 - c.left) / 4, 0.15, 1);
    c.t += BEAT;
    c.left--;
    this.excitement = Math.max(this.excitement, 0.35 + 0.2 * joined);
    this.say('beat', joined);
    for (const p of this.people) {
      if (p.fan !== c.for || (p.act && p.act !== 'beat') || p.phase % 1 > joined * p.zeal) continue;
      p.act = 'beat';
      p.t = -rand(0, 0.05);
      p.lasts = BEAT * 1.05;
      p.power = 0.7;
    }
  }

  update(dt: number) {
    if (dt <= 0) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    crowdTime.value = this.time;
    this.excitement = Math.max(0.15, this.excitement - dt * 0.3);
    this.keepTime(dt);
    const e = this.excitement;
    for (const p of this.people) {
      p.t += dt;
      if (p.act && p.t > p.lasts) p.act = null;
      if (p.next.length && p.next[0].at <= this.time) {
        ({ act: p.act, lasts: p.lasts, power: p.power } = p.next.shift()!);
        p.t = 0;
      } else if (!p.act && Math.random() < dt * (0.012 + 0.75 * Math.max(0, e - 0.25) ** 1.5) * p.zeal) {
        p.act = e > 0.7 ? this.joy(p) : p.held === 'pennant' ? 'wave' : pick(['call', 'point', 'fist', 'clap', 'crane', 'shake'] as const);
        p.t = 0;
        p.lasts = rand(0.9, 2.6);
        p.power = Math.min(1, e);
      }
      if ((p.restFor -= dt) < 0) this.settle(p);
      if (p.throwing < 0 && (p.throwing += dt) >= 0) p.toss = p.throwing = 0;
      if (p.toss >= 0 && (p.toss += dt) > 1.12) p.toss = -1;
      this.pose(p, dt);
      // Muscle and weight: it all gets there late, runs a little past, and settles.
      const { at, v } = p, g = this.goal, w = p.pace * (0.62 + 0.4 * Math.min(1, e));
      for (let k = 0; k < N; k++) {
        if (k === JUMP) {
          at[k] += (g[k] - at[k]) * expDamp(26, dt);
          continue;
        }
        const f = w * PACE[k];
        v[k] = (v[k] + (g[k] - at[k]) * f * f * dt) / (1 + 1.5 * f * dt);
        at[k] += v[k] * dt;
      }
    }
    this.upload();
  }

  private upload() {
    for (const { who, hat, moving } of this.batches) {
      for (let a = 0; a < 4; a++) {
        const out = moving[a].array as Float32Array;
        who.forEach(({ at }, i) => {
          for (let c = 0; c < 4; c++) out[i * 4 + c] = at[a * 4 + c];
        });
        moving[a].needsUpdate = true;
      }
      if (hat) who.forEach((p, i) => ((moving[1].array as Float32Array)[i * 4 + 3] = p.toss >= 0 ? Math.max(0, 5.5 * p.toss - 4.9 * p.toss * p.toss) : 0));
    }
  }
}
