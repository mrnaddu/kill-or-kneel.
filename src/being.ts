import type { Beast } from './beast';
import type { Fighter } from './fighter';

/** Anyone who can be fought: a person with a weapon, or an animal. `beast` tells which. */
export type Being = Fighter | Beast;
