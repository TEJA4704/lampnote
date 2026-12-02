// Opens one very large file in the real app and measures it. It only reads: no cell is edited,
// nothing is saved, and the file's size and time are checked to be the same at the end.
//   npm run build && node scripts/real-bigfile.mjs "F:\path\to\big.csv" [word to filter by]
import fs from 'node:fs';
import { launch, wait } from './lib/launch.mjs';

const file = process.argv[2];
const word = process.argv[3] ?? 'Miller';
if (!file || !fs.existsSync(file)) {
  console.log('Give the path of a file.');
  process.exit(1);
}
const before = fs.statSync(file);
const h = await launch({ files: {}, scale: 1.25, settings: { autosave: false } });
const L = (fn, a) => h.page.evaluate(fn, a);
const info = () => L(() => window.__lampnote.places.largeInfo(window.__lampnote.active()));
const rowsShown = () => L(() => [...document.querySelectorAll('.editor-host.active .tv-row:not([hidden])')].map((x) => x.textContent.slice(0, 90)));
const until = async (fn, ms) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v || Date.now() - t0 > ms) return v;
    await wait(100);
  }
};
const memory = () => h.app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, mb: Math.round(m.memory.workingSetSize / 1024) })));
const gb = (n) => (n / 1073741824).toFixed(2) + ' GB';

try {
  console.log(`file: ${file} (${gb(before.size)})`);
  let t0 = Date.now();
  await L((f) => window.__lampnote.openFile(f), file.replace(/\\/g, '/'));
  await until(async () => (await rowsShown()).length > 3, 20000);
  console.log(`first rows on screen: ${Date.now() - t0} ms`);
  console.log('  ' + (await rowsShown()).slice(0, 3).join('\n  '));
  let last = 0;
  await until(async () => {
    const i = await info();
    if (Date.now() - last > 3000) {
      last = Date.now();
      console.log(`  reading… ${Math.round((i.indexed / i.size) * 100)}%, ${i.rows.toLocaleString()} rows`);
    }
    return i.done;
  }, 300000);
  const i = await info();
  console.log(`every row found: ${i.rows.toLocaleString()} rows in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log('memory now:', JSON.stringify(await memory()));

  // To the end, and to the middle (a click on the map).
  await L(() => document.querySelector('.editor-host.active .tv-scroller').focus());
  t0 = Date.now();
  await h.page.keyboard.press('Control+End');
  await until(async () => (await rowsShown()).some((t) => !t.includes('…')), 10000);
  await wait(200);
  console.log(`Ctrl+End: last rows shown after ${Date.now() - t0} ms`);
  console.log('  ' + (await rowsShown()).slice(-2).join('\n  '));
  const map = await L(() => {
    const m = document.querySelector('.editor-host.active .map-strip').getBoundingClientRect();
    return { x: m.left + m.width / 2, y: m.top + m.height / 2 };
  });
  t0 = Date.now();
  await h.page.mouse.click(map.x, map.y);
  await until(async () => (await rowsShown()).length > 3 && !(await rowsShown()).some((t) => t.includes('…')), 10000);
  console.log(`a click in the middle of the map: rows shown after ${Date.now() - t0} ms`);
  console.log('  ' + (await rowsShown()).slice(0, 2).join('\n  '));

  // Scrolling with the wheel: how long each step takes to draw.
  await h.page.mouse.move(map.x - 400, map.y);
  const steps = [];
  for (let k = 0; k < 20; k++) {
    const s0 = Date.now();
    await h.page.mouse.wheel(0, 600);
    await L(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    steps.push(Date.now() - s0);
  }
  steps.sort((a, b) => a - b);
  console.log(`wheel scrolling: a step draws in ${steps[10]} ms (median), ${steps[19]} ms at worst`);

  // A filter over every row, in the core.
  await L(() => document.querySelector('.editor-host.active .tv-filter').focus());
  await h.page.keyboard.type(word);
  t0 = Date.now();
  await h.page.keyboard.press('Enter');
  await until(async () => (await info())?.viewRows != null && !(await L(() => document.querySelector('.editor-host.active .tv-busy.on'))), 300000);
  console.log(`filter "${word}": ${(await info()).viewRows.toLocaleString()} rows in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log('  ' + (await rowsShown()).slice(0, 2).join('\n  '));
  await L(() => document.querySelector('.editor-host.active .tv-clear').click());
  await until(async () => (await info())?.viewRows == null, 20000);
  console.log('memory at the end:', JSON.stringify(await memory()));
  console.log('page errors:', JSON.stringify(h.errors.slice(0, 3)));
} finally {
  await h.close();
  const after = fs.statSync(file);
  console.log(`file untouched: ${after.size === before.size && after.mtimeMs === before.mtimeMs} (size ${after.size === before.size ? 'same' : 'CHANGED'}, time ${after.mtimeMs === before.mtimeMs ? 'same' : 'CHANGED'})`);
}
process.exit(0);
