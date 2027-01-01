import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

// Rapier ships a real .wasm file; the plugin lets the browser stream-compile it
// instead of decoding megabytes of embedded base64 on the main thread.
export default defineConfig({
  plugins: [wasm()],
  optimizeDeps: { exclude: ['@dimforge/rapier3d'] },
  build: { target: 'esnext' },
});
