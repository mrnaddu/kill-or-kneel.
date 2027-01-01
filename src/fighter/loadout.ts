import type { WeaponDef } from './weapons';

/** 0 none, 1 padded, 2 mail, 3 plate */
export type ArmorTier = 0 | 1 | 2 | 3;

export interface Loadout {
  name: string;
  weapon: WeaponDef;
  armor: { head: ArmorTier; torso: ArmorTier; legs: ArmorTier };
  cloth: number;
  trim: number;
  skin: number;
  hair: number;
  hairStyle: number;
  beard: number;
  warriorBand?: boolean;
  /** Height multiplier (1 = 1.75 m). */
  height?: number;
  /** Mass/bulk multiplier (1 = 67 kg). */
  weight?: number;
  /** Multiplies weapon force and footwork. */
  strength: number;
  hp: number;
}
