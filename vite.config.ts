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
    // The licences that ask to travel with the program: PDF.js (Apache-2.0), PDFium inside
    // EmbedPDF's build (BSD-3-Clause and Apache-2.0), Foliate.js (MIT).
    cpSync('node_modules/pdfjs-dist/LICENSE', 'dist/licenses/pdf.js.txt');
    cpSync('node_modules/@embedpdf/pdfium/LICENSE', 'dist/licenses/embedpdf-pdfium.txt');
    cpSync('node_modules/@embedpdf/pdfium/LICENSE.pdfium', 'dist/licenses/pdfium.txt');
    cpSync('src/vendor/foliate-js/LICENSE', 'dist/licenses/foliate-js.txt');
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
