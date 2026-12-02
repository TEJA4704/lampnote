// Stage 0 of the reader plan (apps/LAMPNOTE_READER_PLAN.md): one PDF through PDF.js and through
// EmbedPDF, each in a fresh window of the same Electron as Lampnote. Prints the times and the
// window's memory, and saves a picture of the same page from each.
//   node scripts/bench-pdf/run.mjs "C:\path\book.pdf" "binary search" 120
// The PDF is only read.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const out = path.join(root, 'scripts', 'out', 'bench-pdf');
const [pdf, query = 'binary search', showPage = '120'] = process.argv.slice(2);
if (!pdf || !fs.existsSync(pdf)) throw new Error('Give the path of a PDF.');

await build({ root: here, base: './', logLevel: 'warn', build: { outDir: out, emptyOutDir: true, target: 'chrome128' }, worker: { format: 'es' } });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = url === '/book.pdf' ? pdf : path.join(out, url === '/' ? 'index.html' : url);
  if (!file.startsWith(out) && file !== pdf) return res.writeHead(403).end();
  fs.readFile(file, (err, body) => {
    if (err) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/`;
const main = path.join(out, 'main.cjs');
fs.writeFileSync(main, `const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => { const w = new BrowserWindow({ width: 1400, height: 1000, webPreferences: { contextIsolation: true, sandbox: true } }); w.loadURL(${JSON.stringify(url)}); });`);

const results = {};
for (const engine of ['Pdfjs', 'Embed']) {
  const app = await electron.launch({ executablePath: electronPath, args: [main] });
  const page = await app.firstWindow();
  await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });
  const r = await page.evaluate(([fn, q, p]) => window[fn](q, Number(p)), ['bench' + engine, query, showPage]);
  await page.waitForTimeout(800);
  const metrics = await app.evaluate(({ app }) => app.getAppMetrics());
  r.memoryMB = Math.round(metrics.filter((m) => m.type === 'Tab' || m.type === 'Renderer').reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024);
  await page.screenshot({ path: path.join(root, 'scripts', 'out', `bench-${engine.toLowerCase()}.png`) });
  results[engine === 'Pdfjs' ? 'PDF.js' : 'EmbedPDF'] = r;
  await app.close();
}
server.close();
console.log(`${path.basename(pdf)} · ${(fs.statSync(pdf).size / 1048576).toFixed(1)} MB · times in ms`);
console.table(results);
process.exit(0);
