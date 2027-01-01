import type { Beast } from '../beasts/beast';
import type { Fighter } from '../fighter/fighter';

/** Anyone who can be fought: a person with a weapon, or an animal. `beast` tells which. */
export type Being = Fighter | Beast;
