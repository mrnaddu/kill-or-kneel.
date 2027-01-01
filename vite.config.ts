import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

// The game runs entirely in the browser: the build is plain files that any static host can serve.
export default defineConfig({
  // Relative addresses, so it also works from a subfolder (GitHub Pages, itch.io).
  base: './',
  // Rapier ships a real .wasm file; the plugin lets the browser stream-compile it
  // instead of decoding megabytes of embedded base64 on the main thread.
  plugins: [wasm()],
  optimizeDeps: { exclude: ['@dimforge/rapier3d'] },
  build: {
    target: 'esnext',
    // three.js alone is over the default limit, and every part of it is needed from the start.
    chunkSizeWarningLimit: 900,
    // Libraries change far less often than the game: in their own files they stay in the browser's cache when the game is updated.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
            { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]/ },
          ],
        },
      },
    },
  },
});
