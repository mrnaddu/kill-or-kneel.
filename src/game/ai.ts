import * as THREE from 'three';
import type { Being } from './being';
import type { Fighter } from '../fighter/fighter';
import { clamp, expDamp, rand } from '../core/maths';

type AIState = 'guard' | 'windup' | 'strike' | 'recover' | 'aim' | 'thrust' | 'block';

/** Drives a fighter through the same input interface the player uses. */
export class AIController {
  readonly fighter: Fighter;
  private readonly skill: number;
  private state: AIState = 'guard';
  private t = 0;
  private cooldown = 1.2;
  private readonly hand = new THREE.Vector2(0.05, -0.1);
  private readonly goal = new THREE.Vector2(0.05, -0.1);
  private readonly handVel = new THREE.Vector2();
  private handSpeed = 2.5;
  private side = 1;
  private strafe = 0;
  private strafeT = 0;
  /** How far outside striking distance they wait, and the stride they are taking. */
  private keep = 0.65;
  private stride = 0;
  private side2side = 0;
  private closing = true;
  private thrust = false;
  private blockT = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor(fighter: Fighter, skill: number) {
    this.fighter = fighter;
    this.skill = clamp(skill, 0, 1);
  }

  update(dt: number, target: Being | null) {
    const f = this.fighter;
    const inp = f.input;
    if (f.dead) return;
    if (!target) {
      inp.moveX = 0;
      inp.moveZ = 0;
      inp.sprint = false;
      inp.thrust = false;
      this.state = 'guard';
      this.goal.set(0.15, -0.4);
      this.moveHand(dt, 1.5);
      inp.handX = this.hand.x;
      inp.handY = this.hand.y;
      return;
    }

    const dist = f.distanceTo(target);
    const reach = f.weapon.def.reach;

    // Footwork: hold the weapon's ideal distance and circle.
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafeT = rand(1.6, 3.6);
      const r = Math.random();
      this.strafe = r < 0.6 ? 0 : r < 0.8 ? -1 : 1;
      this.keep = rand(0.5, 0.85);
    }
    // Wait out of reach, step in with the blow, and get out again.
    const wait = reach + this.keep, attacking = this.state === 'windup' || this.state === 'aim' || this.state === 'strike' || this.state === 'thrust';
    let mz = 0;
    if (attacking) mz = dist < reach - 0.32 ? -0.5 : clamp((dist - reach + 0.06) * 5, 0, 1);
    else if (this.state === 'recover') {
      mz = dist < reach + 0.2 ? -0.9 : 0;
      this.closing = false;
    }
    else {
      // Once settled, let the gap drift a little before taking another step.
      const off = dist - wait;
      if (off > 0.4 || off < -0.55) this.closing = true;
      else if (Math.abs(off) < 0.08) this.closing = false;
      mz = this.closing ? clamp(off * 2.2, -0.8, 1) : 0;
    }
    if (!f.weapon.held) mz = dist < 4 ? -1 : 0; // nothing left to fight with
    const busy = f.weapon.held && (this.state === 'strike' || this.state === 'thrust');
    this.stride += (mz - this.stride) * expDamp(attacking ? 9 : 5, dt);
    inp.moveZ = Math.abs(this.stride) < 0.06 ? 0 : this.stride;
    this.side2side += (this.strafe * (busy ? 0.15 : 0.7) - this.side2side) * expDamp(4, dt);
    inp.moveX = Math.abs(this.side2side) < 0.05 ? 0 : this.side2side;
    inp.sprint = dist > wait + 2.6;

    this.t -= dt;
    this.cooldown -= dt;
    this.blockT -= dt;
    const canAct = f.state === 'standing';

    switch (this.state) {
      case 'guard':
        this.goal.set(0.08, -0.06);
        this.handSpeed = 2.2;
        this.thrust = false;
        if (canAct && this.cooldown <= 0 && dist < wait + 0.3) this.startAttack();
        break;
      case 'windup':
        if (this.t < -0.9) this.toRecover(); // never got there
        else if (this.t <= 0 && dist < reach + 0.16) {
          this.state = 'strike';
          this.t = 0.4;
          this.goal.set(-this.side * rand(0.45, 0.62), Math.random() < 0.35 ? rand(-0.95, -0.7) : rand(-0.5, -0.1)); // now and then at the legs
          this.handSpeed = 6 + 5 * this.skill;
        }
        break;
      case 'strike':
        if (this.t <= 0) this.toRecover();
        break;
      case 'aim':
        if (this.t < -0.9) this.toRecover();
        else if (this.t <= 0 && dist < reach + 0.34) {
          this.state = 'thrust';
          this.thrust = true;
          this.t = 0.45;
        }
        break;
      case 'thrust':
        if (this.t <= 0) this.toRecover();
        break;
      case 'block':
        if (this.t <= 0) this.state = 'guard';
        break;
      case 'recover':
        if (this.t <= 0) {
          this.state = 'guard';
          this.cooldown = rand(0.3, 1.4) * (1.35 - this.skill);
        }
        break;
    }

    // Parry: put the blade where the incoming tip is.
    if (canAct && (this.state === 'guard' || this.state === 'recover' || this.state === 'windup') && this.blockT <= 0) {
      this.blockT = 0.2;
      if (!target.dead && !target.beast && target.weapon.held && target.weapon.tipSpeed > 7 && Math.random() < this.skill * 0.7) {
        const tip = target.weaponTip(this.tmp);
        if (tip.distanceTo(f.headPos(this.tmp2)) < 1.3) {
          const local = f.toAimLocal(tip, this.tmp2);
          this.goal.set(clamp(local.x * 0.9, -0.55, 0.55), clamp(local.y * 0.8 + 0.12, -0.35, 0.45));
          this.state = 'block';
          this.t = 0.35;
          this.handSpeed = 5 + 5 * this.skill;
          this.thrust = false;
        }
      }
    }

    this.moveHand(dt, this.handSpeed);
    inp.handX = this.hand.x;
    inp.handY = this.hand.y;
    inp.thrust = this.thrust;
  }

  private startAttack() {
    const def = this.fighter.weapon.def;
    const thrustChance = def.id === 'spear' ? 0.6 : 0.3;
    if (def.hasPoint && Math.random() < thrustChance) {
      this.state = 'aim';
      this.t = rand(0.15, 0.3);
      this.goal.set(rand(-0.08, 0.1), rand(-0.12, 0.22));
      this.handSpeed = 3;
    } else {
      this.side = Math.random() < 0.5 ? -1 : 1;
      this.state = 'windup';
      this.t = rand(0.35, 0.6) - this.skill * 0.12;
      this.goal.set(this.side * rand(0.4, 0.6), rand(0.25, 0.48));
      this.handSpeed = 3.2;
    }
  }

  private toRecover() {
    this.state = 'recover';
    this.thrust = false;
    this.t = rand(0.35, 0.6);
    this.goal.set(0.08, -0.06);
    this.handSpeed = 2.2;
  }

  private moveHand(dt: number, speed: number) {
    const dx = this.goal.x - this.hand.x;
    const dy = this.goal.y - this.hand.y;
    const d = Math.hypot(dx, dy);
    const v = d > 1e-4 ? Math.min(speed, d * 14) / d : 0, k = expDamp(18, dt);
    this.handVel.x += (dx * v - this.handVel.x) * k;
    this.handVel.y += (dy * v - this.handVel.y) * k;
    this.hand.addScaledVector(this.handVel, dt);
  }
}
