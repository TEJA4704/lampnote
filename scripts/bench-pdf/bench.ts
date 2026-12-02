// Stage 0 of the reader plan: the same PDF through PDF.js and through EmbedPDF (PDFium in
// WebAssembly), in the same Chromium as Lampnote. Run by scripts/bench-pdf/run.mjs.

import * as pdfjs from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createPdfiumEngine } from '@embedpdf/engines/pdfium-worker-engine';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';

const WIDTH = 900; // the page's width on screen, in CSS pixels
const dpr = devicePixelRatio;
const now = () => performance.now();
const ms = (t: number) => Math.round(now() - t);

async function bytes() {
  const t = now();
  const b = await (await fetch('/book.pdf')).arrayBuffer();
  return { b, fetch: ms(t) };
}

function show(label: string, c: HTMLCanvasElement) {
  const fig = document.createElement('figure');
  const cap = document.createElement('figcaption');
  cap.textContent = label;
  fig.append(cap, c);
  document.getElementById('out')!.append(fig);
}

(window as any).benchPdfjs = async (query: string, showPage: number) => {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker;
  const { b, fetch } = await bytes();
  const r: Record<string, unknown> = { fetch };
  let t = now();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(b), isEvalSupported: false, enableXfa: false }).promise;
  r.open = ms(t);
  r.pages = doc.numPages;
  const render = async (n: number) => {
    const t0 = now();
    const page = await doc.getPage(n);
    const scale = (WIDTH / page.getViewport({ scale: 1 }).width) * dpr;
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    await page.render({ canvas: c, viewport: vp } as any).promise;
    return { ms: ms(t0), c };
  };
  r.firstPage = (await render(1)).ms;
  r.middlePage = (await render(Math.floor(doc.numPages / 2))).ms;
  r.lastPage = (await render(doc.numPages)).ms;
  t = now();
  for (let n = 500; n < 510; n++) await render(n);
  r.tenPagesEach = Math.round(ms(t) / 10);
  t = now();
  const page = await doc.getPage(Math.floor(doc.numPages / 2));
  const text = await page.getTextContent();
  r.textOfAPage = ms(t);
  r.textItems = text.items.length;
  t = now();
  const outline = await doc.getOutline();
  r.contents = ms(t);
  r.contentsTop = outline?.length ?? 0;
  t = now();
  let hits = 0;
  const q = query.toLowerCase();
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent();
    const s = tc.items.map((i: any) => i.str ?? '').join(' ').toLowerCase();
    for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) hits++;
  }
  r.searchAll = ms(t);
  r.hits = hits;
  show('PDF.js', (await render(showPage)).c);
  return r;
};

(window as any).benchEmbed = async (query: string, showPage: number) => {
  const engine = createPdfiumEngine(wasmUrl, { fontFallback: null });
  const { b, fetch } = await bytes();
  const r: Record<string, unknown> = { fetch };
  let t = now();
  const doc = await engine.openDocumentBuffer({ id: 'book', content: b }).toPromise();
  r.open = ms(t);
  r.pages = doc.pageCount;
  const render = async (n: number) => {
    const t0 = now();
    const page = doc.pages[n - 1];
    const img = await engine.renderPageRaw(doc, page, { scaleFactor: WIDTH / page.size.width, dpr }).toPromise();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.byteLength), img.width, img.height), 0, 0);
    return { ms: ms(t0), c };
  };
  r.firstPage = (await render(1)).ms;
  r.middlePage = (await render(Math.floor(doc.pageCount / 2))).ms;
  r.lastPage = (await render(doc.pageCount)).ms;
  t = now();
  for (let n = 500; n < 510; n++) await render(n);
  r.tenPagesEach = Math.round(ms(t) / 10);
  t = now();
  const runs = await engine.getPageTextRuns(doc, doc.pages[Math.floor(doc.pageCount / 2) - 1]).toPromise();
  r.textOfAPage = ms(t);
  r.textItems = runs.runs.length;
  t = now();
  const marks = await engine.getBookmarks(doc).toPromise();
  r.contents = ms(t);
  r.contentsTop = marks.bookmarks.length;
  t = now();
  const found = await engine.searchAllPages(doc, query).toPromise();
  r.searchAll = ms(t);
  r.hits = found.total;
  show('EmbedPDF (PDFium)', (await render(showPage)).c);
  return r;
};

(window as any).ready = true;
