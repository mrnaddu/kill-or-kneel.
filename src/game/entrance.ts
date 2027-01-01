import * as THREE from 'three';
import type { Arena } from '../arena/arena';
import type { Being } from './being';
import type { Fighter } from '../fighter/fighter';
import type { Hud } from '../ui/hud';
import type { Sfx } from '../audio/sfx';

/** When each thing happens, in seconds. */
const LIFT = 0.35, WALK = 1.25, OUTSIDE = 3.15, FAR_LIFT = 4.3, FAR_WALK = 4.9, FACE = 5.6, END = 8.3;
/** How far from the middle of the pit each fighter stops. */
const MARK = 4.4;

interface Cast { player: Fighter; enemy: Being; /** Everyone who comes in with them. */ others: Being[]; arena: Arena; hud: Hud; sfx: Sfx }

/**
 * The walk out to a duel, in three shots: from behind you in the dark of the pen as the gate goes up;
 * from the pit floor as you come out into daylight; then over your shoulder, as the other gate opens.
 */
export class Entrance {
  private t = 0;
  private readonly at = new THREE.Vector3();
  private readonly foe = new THREE.Vector3();
  private readonly beside = new THREE.Vector3();
  private readonly cast: Cast;

  constructor(cast: Cast) {
    this.cast = cast;
    cast.sfx.horn();
  }

  /** Moves everyone along. False once the fight should begin. */
  update(dt: number) {
    const { player, enemy, arena, hud, sfx } = this.cast, before = this.t, t = (this.t += dt);
    const reached = (when: number) => before < when && t >= when;
    if (reached(LIFT)) {
      arena.gates[0].open = 1;
      sfx.winch(1.7);
    }
    if (reached(OUTSIDE)) {
      arena.crowd.excite(1.5);
      hud.caption(player.name, player.weapon.def.name);
    }
    if (reached(FAR_LIFT)) {
      arena.gates[1].open = 1;
      sfx.winch(1.7);
    }
    if (reached(FACE)) {
      arena.gates[0].open = 0;
      arena.crowd.excite(0.8);
      hud.caption(enemy.name, enemy.beast ? '' : enemy.weapon.def.name);
    }
    player.pelvisPos(this.at);
    enemy.pelvisPos(this.foe);
    // Weapons hang low until it matters.
    this.walk(player, t > WALK && this.at.z > MARK, t > END - 0.7 ? -0.1 : -0.44);
    this.walk(enemy, t > FAR_WALK && this.foe.z < -MARK, t > END - 0.9 ? 0 : -0.4);
    for (const f of this.cast.others) this.walk(f, t > FAR_WALK + 0.3 && f.pelvisPos(this.beside).z < -MARK - 0.7, t > END - 0.9 ? 0 : -0.4);
    return t < END;
  }

  private walk(f: Being, go: boolean, handY: number) {
    const i = f.input;
    i.moveX = 0;
    i.moveZ = go ? 0.9 : 0;
    i.sprint = i.thrust = false;
    i.handX += (0.24 - i.handX) * 0.05;
    i.handY += (handY - i.handY) * 0.05;
  }

  /** Where the camera is and what it looks at; returns its field of view. */
  camera(pos: THREE.Vector3, look: THREE.Vector3) {
    const { t, at, foe } = this;
    let fov: number;
    if (t < OUTSIDE) {
      pos.set(0.62, 1.6, Math.max(at.z + 2.25, 13.4));
      look.set(0.05, 1.32, at.z - 4);
      fov = 47;
    } else if (t < FACE) {
      pos.set(-1.15, 0.62, at.z - 3.1);
      look.set(-0.12, 1.12, at.z);
      fov = 40;
    } else {
      pos.set(at.x + 0.72, 1.62, at.z + 1.75);
      look.set(foe.x * 0.6 + 0.12, 1.22, foe.z);
      fov = 33;
    }
    // Held by hand.
    look.x += (Math.sin(t * 1.9) + Math.sin(t * 3.1 + 2) * 0.5) * 0.022;
    look.y += (Math.sin(t * 2.3 + 1) + Math.sin(t * 4.3) * 0.4) * 0.02;
    return fov;
  }
}
