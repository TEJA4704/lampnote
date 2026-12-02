// What EmbedPDF 3.5's viewer asks its engine for while it opens the 2,288-page book in Lampnote:
// every request to the engine's worker, by kind, with how long each took and how many bytes came
// back. Also the memory of each process, and of the worker's WebAssembly heap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').split(path.sep).join('/');
const { launch, wait } = await import(pathToFileURL(`${repo}/scripts/lib/launch.mjs`).href);
const SOURCE = process.argv[2];
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-wire-'));
fs.copyFileSync(SOURCE, path.join(work, 'big.pdf'));
const h = await launch({ files: { 'note.md': '# n\n' }, work, open: 'note.md', scale: 1.25, settings: { autosave: false, pdfEngine: 'embedpdf', sidebar: false } });
const L = (fn, a) => h.page.evaluate(fn, a);
try {
  await L(() => {
    const log = (window.__wire = { t0: 0, sent: [], got: [], workers: [] });
    const sizeOf = (v, depth = 0) => {
      if (v === null || v === undefined || depth > 12) return 0;
      if (v instanceof ArrayBuffer) return v.byteLength;
      if (ArrayBuffer.isView(v)) return v.byteLength;
      if (typeof v === 'string') return v.length;
      if (typeof v === 'number') return 8;
      if (v instanceof Blob) return v.size;
      if (Array.isArray(v)) return v.reduce((s, x) => s + sizeOf(x, depth + 1), 0);
      if (typeof v === 'object') return Object.values(v).reduce((s, x) => s + sizeOf(x, depth + 1), 0);
      return 0;
    };
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url, opts) {
        super(url, opts);
        log.workers.push(String(url).slice(-60));
        this.addEventListener('message', (e) => {
          const d = e.data;
          log.got.push({ at: performance.now(), jobId: d?.jobId ?? d?.id ?? null, tag: d?.tag ?? d?.kind ?? (d?.ok !== undefined ? 'encoded' : typeof d), bytes: sizeOf(d) });
        });
      }
      postMessage(msg, transfer) {
        log.sent.push({ at: performance.now(), jobId: msg?.jobId ?? msg?.id ?? null, kind: msg?.kind ?? msg?.tag ?? (msg?.wasmBinary || msg?.wasmUrl ? 'init' : Object.keys(msg ?? {}).slice(0, 4).join(',')), bytes: sizeOf(msg) });
        return super.postMessage(msg, transfer);
      }
    };
  });
  const t0 = await L(() => (window.__wire.t0 = performance.now()));
  await L((f) => window.__lampnote.openFile(f), h.file('big.pdf'));
  for (let i = 0; i < 80; i++) {
    if (/of 2,288/.test(await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? ''))) break;
    await wait(200);
  }
  await wait(4000);
  if (process.argv[3] === 'use') {
    await L(() => { window.__wire.mark = window.__wire.sent.length; });
    for (let i = 1; i <= 40; i++) {
      await L((n) => document.querySelector('.editor-host.active embedpdf-viewer').viewer.get('stage').goToPage(n), i * 50);
      await wait(500);
    }
    await wait(3000);
    await L(() => { const w = window.__wire; w.sent = w.sent.slice(w.mark); });
  }
  const r = await L(() => {
    const w = window.__wire;
    const by = {};
    const done = new Map(w.got.filter((g) => g.jobId !== null).map((g) => [g.jobId, g]));
    for (const s of w.sent) {
      const k = (by[s.kind] ??= { n: 0, ms: 0, out: 0, back: 0, first: Math.round(s.at - w.t0), last: 0 });
      k.n++;
      k.out += s.bytes;
      const g = done.get(s.jobId);
      if (g) {
        k.ms += g.at - s.at;
        k.back += g.bytes;
        k.last = Math.max(k.last, Math.round(g.at - w.t0));
      }
    }
    return { workers: w.workers, sent: w.sent.length, got: w.got.length, by, firstTags: w.got.slice(0, 6).map((g) => `${Math.round(g.at - w.t0)}ms ${g.tag} ${g.bytes}`) };
  });
  console.log('workers started:', r.workers);
  console.log(`requests ${r.sent}, answers ${r.got}; first answers: ${r.firstTags.join(' | ')}`);
  console.log('kind'.padEnd(34), 'count'.padStart(6), 'total ms'.padStart(9), 'sent MB'.padStart(8), 'back MB'.padStart(8), 'first@ms'.padStart(9), 'last@ms'.padStart(8));
  for (const [k, v] of Object.entries(r.by).sort((a, b) => b[1].ms - a[1].ms)) console.log(k.padEnd(34), String(v.n).padStart(6), String(Math.round(v.ms)).padStart(9), (v.out / 1048576).toFixed(1).padStart(8), (v.back / 1048576).toFixed(1).padStart(8), String(v.first).padStart(9), String(v.last).padStart(8));
  const mem = await h.app.evaluate(({ app }) => app.getAppMetrics().map((m) => `${m.type}${m.name ? ':' + m.name : ''} ${Math.round((m.memory?.workingSetSize ?? 0) / 1024)} MB`));
  console.log('processes:', mem.join(', '));
  console.log('page: JS heap', await L(() => Math.round(performance.memory.usedJSHeapSize / 1048576)), 'MB; pictures held:', await L(() => document.querySelector('.editor-host.active embedpdf-viewer').shadowRoot.querySelectorAll('img').length), '; elements in the viewer:', await L(() => document.querySelector('.editor-host.active embedpdf-viewer').shadowRoot.querySelectorAll('*').length));
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
