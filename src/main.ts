import { Game } from './game';

// Styles are linked from index.html's <head> so they load before the first paint.
document.body.classList.add('ready');

// Rapier's .wasm is streamed and compiled while the module graph loads; the
// loading screen in index.html is already painted by then.
performance.mark('boot');

const status = (text: string) => {
  const el = document.getElementById('loadingStatus');
  if (el) el.textContent = text;
};
/** Let the browser paint the loading screen before the next block of heavy work. */
const nextPaint = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function boot() {
  status('Building the arena…');
  await nextPaint();
  const game = new Game(document.getElementById('app')!);
  performance.mark('scene-built');
  if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
  status('Raising the stands…');
  await nextPaint();
  await game.init();
}

boot().catch((err: unknown) => {
  console.error(err);
  status(`Failed to start: ${String(err)}`);
});
