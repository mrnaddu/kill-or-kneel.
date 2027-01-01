import type { ArmorTier, Loadout } from '../fighter/loadout';
import { pick } from '../core/maths';
import type { WeaponDef } from '../fighter/weapons';

export interface Foe {
  title: string;
  armor: Loadout['armor'];
  cloth: number;
  trim: number;
  strength: number;
  skill: number;
  hp: number;
  skin?: number;
  hair?: number;
  hairStyle?: number;
  beard?: number;
  warriorBand?: boolean;
  height?: number;
  weight?: number;
}
const kit = (head: ArmorTier, torso: ArmorTier, legs: ArmorTier) => ({ head, torso, legs });
const ALDRIC: Foe = {
  title: 'Aldric',
  armor: kit(0, 3, 3),
  cloth: 0x7c1d1d,
  trim: 0xb48a3a,
  strength: 1.05,
  skill: 0.75,
  hp: 115,
  skin: 0xb47e56,
  hair: 0x161210,
  hairStyle: 3,
  beard: 1,
  warriorBand: true,
  height: 1.03,
  weight: 1.14,
};
export const ROSTER: Foe[] = [
  { title: 'Peasant', armor: kit(0, 0, 0), cloth: 0x8a7a5a, trim: 0x5a4632, strength: 0.75, skill: 0.25, hp: 80, height: 0.94, weight: 0.86 },
  { title: 'Brigand', armor: kit(1, 1, 0), cloth: 0x5b3a29, trim: 0x3a3226, strength: 0.85, skill: 0.4, hp: 95, height: 1.0, weight: 1.0 },
  ALDRIC,
  { title: 'Man-at-Arms', armor: kit(2, 3, 2), cloth: 0x4a2f4f, trim: 0x7a2a2a, strength: 1, skill: 0.7, hp: 105, height: 1.04, weight: 1.2 },
  { title: 'Knight', armor: kit(3, 3, 3), cloth: 0x6d1f1f, trim: 0xc9a043, strength: 1.05, skill: 0.85, hp: 110, height: 1.07, weight: 1.28 },
];
const SKINS = [0xe8bf9a, 0xd6a47c, 0xb07e58, 0x8a5a3c, 0x6a4430, 0xf1cfb0];
const HAIR = [0x1c1410, 0x2e2118, 0x4a3220, 0x6b4a2b, 0x8c5a2a, 0x9a948a, 0xc9a66b];
/** Every opponent's looks are decided at the start, so their faces can be made ready before they walk in. */
export const LOOKS = new Map(ROSTER.map((foe) => [foe, {
  skin: foe.skin ?? pick(SKINS),
  hair: foe.hair ?? pick(HAIR),
  hairStyle: foe.hairStyle ?? Math.floor(Math.random() * 3),
  beard: foe.beard ?? Math.floor(Math.random() * 3),
}]));

/** `extra`: rounds past the end of the roster, each a little stronger. */
export function foeLoadout(foe: Foe, weapon: WeaponDef, extra: number): Loadout {
  return {
    name: foe.title,
    weapon,
    armor: foe.armor,
    cloth: foe.cloth,
    trim: foe.trim,
    ...LOOKS.get(foe)!,
    warriorBand: foe.warriorBand,
    height: foe.height,
    weight: foe.weight,
    strength: foe.strength + extra * 0.04,
    hp: foe.hp + extra * 10,
  };
}

/** Something to pick on the home page. Its picture is public/menu/<row>-<id>.webp. */
export interface Choice { id: string; name: string; desc: string }

/** Who you can be. A new fighter needs an entry here and a picture, nothing else. */
export const FIGHTERS: (Choice & { loadout(weapon: WeaponDef): Loadout })[] = [
  {
    id: 'recruit', name: 'Recruit', desc: '1.72 m, 63 kg. A padded coat and a bare head.',
    loadout: (weapon) => ({
      name: 'Recruit', weapon, armor: kit(0, 1, 0), cloth: 0x2e4d6e, trim: 0x2a3550,
      skin: 0xd9a77f, hair: 0x3a2a1c, hairStyle: 1, beard: 1, height: 0.98, weight: 0.94, strength: 1, hp: 100,
    }),
  },
  {
    id: 'aldric', name: 'Aldric', desc: '1.80 m, 76 kg. Plate from the neck down, bare head.',
    loadout: (weapon) => foeLoadout(ALDRIC, weapon, 0),
  },
  {
    id: 'knight', name: 'Templar', desc: '1.87 m, 86 kg. Full plate and a closed helm.',
    loadout: (weapon) => ({
      name: 'Templar', weapon, armor: kit(3, 3, 3), cloth: 0xd9d2c2, trim: 0x9c1f1f,
      skin: 0xd9a77f, hair: 0x3a2a1c, hairStyle: 1, beard: 1, height: 1.07, weight: 1.28, strength: 1.05, hp: 110,
    }),
  },
];
export const ARMS: (Choice & { id: WeaponDef['id'] })[] = [
  { id: 'longsword', name: 'Longsword', desc: 'Fast. Cuts flesh, glances off mail and plate.' },
  { id: 'mace', name: 'Mace', desc: 'Slow and heavy. Breaks men inside their armour.' },
  { id: 'spear', name: 'Spear', desc: 'The longest reach. Thrust hard to find the gaps.' },
];
