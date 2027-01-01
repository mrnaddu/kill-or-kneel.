import type { Act, Beast } from './beast';
import type { Being } from '../game/being';
import { clamp, pick, rand } from '../core/maths';

interface Manner {
  /** How far out it circles, how far round it aims each step, how fast, and how close to the ground. */
  prowl: number; round: number; pace: number; low: number;
  /** Seconds it waits before going in. */
  rest: readonly [number, number];
  /** Likelihood of another blow while it is close, and of springing away from a swung weapon. */
  bold: number; wary: number;
  /** What it does once it has got to you; listed twice is twice as likely. */
  close: readonly Act[];
  /** What it does to somebody on the ground. */
  finish: Act;
}

const MANNER: Record<Beast['kind'], Manner> = {
  // Stalks low, leaps from out of reach, boxes with both paws, and pins whoever it knocks down.
  tiger: { prowl: 3.3, round: 0.55, pace: 1, low: 0.5, rest: [0.9, 2.2], bold: 0.55, wary: 0.35, close: ['swipe', 'box', 'box', 'bite'], finish: 'maul' },
  // Never stands still: trots round to get behind, feints, takes a leg and drags on it, and is gone.
  wolf: { prowl: 2.7, round: 0.8, pace: 1.75, low: 0.12, rest: [0.5, 1.4], bold: 0.2, wary: 0.55, close: ['tug', 'tug', 'bite'], finish: 'tug' },
  // Walks straight at you, shrugs off blows, charges, stands up and hammers.
  bear: { prowl: 3.1, round: 0.3, pace: 1, low: 0.05, rest: [0.7, 1.7], bold: 0.75, wary: 0, close: ['box', 'box', 'slam', 'swipe', 'bite'], finish: 'slam' },
};

/** What an animal wants: it circles and watches, picks its moment, goes in its own way, and gets out again. */
export class BeastMind {
  private state: 'prowl' | 'square' | 'rush' | 'feint' | 'away' = 'prowl';
  private t = rand(0.8, 1.6);
  private round: -1 | 1 = Math.random() < 0.5 ? -1 : 1;
  private wide = 0;
  /** What it was doing a moment ago, and what it means to do once it has squared up. */
  private last: Act | null = null;
  private plan: 'rush' | 'feint' | 'pounce' | 'charge' = 'rush';
  private blows = 0;
  private threatened = false;
  private enraged = false;
  /** Seconds since there was anybody left to fight. */
  private alone = 0;
  /** Has had its turn at somebody on the ground: lets them get up. */
  private finished = false;
  private swung = false;
  private calm = 0;
  private breath = rand(1, 3);
  private readonly rate: number;

  constructor(readonly fighter: Beast, skill: number) {
    this.rate = 0.8 + skill * 0.6;
  }

  update(dt: number, target: Being | null) {
    const b = this.fighter, o = b.order, m = MANNER[b.kind];
    if (b.dead) return;
    b.awake = true;
    const p = b.parts.pelvis.body.translation();
    if (Math.hypot(p.x, p.z) < 10.2) b.bounds = 10.1;
    if (!target) { // nobody left: it stands over the ring
      o.speed = 0;
      o.square = false;
      o.low = 0;
      // It roars over whoever it has killed.
      const was = this.alone;
      this.alone += dt;
      if (was < 1.3 && this.alone >= 1.3 && !b.act) b.begin('roar');
      return;
    }
    const q = target.parts.pelvis.body.translation(), dx = p.x - q.x, dz = p.z - q.z, far = Math.hypot(dx, dz), around = Math.atan2(dx, dz);
    const down = target.state === 'down', gap = b.nature.gap, near = far < gap + 0.9;
    if (!down) this.finished = false;
    if (b.act) {
      this.last = b.act.kind;
      return;
    }
    // Hurt badly, it stops being careful.
    const rage = b.hp < b.maxHp * 0.4 ? 1.4 : 1;
    this.t -= dt * this.rate * rage;
    this.calm -= dt;
    if ((this.breath -= dt) < 0) {
      this.breath = rand(1.8, 4);
      b.onCry?.('breath', 0.5);
    }

    if (rage > 1 && !this.enraged && far > gap + 0.7) { // hurt, and it lets everybody know
      this.enraged = true;
      b.begin('roar', target);
      return;
    }

    const swung = !target.beast && target.weapon.tipSpeed > 6;
    if (swung && !this.swung && !down && this.calm < 0 && this.state !== 'rush' && far < gap + 1.6 && Math.random() < m.wary) {
      this.calm = 1.6;
      this.swung = true;
      b.begin('dodge', target, this.round);
      return;
    }
    this.swung = swung;

    if (this.last) { // just finished something: finish them, again, or away
      const was = this.last;
      this.last = null;
      if (was === 'seize') this.finished = true; // has had its fill for now
      if (down && near && !this.finished) {
        this.finished = true;
        this.blows = 0;
        b.begin(m.finish, target);
        return;
      }
      if (was === 'dodge' && b.kind === 'tiger' && !down && Math.random() < 0.5) this.attack(target, far); // straight back in while the weapon is still going past
      else if (was !== 'dodge' && !down && near && this.blows > 0 && Math.random() < m.bold * rage) {
        this.blows--;
        this.go('rush', 1.2);
      } else {
        this.leave();
        if (b.kind === 'wolf' && was !== 'dodge' && was !== 'roar') b.begin('dodge', target, this.round);
        return;
      }
    }

    if (this.state === 'away') {
      o.heading = around + this.round * 0.7;
      o.speed = b.nature.walk * (b.kind === 'bear' ? 1.4 : 2.1);
      o.square = false;
      o.low = 0.1;
      if (this.t <= 0 || far > m.prowl + 0.8) this.go('prowl', rand(m.rest[0], m.rest[1]));
    } else if (this.state === 'prowl') {
      // Along a circle round them, drifting nearer; never sideways.
      const goal = around + this.round * m.round, r = m.prowl + this.wide;
      const gx = q.x + Math.sin(goal) * r - p.x, gz = q.z + Math.cos(goal) * r - p.z;
      o.heading = Math.atan2(-gx, -gz);
      o.square = false;
      const late = far > m.prowl + 1.6;
      o.speed = b.nature.walk * Math.max(m.pace, late ? 2.4 : 0);
      o.low = late ? 0.1 : m.low;
      if (Math.hypot(q.x + Math.sin(goal) * r, q.z + Math.cos(goal) * r) > 9.6) this.round = -this.round as -1 | 1;
      // Behind them is the moment a hunter waits for.
      if (b.kind !== 'bear' && (dx * Math.sin(target.yaw) + dz * Math.cos(target.yaw)) / far > 0.35) this.t -= dt * 2;
      if (down && this.finished) this.t = Math.max(this.t, 0.35);
      if (this.t <= 0 && far < m.prowl + 1.8) {
        if (!this.threatened && far > gap + 0.9) { // nobody is attacked without being roared at first
          this.threatened = true;
          b.begin('roar', target);
          this.blows = 0;
        } else this.attack(target, far);
      }
    } else if (this.state === 'square') { // stops and turns to face them: the moment to get ready
      o.square = true;
      o.speed = 0;
      o.low = b.kind === 'bear' ? 0.2 : 0.75;
      if (this.t <= 0) {
        if (!down && far > 1.6 && far < 4.6 && (this.plan === 'pounce' || this.plan === 'charge')) b.begin(this.plan, target);
        else this.go(this.plan === 'feint' ? 'feint' : 'rush', 2);
      }
    } else {
      const feint = this.state === 'feint', close = far < gap + (feint ? 1.15 : 0.6);
      o.square = false;
      o.heading = around;
      o.speed = b.nature.run * clamp((far - gap + 0.4) / 1.6, 0.35, 1);
      o.low = 0.2;
      if (close && feint) { // all show: a snap at the air, and out of reach again
        b.onCry?.('snarl', 0.8);
        b.begin('dodge', target, this.round);
      } else if (close) b.begin(down ? 'bite' : pick(m.close as Act[]), target, this.blows % 2 ? 1 : -1);
      else if (this.t <= 0) this.leave();
    }
  }

  /** Decide how to go in, from here. */
  private attack(target: Being, far: number) {
    const b = this.fighter, r = Math.random(), down = target.state === 'down';
    this.plan = 'rush';
    if (b.kind === 'tiger' && !down && far > 1.8 && r < 0.62) this.plan = 'pounce';
    if (b.kind === 'wolf' && !down) this.plan = r < 0.25 ? 'feint' : r < 0.6 ? 'pounce' : 'rush';
    if (b.kind === 'bear' && !down && far > 1.7) this.plan = r < 0.3 ? 'charge' : r < 0.6 ? 'pounce' : 'rush';
    this.blows = b.kind === 'wolf' ? 1 : pick([1, 2, 2]);
    this.go('square', b.kind === 'wolf' ? rand(0.1, 0.25) : rand(0.25, 0.5));
    b.onCry?.('growl', 0.8);
  }

  private go(state: BeastMind['state'], t: number) {
    this.state = state;
    this.t = t;
    this.wide = rand(-0.4, 0.5);
  }

  private leave() {
    if (Math.random() < 0.4) this.round = -this.round as -1 | 1;
    this.go('away', rand(0.7, 1.3));
  }
}
