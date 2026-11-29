import { defineConfig } from 'vite';

// The editor is plain web code. The same build runs in the browser (with an
// in-memory folder, for testing) and inside the Electron desktop shell.
export default defineConfig({
  base: './',
  build: {
    target: 'chrome128',
    outDir: 'dist',
    chunkSizeWarningLimit: 6000,
    sourcemap: false,
  },
  server: { port: 5195, strictPort: true },
  worker: { format: 'es' },
});
