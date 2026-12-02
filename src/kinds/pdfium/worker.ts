/// <reference lib="webworker" />
// PDFium (EmbedPDF's build of the engine inside Chrome, compiled to WebAssembly) in a worker of
// its own: the page tools, blacking out, passwords. It is fetched the first time one of them is
// used. A damaged or hostile PDF can only make this worker fail; it reaches nothing else.
//
// What it hands back is always a whole PDF. "append" saves add the change to the end of the file
// as it was (PDFium's incremental save), so every earlier byte is kept; "whole" saves write the
// file anew, which blacking out and passwords need (the text under a black box must be gone from
// every revision, and a password changes every object).

import { init } from '@embedpdf/pdfium';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import type { PdfJob, PdfJobResult } from './tools';

const INCREMENTAL = 1;
const NO_INCREMENTAL = 2;

let ready: Promise<{ mod: any; engine: any }> | null = null;
function start() {
  ready ??= (async () => {
    const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
    const mod: any = await init({ wasmBinary } as any);
    mod.PDFiumExt_Init?.();
    // No fonts from the internet: PDFium's own fonts are enough to draw what is changed here.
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

function save(mod: any, engine: any, doc: any, flags: number): Uint8Array {
  const ctx = engine.cache.getContext(doc.id);
  const w = mod.PDFiumExt_OpenFileWriter();
  try {
    if (!mod.FPDF_SaveAsCopy(ctx.docPtr, w, flags)) throw new Error('PDFium could not write the PDF.');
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
  const open = (bytes: ArrayBuffer, password?: string) => done<any>(engine.openDocumentBuffer({ id: 'd' + ++ids, content: bytes }, password ? { password } : undefined));
  const doc = await open(job.bytes, job.password);
  const others: any[] = [];
  try {
    const ptr = () => engine.cache.getContext(doc.id).docPtr;
    const count = () => mod.FPDF_GetPageCount(ptr());
    const check = (pages: number[]) => {
      const n = count();
      for (const p of pages) if (!(Number.isInteger(p) && p >= 0 && p < n)) throw new Error(`There is no page ${p + 1}.`);
    };
    // Pages copied into a new PDF of their own: nothing else happens.
    if (job.extract) {
      check(job.extract);
      const buf = new Uint8Array(await done<ArrayBuffer>(engine.extractPages(doc, job.extract)));
      return { bytes: buf, pageCount: job.extract.length };
    }
    for (const step of job.steps) {
      switch (step.do) {
        case 'turn': {
          check(step.pages);
          for (const p of step.pages) {
            const page = mod.FPDF_LoadPage(ptr(), p);
            if (!page) throw new Error(`Page ${p + 1} could not be read.`);
            mod.FPDFPage_SetRotation(page, (mod.FPDFPage_GetRotation(page) + step.quarter) % 4);
            mod.FPDF_ClosePage(page);
          }
          break;
        }
        case 'remove': {
          check(step.pages);
          if (step.pages.length >= count()) throw new Error('A PDF must keep at least one page.');
          for (const p of [...new Set(step.pages)].sort((a, b) => b - a)) mod.FPDFPage_Delete(ptr(), p);
          break;
        }
        case 'move': {
          check(step.pages);
          const list = [...new Set(step.pages)].sort((a, b) => a - b);
          const to = Math.max(0, Math.min(count() - list.length, step.to));
          const p = mod.pdfium.wasmExports.malloc(4 * list.length);
          try {
            list.forEach((v, i) => (mod.pdfium.HEAP32[(p >> 2) + i] = v));
            if (!mod.FPDF_MovePages(ptr(), p, list.length, to)) throw new Error('The pages could not be moved.');
          } finally {
            mod.pdfium.wasmExports.free(p);
          }
          break;
        }
        case 'insert': {
          const src = await open(step.from, step.fromPassword);
          others.push(src);
          const pages = step.pages ?? Array.from({ length: src.pageCount }, (_, i) => i);
          await done(engine.importPages(doc, src, pages, Math.max(0, Math.min(count(), step.at))));
          break;
        }
        case 'blackout': {
          const byPage = new Map<number, typeof step.boxes>();
          for (const b of step.boxes) byPage.set(b.page, [...(byPage.get(b.page) ?? []), b]);
          check([...byPage.keys()]);
          for (const [p, boxes] of byPage) {
            const page = doc.pages[p];
            for (const [i, b] of boxes.entries()) {
              const rect = { origin: { x: b.x, y: b.y }, size: { width: b.w, height: b.h } };
              await done(engine.createPageAnnotation(doc, page, { type: 28, id: `lampnote-blackout-${p}-${i}`, pageIndex: p, rect, segmentRects: [rect], color: '#000000', strokeColor: '#000000' }));
            }
            await done(engine.applyAllRedactions(doc, page));
          }
          break;
        }
        case 'protect':
          if (!step.password) throw new Error('A password is needed.');
          // The password is needed to open it; once open, everything is allowed (printing, copying).
          await done(engine.setDocumentEncryption(doc, step.password, step.password, 0xffffffff));
          break;
        case 'unprotect':
          await done(engine.removeEncryption(doc));
          break;
        case 'clean':
          break;
      }
    }
    const bytes = save(mod, engine, doc, job.save === 'append' ? INCREMENTAL : NO_INCREMENTAL);
    return { bytes, pageCount: count() };
  } finally {
    for (const o of others) await done(engine.closeDocument(o)).catch(() => {});
    await done(engine.closeDocument(doc)).catch(() => {});
  }
}

self.onmessage = async (e: MessageEvent<PdfJob & { id: number }>) => {
  const { id } = e.data;
  try {
    const r = await run(e.data);
    (self as any).postMessage({ id, ...r }, [r.bytes.buffer]);
  } catch (err) {
    (self as any).postMessage({ id, error: plain(err) });
  }
};
