// Where the memory is after opening the 2,288-page book: each process, and inside the tab the
// page and each worker (script memory, and "backing stores": ArrayBuffers and WebAssembly memory).
//   node epdf-heaps.mjs <pdf> pdfjs|embedpdf [bytes|url|lazy] [use]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').split(path.sep).join('/');
const { launch, wait } = await import(pathToFileURL(`${repo}/scripts/lib/launch.mjs`).href);
const [SOURCE, engine = 'embedpdf', how = 'bytes', use = ''] = process.argv.slice(2);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-heaps-'));
fs.copyFileSync(SOURCE, path.join(work, 'big.pdf'));
const h = await launch({ files: { 'note.md': '# n\n' }, work, open: 'note.md', scale: 1.25, settings: { autosave: false, pdfEngine: engine, sidebar: false } });
const L = (fn, a) => h.page.evaluate(fn, a);
const MB = (n) => Math.round((n ?? 0) / 1048576);
async function heaps() {
  return h.app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    const dbg = wc.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    const sessions = (globalThis.__sessions ??= new Map());
    const onMsg = (_e, method, params) => {
      if (method === 'Target.attachedToTarget') sessions.set(params.sessionId, params.targetInfo);
    };
    if (!globalThis.__listening) { dbg.on('message', onMsg); globalThis.__listening = true; }
    await dbg.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await new Promise((r) => setTimeout(r, 500));
    const out = [];
    const read = async (label, sessionId) => {
      try {
        await dbg.sendCommand('HeapProfiler.collectGarbage', {}, sessionId);
        const u = await dbg.sendCommand('Runtime.getHeapUsage', {}, sessionId);
        out.push({ label, used: u.usedSize, total: u.totalSize, backing: u.backingStorageSize, embedder: u.embedderHeapUsedSize });
      } catch (e) {
        out.push({ label, error: String(e.message ?? e) });
      }
    };
    await read('the page', undefined);
    for (const [sid, info] of sessions) await read(`${info.type}: ${String(info.url).split('/').pop().slice(0, 40)}`, sid);
    return out;
  });
}
const procs = () => h.app.evaluate(({ app }) => Object.fromEntries(app.getAppMetrics().map((m) => [m.type + (m.name ? ':' + m.name : ''), Math.round((m.memory?.workingSetSize ?? 0) / 1024)])));
const show = async (label) => {
  const p = await procs();
  const hs = await heaps();
  const p2 = await procs();
  console.log(`\n${label}\n  processes before collecting: ${JSON.stringify(p)}\n  processes after collecting:  ${JSON.stringify(p2)}`);
  for (const x of hs) console.log('  ' + (x.error ? `${x.label}: ${x.error}` : `${x.label.padEnd(48)} script ${String(MB(x.used)).padStart(4)} MB (reserved ${MB(x.total)}), backing stores ${String(MB(x.backing)).padStart(4)} MB`));
};
try {
  await L((how) => {
    if (how === 'url') window.__lampnoteEmbedUrl = true;
    if (how === 'lazy') window.__lampnoteEmbedLazy = true;
    if (how === 'notext') window.__lampnoteFeatures = { text: false };
    if (how === 'bare') window.__lampnoteFeatures = { text: false, annotations: false, shapes: false, comments: false, stamps: false, signatures: false, forms: false, redaction: false, measurement: false, search: false };
  }, how);
  await wait(1000);
  await L((f) => window.__lampnote.openFile(f), h.file('big.pdf'));
  for (let i = 0; i < 100; i++) {
    if (/of 2,288/.test(await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? ''))) break;
    await wait(200);
  }
  await wait(4000);
  await show(`${engine}, fed by ${how}: 4 s after opening`);
  if (use) {
    // The same use for both: 40 jumps of 50 pages each, half a second apart.
    for (let i = 1; i <= 40; i++) {
      await L(([engine, n]) => {
        if (engine === 'embedpdf') document.querySelector('.editor-host.active embedpdf-viewer').viewer.get('stage').goToPage(n);
        else window.__lampnote.places.richViewOf(window.__lampnote.active()).reveal(n * 1000);
      }, [engine, i * 50]);
      await wait(500);
    }
    await wait(3000);
    await show(`${engine}: after 40 jumps through the book`);
  }
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
