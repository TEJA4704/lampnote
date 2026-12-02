// The page tools, blacking out and passwords, run by PDFium in a worker (./worker.ts), which is
// started the first time one of them is used.

/** A box on a page, in PDF points from the page's top-left corner (as PDFium counts them). */
export interface PdfBox {
  page: number; // 0-based
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PdfStep =
  | { do: 'turn'; pages: number[]; quarter: 1 | 3 }
  | { do: 'remove'; pages: number[] }
  | { do: 'move'; pages: number[]; to: number }
  | { do: 'insert'; from: ArrayBuffer; fromPassword?: string; at: number; pages?: number[] }
  | { do: 'blackout'; boxes: PdfBox[] }
  | { do: 'protect'; password: string }
  | { do: 'unprotect' }
  | { do: 'clean' };

export interface PdfJob {
  bytes: ArrayBuffer;
  password?: string;
  steps: PdfStep[];
  /** "append": the change added to the end (every earlier byte kept). "whole": written anew. */
  save: 'append' | 'whole';
  /** Copy these pages (0-based) into a new PDF instead. */
  extract?: number[];
}

export interface PdfJobResult {
  bytes: Uint8Array;
  pageCount: number;
}

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (r: PdfJobResult) => void; fail: (e: Error) => void }>();

function theWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'pdfium' });
  worker.onmessage = (e: MessageEvent<any>) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    if (e.data.error) w.fail(new Error(e.data.error));
    else w.ok({ bytes: e.data.bytes, pageCount: e.data.pageCount });
  };
  // The worker itself failed (out of memory on a huge PDF, say): every job waiting is told, and
  // the next job starts a fresh worker.
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.fail(new Error(e.message || 'The PDF tools stopped.'));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function runPdfJob(job: PdfJob): Promise<PdfJobResult> {
  const id = ++seq;
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    const transfer: Transferable[] = [job.bytes];
    for (const s of job.steps) if (s.do === 'insert') transfer.push(s.from);
    theWorker().postMessage({ ...job, id }, transfer);
  });
}
