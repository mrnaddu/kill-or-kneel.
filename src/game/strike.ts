import * as THREE from 'three';
import type { Being } from './being';
import type { Fighter, Part } from '../fighter/fighter';
import type { WeaponPart } from '../fighter/weapons';

/** How a blow lands and what it does: edge, point or flat, against what armour, with how much weight behind it. */
type HitType = 'cut' | 'thrust' | 'blunt' | 'flat';

const DMG_SCALE = 0.32;
/** Damage multiplier by armor tier: none, padded, mail, plate. */
const ARMOR: Record<HitType, readonly number[]> = {
  cut: [1, 0.6, 0.22, 0.06],
  thrust: [1, 0.75, 0.45, 0.16],
  blunt: [1, 0.85, 0.75, 0.5],
  flat: [1, 0.85, 0.75, 0.5],
};
const TYPE_MUL: Record<HitType, number> = { cut: 1, thrust: 1.15, blunt: 0.85, flat: 0.3 };
export const LABEL: Record<HitType, string> = { cut: 'CUT', thrust: 'THRUST', blunt: 'BASH', flat: 'SLAP' };

/** `dir` and `speed`: how the weapon was moving against them. `down`: driven into someone on the ground. */
export function judge(atk: Fighter, def: Being, part: Part, wpart: WeaponPart, point: THREE.Vector3, dir: THREE.Vector3, speed: number, down: boolean) {
  const wdef = atk.weapon.def;

  // Edge, point or flat?
  let type: HitType = 'blunt';
  if (wpart.kind === 'blade') {
    const local = atk.weaponLocal(point, new THREE.Vector3());
    const axial = dir.dot(atk.weaponAxis(1, new THREE.Vector3()));
    const edgeAlign = Math.abs(dir.dot(atk.weaponAxis(0, new THREE.Vector3())));
    if (wpart.tipFrom !== undefined && local.y >= wpart.tipFrom && axial > 0.55) type = 'thrust';
    else type = edgeAlign > 0.45 ? 'cut' : 'flat';
  }

  const tier = part.armor;
  let armorMul = ARMOR[type][tier];
  let gap = false;
  // Someone held down cannot turn away: there is time to find the gap between the plates.
  if (type === 'thrust' && tier >= 2 && (down ? Math.random() < 0.75 : speed > 9 && Math.random() < 0.3)) {
    armorMul = 0.75;
    gap = true;
  }
  // A spear goes in with the body behind it, and so does anything driven downward. Swings gain by falling, too.
  const spear = wdef.id === 'spear', stab = type === 'thrust';
  const behind = (stab ? (spear ? 3.2 : 1.6) : 1) * (down ? (stab ? (spear ? 2.4 : 3.8) : 3.6) : atk.overFoe > 0.5 && def.lowDown ? 1.7 : 1);
  const mEff = wdef.mass * 0.8 * behind;
  const drive = down ? Math.max(speed, 5.5) : speed; // leaning on it does what a long run-up would
  const energy = 0.5 * mEff * drive * drive;
  const dmg = energy * DMG_SCALE * TYPE_MUL[type] * wpart.mult * part.dmgMul * armorMul;
  return { type, tier, gap, armorMul, mEff, energy, dmg };
}

/** Claws, teeth, or the whole weight of the animal. */
export type MaulKind = 'claw' | 'bite' | 'pounce';
/** How much of it gets through: bare skin or cloth, padding, mail, plate. */
const HIDE: Record<MaulKind, readonly number[]> = { claw: [1, 0.72, 0.42, 0.24], bite: [1, 0.78, 0.5, 0.32], pounce: [1, 0.85, 0.7, 0.6] };

export function maul(how: MaulKind, nature: { claw: number; bite: number; pounce: number; weight: number }, part: Part, power: number) {
  const dmg = nature[how] * HIDE[how][part.armor] * power * (0.8 + Math.random() * 0.4) * (part.name === 'head' ? 1.4 : 1), heavy = Math.sqrt(nature.weight);
  return {
    dmg,
    push: (how === 'pounce' ? 30 : how === 'claw' ? 17 : 7) * heavy * power,
    balance: (how === 'pounce' ? (nature.weight > 2 ? 140 : 35) : how === 'claw' ? 24 * heavy : 10) * power,
    consc: part.name === 'head' ? dmg * 1.1 : 0,
    bleed: how === 'pounce' ? 0 : dmg * 0.03,
  };
}
