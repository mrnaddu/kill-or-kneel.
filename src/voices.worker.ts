import { CRIES, type CryName } from './voices';

/** Works out the crowd's voices away from the game, so that neither loading nor play waits for them. */
const send = self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void };
for (const name of ['murmur', 'roar', 'ooh', 'beat', 'gasp', 'groan', 'claps'] satisfies CryName[]) {
  const [build, count] = CRIES[name];
  const takes = Array.from({ length: count }, build);
  send.postMessage({ name, takes }, takes.flat().map((ch) => ch.buffer));
}
self.close();
