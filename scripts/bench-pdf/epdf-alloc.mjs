// Which code made the objects that are still alive in the page after 40 jumps through the
// book (Chrome's sampling heap profiler: live memory by the function that allocated it).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').split(path.sep).join('/');
const { launch, wait } = await import(pathToFileURL(`${repo}/scripts/lib/launch.mjs`).href);
const SOURCE = process.argv[2];
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-alloc-'));
fs.copyFileSync(SOURCE, path.join(work, 'big.pdf'));
const h = await launch({ files: { 'note.md': '# n\n' }, work, open: 'note.md', scale: 1.25, settings: { autosave: false, pdfEngine: 'embedpdf', sidebar: false } });
const L = (fn, a) => h.page.evaluate(fn, a);
const cdp = (method, params = {}) =>
  h.app.evaluate(async ({ BrowserWindow }, [method, params]) => {
    const dbg = BrowserWindow.getAllWindows()[0].webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    return dbg.sendCommand(method, params);
  }, [method, params]);
try {
  await L((f) => window.__lampnote.openFile(f), h.file('big.pdf'));
  for (let i = 0; i < 100; i++) {
    if (/of 2,288/.test(await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? ''))) break;
    await wait(200);
  }
  await wait(3000);
  await cdp('HeapProfiler.enable');
  await cdp('HeapProfiler.startSampling', { samplingInterval: 32768 });
  for (let i = 1; i <= 40; i++) {
    await L((n) => document.querySelector('.editor-host.active embedpdf-viewer').viewer.get('stage').goToPage(n), i * 50);
    await wait(500);
  }
  await wait(3000);
  await cdp('HeapProfiler.collectGarbage');
  const { profile } = await cdp('HeapProfiler.getSamplingProfile');
  // Self size per function, and the chain of callers for the biggest.
  const rows = [];
  const walk = (node, stack) => {
    const f = node.callFrame;
    const name = `${f.functionName || '(anonymous)'} @ ${String(f.url).split('/').pop()}:${f.lineNumber + 1}`;
    const here = [...stack, name];
    if (node.selfSize > 0) rows.push({ name, size: node.selfSize, stack: here });
    for (const c of node.children ?? []) walk(c, here);
  };
  walk(profile.head, []);
  const total = rows.reduce((s, r) => s + r.size, 0);
  const by = new Map();
  for (const r of rows) {
    const e = by.get(r.name) ?? { size: 0, stack: r.stack, top: 0 };
    e.size += r.size;
    if (r.size > e.top) {
      e.top = r.size;
      e.stack = r.stack;
    }
    by.set(r.name, e);
  }
  console.log(`live memory allocated during the 40 jumps: ${Math.round(total / 1048576)} MB`);
  for (const [name, e] of [...by].sort((a, b) => b[1].size - a[1].size).slice(0, 14)) {
    console.log(`\n${String(Math.round(e.size / 1048576)).padStart(4)} MB  ${name}`);
    console.log('         called from: ' + e.stack.slice(-7, -1).reverse().join('  <  '));
  }
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
