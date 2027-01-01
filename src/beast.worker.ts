import type { BeastKind } from './beastshapes';
import { sculpt } from './beastskin';

/** Sculpts animals away from the page, so that it never stops. */
onmessage = ({ data }: MessageEvent<BeastKind>) => {
  const hide = sculpt(data);
  postMessage({ kind: data, hide }, { transfer: [hide.index.buffer, ...Object.values(hide.attributes).map((a) => a.array.buffer)] });
};
