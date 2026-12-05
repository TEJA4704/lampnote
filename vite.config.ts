import { defineConfig, type Plugin } from 'vite';
import { cpSync } from 'node:fs';

// The licences that ask to travel with the program: EmbedPDF (Apache-2.0, the PDF viewer and
// its engine), PDFium inside it (BSD-3-Clause and Apache-2.0), Foliate.js (MIT).
const licences = (): Plugin => ({
  name: 'lampnote-licences',
  apply: 'build',
  closeBundle() {
    cpSync('node_modules/@embedpdf/viewer/LICENSE', 'dist/licenses/embedpdf.txt');
    cpSync('vendor/embedpdf/CHANGES.txt', 'dist/licenses/embedpdf-changes.txt');
    cpSync('node_modules/@embedpdf/pdfium/LICENSE', 'dist/licenses/embedpdf-pdfium.txt');
    cpSync('node_modules/@embedpdf/pdfium/LICENSE.pdfium', 'dist/licenses/pdfium.txt');
    cpSync('src/vendor/foliate-js/LICENSE', 'dist/licenses/foliate-js.txt');
    cpSync('src/ui/packs/LICENSE-fluent.txt', 'dist/licenses/fluent-icons.txt');
    cpSync('src/ui/packs/LICENSE-phosphor.txt', 'dist/licenses/phosphor-icons.txt');
  },
});

// The editor is plain web code. The same build runs in the browser (with an
// in-memory folder, for testing) and inside the Electron desktop shell.
export default defineConfig({
  base: './',
  // When this build was made, for the About box: two builds of one version can be told apart.
  define: { __LAMPNOTE_BUILT__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  plugins: [licences()],
  build: {
    target: 'chrome128',
    outDir: 'dist',
    chunkSizeWarningLimit: 6000,
    sourcemap: false,
  },
  server: { port: 5195, strictPort: true },
  worker: { format: 'es' },
});
