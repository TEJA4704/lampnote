// How large the engine's WebAssembly memory is (it can grow, never shrink): after opening the
// book, after 40 jumps, after closing the document. And: does selecting text still work on a page
// visited long ago, now that old pages' text layouts are dropped?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').split(path.sep).join('/');
const { launch, wait } = await import(pathToFileURL(`${repo}/scripts/lib/launch.mjs`).href);
const SOURCE = process.argv[2];
// A line in front of the built worker that remembers the engine's memory object.
const assets = path.join(repo, 'dist', 'assets');
const workerFile = path.join(assets, fs.readdirSync(assets).find((n) => /^embedpdf-worker-.*\.js$/.test(n) && !n.includes('source')));
const original = fs.readFileSync(workerFile, 'utf8');
const hook = `(()=>{const keep=(r)=>{try{const i=r.instance??r;for(const v of Object.values(i.exports))if(v instanceof WebAssembly.Memory)self.__mem=v}catch{}return r};const a=WebAssembly.instantiate.bind(WebAssembly);WebAssembly.instantiate=(...x)=>a(...x).then(keep);if(WebAssembly.instantiateStreaming){const b=WebAssembly.instantiateStreaming.bind(WebAssembly);WebAssembly.instantiateStreaming=(...x)=>b(...x).then(keep)}})();`;
fs.writeFileSync(workerFile, hook + original);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-wasm-'));
fs.copyFileSync(SOURCE, path.join(work, 'big.pdf'));
const h = await launch({ files: { 'note.md': '# n\n' }, work, open: 'note.md', scale: 1.25, settings: { autosave: false, pdfEngine: 'embedpdf', sidebar: false } });
const L = (fn, a) => h.page.evaluate(fn, a);
const wasmMB = async () => {
  for (const w of h.page.workers()) {
    const n = await w.evaluate(() => (self.__mem ? self.__mem.buffer.byteLength : -1)).catch(() => -1);
    if (n > 0) return Math.round(n / 1048576);
  }
  return -1;
};
const tab = () => h.app.evaluate(({ app }) => Math.round((app.getAppMetrics().find((m) => m.type === 'Tab')?.memory?.workingSetSize ?? 0) / 1024));
const go = (n) => L((n) => document.querySelector('.editor-host.active embedpdf-viewer').viewer.get('stage').goToPage(n), n);
const selectOn51 = async (label) => {
  await L(() => (window.__warmLog = []));
  await go(50);
  const tArrive = Date.now();
  let loadedAfter = -1;
  for (let i = 0; i < 60; i++) { if (await L(() => { const v = document.querySelector('.editor-host.active embedpdf-viewer').viewer; return v.get('stage').getCurrentPageIndex() === 50 && v.get('selection').isLoaded(v.get('stage').getCurrentPage()); })) { loadedAfter = Date.now() - tArrive; break; } await wait(100); }
  console.log('   text layout of the page arrived by itself after ' + loadedAfter + ' ms');
  const box = await L(() => {
    const r = document.querySelector('.editor-host.active embedpdf-viewer').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const state = () => L(() => {
    const v = document.querySelector('.editor-host.active embedpdf-viewer').viewer;
    const page = v.get('stage').getCurrentPage();
    return v.get('selection').isLoaded(page);
  });
  const before = await state();
  console.log('   warm-up passes saw pages:', JSON.stringify(await L(() => window.__warmLog)));
  console.log('   visible pages and whether each has its text layout:', await L(() => { const v = document.querySelector('.editor-host.active embedpdf-viewer').viewer; const sel = v.get('selection'); return JSON.stringify(v.get('stage').listVisiblePages().map((p) => [p.pageIndex, sel.isLoaded(p.ref)])) + ' current ' + v.get('stage').getCurrentPageIndex(); }));
  // A real mouse over the page: the viewer asks for the page's text layout when it is not there.
  await h.page.mouse.move(box.x - 40, box.y - 30);
  await h.page.mouse.move(box.x, box.y, { steps: 6 });
  await wait(900);
  const after = await state();
  const asked = await L(async () => { const v = document.querySelector('.editor-host.active embedpdf-viewer').viewer; const page = v.get('stage').getCurrentPage(); await v.get('selection').ensureLoaded(page); return v.get('selection').isLoaded(page) + ' (current page index ' + v.get('stage').getCurrentPageIndex() + ', can select: ' + v.get('selection').canSelect() + ')'; });
  console.log('   asked for directly: ' + asked);
  const n = await L(async () => {
    const v = document.querySelector('.editor-host.active embedpdf-viewer').viewer;
    const sel = v.get('selection');
    sel.selectPage(v.get('stage').getCurrentPage());
    const text = await sel.readText();
    sel.clear();
    return text.length + ' characters, starting ' + JSON.stringify(text.trim().slice(0, 50));
  });
  console.log(label + ': text layout there before the mouse came: ' + before + ', after: ' + after + '; the whole page selected: ' + n);
};
try {
  // (The viewer fetches the file from the shell: the view's own way.)
  // ENGINE_MEMORY="64,32": the engine's budgets for parsed pages and decoded images, in MB.
  if (process.env.ENGINE_MEMORY) {
    const [pages, images] = process.env.ENGINE_MEMORY.split(',').map(Number);
    await L(([pages, images]) => (window.__lampnoteEngineMemory = { parsedPagesBytes: pages * 1048576, decodedImagesBytes: images * 1048576 }), [pages, images]);
    console.log(`engine budgets: parsed pages ${pages} MB, decoded images ${images} MB`);
  }
  await L((f) => window.__lampnote.openFile(f), h.file('big.pdf'));
  for (let i = 0; i < 100; i++) {
    if (/of 2,288/.test(await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? ''))) break;
    await wait(200);
  }
  await wait(3000);
  await selectOn51('selecting on page 51, just opened');
  console.log(`after opening:   engine's WebAssembly memory ${await wasmMB()} MB, tab ${await tab()} MB`);
  for (let i = 1; i <= (process.env.NOJUMPS ? 0 : Number(process.env.JUMPS ?? 40)); i++) {
    await go(i * 50);
    await wait(500);
    if (i % 10 === 0) console.log(`after ${i} jumps:  engine's WebAssembly memory ${await wasmMB()} MB, tab ${await tab()} MB`);
  }
  await selectOn51('selecting on page 51 again, after the jumps (its text layout was dropped since)');
  // Find still counts every page.
  const found = await L(async () => {
    const v = document.querySelector('.editor-host.active embedpdf-viewer').viewer;
    const r = await v.get('search').search({ text: 'binary search' });
    return r.hitCount;
  });
  console.log(`find "binary search": ${found} hits; engine's WebAssembly memory ${await wasmMB()} MB, tab ${await tab()} MB`);
  console.log('errors:', h.errors.slice(0, 4));
} finally {
  await h.close();
  fs.writeFileSync(workerFile, original);
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
