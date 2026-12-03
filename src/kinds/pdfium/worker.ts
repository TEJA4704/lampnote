/// <reference lib="webworker" />
// Jobs the PDF viewer's own engine does not do, by PDFium in a small worker of its own
// (EmbedPDF's earlier build of it, compiled to WebAssembly), fetched the first time it is used.
// A damaged or hostile PDF can only make this worker fail; it reaches nothing else.
// - A copy with a password put on or taken off: a whole PDF, written anew (a password changes
//   every object).
// - The PDF's own text: the pieces of a page listed; their words changed, a piece removed, a new
//   line added. The PDF comes back as it was with the change added to its end.

import { init } from '@embedpdf/pdfium';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import type { PdfJob, PdfJobResult } from './tools';
import { editText, listText } from './text';

/** `FPDF_SaveAsCopy`: write the whole file, not an addition to it. */
const NO_INCREMENTAL = 2;
/** `FPDF_SaveAsCopy`: the file as it was, with what changed added to its end. */
const INCREMENTAL = 1;

let ready: Promise<{ mod: any; engine: any }> | null = null;
function start() {
  ready ??= (async () => {
    const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
    const mod: any = await init({ wasmBinary } as any);
    mod.PDFiumExt_Init?.();
    // No fonts from the internet: nothing is drawn here.
    const engine: any = new PdfiumNative(mod, { fontFallback: null } as any);
    return { mod, engine };
  })();
  return ready;
}

const done = <T>(t: any): Promise<T> => t.toPromise();
let ids = 0;

function plain(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as any;
    const m = e.message ?? e.reason?.message ?? e.reason ?? JSON.stringify(e);
    if (e.code === 4 || /password/i.test(String(m))) return 'PASSWORD: this PDF needs its password.';
    return String(m);
  }
  return String(err);
}

function save(mod: any, engine: any, doc: any, how = NO_INCREMENTAL): Uint8Array {
  const ctx = engine.cache.getContext(doc.id);
  const w = mod.PDFiumExt_OpenFileWriter();
  try {
    if (!mod.FPDF_SaveAsCopy(ctx.docPtr, w, how)) throw new Error('PDFium could not write the PDF.');
    const size = mod.PDFiumExt_GetFileWriterSize(w);
    const p = mod.pdfium.wasmExports.malloc(size);
    try {
      mod.PDFiumExt_GetFileWriterData(w, p, size);
      return mod.pdfium.HEAPU8.slice(p, p + size);
    } finally {
      mod.pdfium.wasmExports.free(p);
    }
  } finally {
    mod.PDFiumExt_CloseFileWriter(w);
  }
}

async function run(job: PdfJob): Promise<PdfJobResult> {
  const { mod, engine } = await start();
  const doc = await done<any>(engine.openDocumentBuffer({ id: 'd' + ++ids, content: job.bytes }, job.password ? { password: job.password } : undefined));
  try {
    if (job.step.do === 'textList' || job.step.do === 'textEdit') {
      const ctx = engine.cache.getContext(doc.id);
      if (job.step.do === 'textList') return { bytes: new Uint8Array(0), pieces: listText(mod, ctx.docPtr, job.step.page) };
      const { fellBack } = editText(mod, ctx.docPtr, job.step.page, job.step.changes);
      return { bytes: save(mod, engine, doc, INCREMENTAL), fellBack };
    }
    if (job.step.do === 'protect') {
      if (!job.step.password) throw new Error('A password is needed.');
      // The password is needed to open it; once open, everything is allowed (printing, copying).
      await done(engine.setDocumentEncryption(doc, job.step.password, job.step.password, 0xffffffff));
    } else {
      await done(engine.removeEncryption(doc));
    }
    return { bytes: save(mod, engine, doc) };
  } finally {
    await done(engine.closeDocument(doc)).catch(() => {});
  }
}

self.onmessage = async (e: MessageEvent<PdfJob & { id: number }>) => {
  const { id } = e.data;
  try {
    const r = await run(e.data);
    (self as any).postMessage({ id, ...r }, r.bytes.byteLength ? [r.bytes.buffer] : []);
  } catch (err) {
    (self as any).postMessage({ id, error: plain(err) });
  }
};
