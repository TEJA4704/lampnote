import { defineConfig, type Plugin } from 'vite';
import { cpSync } from 'node:fs';

// PDF.js reads two folders of its own while drawing some PDFs: character maps (for Chinese,
// Japanese and Korean text) and the standard fonts (for PDFs that name a font without carrying
// it). They are copied beside the app, so nothing is ever fetched from the internet for them.
const pdfjsAssets = (): Plugin => ({
  name: 'lampnote-pdfjs-assets',
  apply: 'build',
  closeBundle() {
    cpSync('node_modules/pdfjs-dist/cmaps', 'dist/pdfjs/cmaps', { recursive: true });
    cpSync('node_modules/pdfjs-dist/standard_fonts', 'dist/pdfjs/standard_fonts', { recursive: true });
  },
});

// The editor is plain web code. The same build runs in the browser (with an
// in-memory folder, for testing) and inside the Electron desktop shell.
export default defineConfig({
  base: './',
  // When this build was made, for the About box: two builds of one version can be told apart.
  define: { __LAMPNOTE_BUILT__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  plugins: [pdfjsAssets()],
  build: {
    target: 'chrome128',
    outDir: 'dist',
    chunkSizeWarningLimit: 6000,
    sourcemap: false,
  },
  server: { port: 5195, strictPort: true },
  worker: { format: 'es' },
});
