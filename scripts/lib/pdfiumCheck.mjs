// A second pair of eyes for the PDF probes: PDFium (EmbedPDF's WebAssembly build) reads a saved
// PDF in Node, independently of the app, and says what is in it: pages, how each is turned, the
// marks on each, form values, the text. Reads only.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './launch.mjs';

const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
let engineP = null;
async function engine() {
  engineP ??= (async () => {
    const { init } = await imp('node_modules/@embedpdf/pdfium/dist/index.js');
    const { PdfiumNative } = await imp('node_modules/@embedpdf/engines/dist/lib/pdfium/index.js');
    const mod = await init({ wasmBinary: fs.readFileSync(path.join(root, 'node_modules/@embedpdf/pdfium/dist/pdfium.wasm')) });
    mod.PDFiumExt_Init?.();
    return new PdfiumNative(mod, { fontFallback: null });
  })();
  return engineP;
}
let n = 0;
const T = (t) => t.toPromise();

/** Annotation types by PDF number: 3 FreeText, 9 Highlight, 13 Stamp, 15 Ink, 20 Widget. */
export async function pdfInfo(bytes, password) {
  const E = await engine();
  let doc;
  try {
    doc = await T(E.openDocumentBuffer({ id: 'check' + ++n, content: new Uint8Array(bytes).slice().buffer }, password ? { password } : undefined));
  } catch (err) {
    return { error: String(err?.message ?? err?.reason?.message ?? JSON.stringify(err)) };
  }
  try {
    const pages = [];
    for (const p of doc.pages) {
      const annots = await T(E.getPageAnnotations(doc, p)).catch(() => []);
      const text = await T(E.extractText(doc, [p.index])).catch(() => '');
      pages.push({
        rotation: p.rotation,
        annots: annots.map((a) => a.type),
        fields: Object.fromEntries(annots.filter((a) => a.type === 20 && a.field).map((a) => [a.field.name, a.field.value])),
        text: String(text).replace(/\s+/g, ' ').trim(),
      });
    }
    return { pageCount: doc.pageCount, pages };
  } finally {
    await T(E.closeDocument(doc)).catch(() => {});
  }
}

/** True when `after` begins with every byte of `before`. */
export const keeps = (before, after) => after.length >= before.length && Buffer.from(after).subarray(0, before.length).equals(Buffer.from(before));
