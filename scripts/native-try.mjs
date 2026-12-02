// Tries the large-file core directly (without the app) on a file, and prints what it measures.
// It only reads: it never saves into the file it is given.
//   npm run native && node scripts/native-try.mjs "F:\path\to\big.csv"
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sniffDialect } from '../src/kinds/csv.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = createRequire(import.meta.url)(path.join(root, 'native', 'lampnote-native.node'));
const file = process.argv[2];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (n) => Math.round(n / 1048576);
const rss = () => mb(process.memoryUsage().rss);

console.log('core:', native.largeVersion());
const head = native.largeHead(file, 1024 * 1024);
const ext = path.extname(file).slice(1).toLowerCase();
const table = ['csv', 'tsv', 'tab', 'psv'].includes(ext);
const d = table ? sniffDialect(head, ext) : null;
console.log('dialect:', JSON.stringify(d));
let t0 = performance.now();
const id = native.largeOpen(file, table ? { kind: 'table', delimiter: d.delimiter, escape: d.escape, header: d.header } : { kind: 'lines' });
const firstRows = await (async () => {
  for (;;) {
    const info = native.largeInfo(id);
    if (info.rows > 50 || info.done) return Math.round(performance.now() - t0);
    await wait(5);
  }
})();
const shown = native.largeRows(id, 0, 3, 60, false);
console.log(`first rows readable after ${firstRows} ms:`, JSON.stringify(shown.map((r) => (r.cells ?? [r.text]).slice(0, 6))));
let last = 0;
for (;;) {
  const info = native.largeInfo(id);
  if (info.done) {
    console.log(`indexed ${mb(info.size)} MB: ${info.rows.toLocaleString()} rows in ${Math.round(performance.now() - t0)} ms; memory ${rss()} MB; ${info.error ?? 'no error'}; crlf ${info.crlf}, latin1 ${info.latin1}`);
    break;
  }
  if (performance.now() - last > 3000) {
    last = performance.now();
    console.log(`  … ${Math.round((info.indexed / info.size) * 100)}% (${info.rows.toLocaleString()} rows so far, ${rss()} MB)`);
  }
  await wait(50);
}
const info = native.largeInfo(id);
const header = native.largeRows(id, 0, 1, 40, false)[0];
const width = header.cells?.length ?? 1;
const check = (label, rows) => {
  const bad = rows.filter((r) => r.cells && r.cells.length !== width).length;
  console.log(`${label}: ${rows.length} rows, ${bad} with a different number of cells than the header (${width})`);
};
t0 = performance.now();
check('rows in the middle', native.largeRows(id, Math.floor(info.rows / 2), 60, 80, false));
console.log(`  read in ${Math.round(performance.now() - t0)} ms`);
check('the last rows', native.largeRows(id, info.rows - 60, 60, 80, false));
// A spot check across the whole file: 2,000 rows spread evenly.
let odd = 0;
for (let k = 0; k < 2000; k++) {
  const r = native.largeRows(id, Math.floor((info.rows / 2000) * k), 1, 10, false)[0];
  if (r.cells && r.cells.length !== width) odd++;
}
console.log(`2,000 rows spread over the file: ${odd} with a different number of cells`);

const job = async (label) => {
  const s = performance.now();
  for (;;) {
    const j = native.largeJob(id);
    if (!j.running) {
      console.log(`${label}: ${Math.round(performance.now() - s)} ms; ${j.error ?? ''} view ${j.viewRows ?? '-'}; memory ${rss()} MB`);
      return j;
    }
    await wait(50);
  }
};
const word = process.argv[3] ?? (table ? 'Miller' : 'ERROR');
native.largeFilter(id, word, -1, false);
await job(`filter "${word}" anywhere`);
console.log('  first matches:', JSON.stringify(native.largeRows(id, 0, 2, 40, true).map((r) => [r.row, (r.cells ?? [r.text]).slice(0, 4)])));
if (table) {
  native.largeFilter(id, word, 8, false);
  await job(`filter "${word}" in column 9 only`);
  native.largeSort(id, 4, false, true);
  await job('sort those by column 5, newest first');
  console.log('  first:', JSON.stringify(native.largeRows(id, 0, 3, 40, true).map((r) => [r.row, r.cells?.[4], r.cells?.[8]])));
  native.largeClearView(id);
  native.largeSort(id, 27, true, true);
  await job('sort ALL rows by column 28 as numbers, largest first');
  console.log('  first:', JSON.stringify(native.largeRows(id, 0, 3, 40, true).map((r) => [r.row, r.cells?.[27], r.cells?.[8]])));
  native.largeClearView(id);
  native.largeStats(id, 27);
  const st = await job('statistics of column 28');
  console.log('  ', JSON.stringify(st.stats));
}
native.largeClose(id);
