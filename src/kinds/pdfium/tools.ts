// A copy of a PDF with a password put on or taken off, made by PDFium in a worker
// (./worker.ts), which is started the first time it is needed.

export interface PdfJob {
  bytes: ArrayBuffer;
  /** The password the PDF opens with now, when it has one. */
  password?: string;
  step: { do: 'protect'; password: string } | { do: 'unprotect' };
}

export interface PdfJobResult {
  /** The whole new PDF. */
  bytes: Uint8Array;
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
    else w.ok({ bytes: e.data.bytes });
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
    theWorker().postMessage({ ...job, id }, [job.bytes]);
  });
}
