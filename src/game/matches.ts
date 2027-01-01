import type { BeastKind } from '../beasts/beastshapes';
import { ROSTER, type Foe } from './roster';

/** Who comes in by the far gate: a man from the roster, or an animal. */
export type Opponent = { foe: Foe } | { beast: BeastKind };
export interface Match {
  id: string; name: string; desc: string;
  /** Each round's opponents. After the last round they keep coming, a little stronger every time. */
  rounds: Opponent[][];
  /** Over once they are dead: nobody else comes in. */
  once?: true;
}

const man = (i: number): Opponent => ({ foe: ROSTER[i] });
const beast = (kind: BeastKind): Opponent => ({ beast: kind });

export const MATCHES: Match[] = [
  { id: 'duel', name: 'Swordsmen', desc: 'One man at a time, each better than the last.', rounds: ROSTER.map((foe) => [{ foe }]) },
  { id: 'pair', name: 'Two men', desc: 'Two at once. Keep one behind the other.', rounds: [[man(0), man(1)], [man(1), man(2)], [man(2), man(3)]] },
  { id: 'wolf', name: 'Wolf', desc: 'Fast. It bites and is gone before you swing.', rounds: [[beast('wolf')]], once: true },
  { id: 'bear', name: 'Bear', desc: 'It charges and lunges but cannot turn. Step aside, and never stand under it.', rounds: [[beast('bear')]], once: true },
  { id: 'tiger', name: 'Tiger', desc: 'It circles, crouches, then leaps. Step aside and cut.', rounds: [[beast('tiger')]], once: true },
];
