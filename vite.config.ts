import { defineConfig } from 'vite';

// The editor is plain web code. The same build runs in the browser (with an
// in-memory folder, for testing) and inside the Electron desktop shell.
export default defineConfig({
  base: './',
  // When this build was made, for the About box: two builds of one version can be told apart.
  define: { __LAMPNOTE_BUILT__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  build: {
    target: 'chrome128',
    outDir: 'dist',
    chunkSizeWarningLimit: 6000,
    sourcemap: false,
  },
  server: { port: 5195, strictPort: true },
  worker: { format: 'es' },
});
