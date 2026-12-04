// Jobs on a PDF done by PDFium in a worker (./worker.ts), which is started the first time it is
// needed: a copy with a password put on or taken off, and the PDF's own text (the words on a
// page: listed, changed, removed, and new lines added).

/** A piece of a page's own text, as PDFium holds it (a "text object"). */
export interface TextPiece {
  /** Its place in the page's list of objects (valid for the bytes it was read from). */
  index: number;
  text: string;
  /** Where it is, in points, from the crop box's top-left corner, y down (the viewer's page space). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Its size in points (the font size times the text's own scale). */
  size: number;
  font: string;
}

/** One change to a page's text. */
export type TextChange =
  | { do: 'set'; index: number; text: string }
  | { do: 'remove'; index: number }
  /**
   * A whole line, made of one or many pieces (a PDF may write each letter apart, for a
   * hand-written look): its words become `text`, written straight from its first piece on the
   * line's middle baseline, and the other pieces go. Empty `text` removes the line.
   */
  | { do: 'line'; indexes: number[]; text: string }
  /** A new line: its left end on the baseline at (x, y), page space as above. */
  | { do: 'add'; x: number; y: number; size: number; text: string };

export type PdfStep =
  | { do: 'protect'; password: string }
  | { do: 'unprotect' }
  | { do: 'textList'; page: number }
  | { do: 'textEdit'; page: number; changes: TextChange[] };

export interface PdfJob {
  bytes: ArrayBuffer;
  /** The password the PDF opens with now, when it has one. */
  password?: string;
  step: PdfStep;
}

export interface PdfJobResult {
  /** The whole new PDF (for textEdit: the PDF as it was, with the change added to its end). */
  bytes: Uint8Array;
  /** textList: the page's text pieces. */
  pieces?: TextPiece[];
  /** textEdit: how many changed pieces had to take a standard font (theirs lacked a letter). */
  fellBack?: number;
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
    else w.ok({ bytes: e.data.bytes, pieces: e.data.pieces, fellBack: e.data.fellBack });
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
