// EmbedPDF 3.5's engine alone, in Node, on the 2,288-page book: where the time and the memory go.
//   node engine-profile.mjs <pdf> wasm|native [bytes|file]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').split(path.sep).join('/');
const { localEngine } = await import(pathToFileURL(`${repo}/node_modules/@embedpdf/engine/dist/index.js`).href);
const [file, runtime = 'wasm', how = 'bytes'] = process.argv.slice(2);
const MB = (n) => Math.round(n / 1048576);
const mem = () => {
  const m = process.memoryUsage();
  return `rss ${MB(m.rss)} MB (heap ${MB(m.heapUsed)}, buffers ${MB(m.arrayBuffers)}, external ${MB(m.external)})`;
};
const out = [];
const step = async (label, fn) => {
  const t = performance.now();
  let r;
  try {
    r = await fn();
  } catch (e) {
    out.push(`${label.padEnd(44)} FAILED ${String(e?.message ?? e).slice(0, 120)}`);
    return undefined;
  }
  out.push(`${label.padEnd(44)} ${String(Math.round(performance.now() - t)).padStart(6)} ms   ${mem()}`);
  return r;
};
out.push(`runtime ${runtime}, opened from ${how}; start: ${mem()}`);
const engine = localEngine(process.env.NOFONTOPT ? { runtime: { prefer: runtime } } : { runtime: { prefer: runtime }, defaultFallbackFonts: false });
await step('warmup (start PDFium)', () => engine.warmup?.());
const bytes = how === 'bytes' ? await step('read the file (Node)', async () => fs.readFileSync(file)) : null;
const doc = await step('engine.open', () => (how === 'bytes' ? engine.open({ kind: 'bytes', bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) : engine.open({ kind: 'layerFile', basePath: file })));
const list = await step('pages.list (every page: size, turn)', () => doc.pages.list());
const pages = list.pages;
out.push(`  ${pages.length} pages`);
await step('outline', () => doc.outline?.get?.() ?? doc.outline?.list?.());
const p1 = doc.page(pages[0].ref);
await step('render page 1 (width 1000, png)', () => p1.render.image({ viewport: { kind: 'width', width: 1000 }, format: 'png' }));
await step('render page 1 again', () => p1.render.image({ viewport: { kind: 'width', width: 1000 }, format: 'png' }));
await step('render page 1 (bmp)', () => p1.render.image({ viewport: { kind: 'width', width: 1000 }, format: 'bmp' }));
await step('render page 1500 (png)', () => doc.page(pages[1499].ref).render.image({ viewport: { kind: 'width', width: 1000 }, format: 'png' }));
await step('text of page 1500', () => doc.page(pages[1499].ref).text.get?.() ?? doc.page(pages[1499].ref).text.snapshot?.());
await step('annotations of page 1500', () => doc.page(pages[1499].ref).annotations.list());
await step('render 50 pages in a row (640 wide, bmp)', async () => {
  for (let i = 200; i < 250; i++) await doc.page(pages[i].ref).render.image({ viewport: { kind: 'width', width: 640 }, format: 'bmp' });
});
await step('render the same 50 again', async () => {
  for (let i = 200; i < 250; i++) await doc.page(pages[i].ref).render.image({ viewport: { kind: 'width', width: 640 }, format: 'bmp' });
});
await step('text of 200 pages', async () => {
  for (let i = 300; i < 500; i++) await (doc.page(pages[i].ref).text.get?.() ?? doc.page(pages[i].ref).text.snapshot?.());
});
await step('download (incremental, nothing changed)', async () => (await doc.download()).byteLength);
await step('doc.close', () => doc.close());
if (global.gc) global.gc();
out.push(`after close: ${mem()}`);
await engine.destroy?.();
console.log(out.join('\n'));
process.exit(0);
