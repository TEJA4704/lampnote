// Throwaway comparison: the same work in JavaScript (Node, the engine Electron runs on).
// usage: node bench.mjs make | node bench.mjs run <csv> <log>
import fs from 'node:fs';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const csvFile = path.join(dir, 'rows-1m.csv');
const logFile = path.join(dir, 'big.log');

if (process.argv[2] === 'make') {
  let out = fs.openSync(csvFile, 'w');
  fs.writeSync(out, 'id,name,value,date,note\n');
  let chunk = '';
  for (let i = 1; i <= 1000000; i++) {
    chunk += `${i},name ${i},${(i * 37) % 100000},2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')},"note for row ${i}, with a comma"\n`;
    if (i % 20000 === 0) { fs.writeSync(out, chunk); chunk = ''; }
  }
  fs.closeSync(out);
  out = fs.openSync(logFile, 'w');
  for (let i = 1; i <= 4000000; i++) {
    chunk += `2026-12-01T10:${String(i % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.${String(i % 1000).padStart(3, '0')}Z ${i % 997 === 0 ? 'ERROR' : i % 50 === 0 ? 'WARN ' : 'INFO '} [worker-${i % 16}] request ${i} handled in ${i % 400} ms path=/api/items/${i % 5000}\n`;
    if (i % 20000 === 0) { fs.writeSync(out, chunk); chunk = ''; }
  }
  fs.closeSync(out);
  console.log('made', (fs.statSync(csvFile).size / 1048576).toFixed(0), 'MB csv and', (fs.statSync(logFile).size / 1048576).toFixed(0), 'MB log');
  process.exit(0);
}

const ms = (t) => Math.round(performance.now() - t);
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
let t = performance.now();
const csv = fs.readFileSync(csvFile);
console.log(`js    read csv (${Math.round(csv.length / 1048576)} MB): ${ms(t)} ms`);

// --- careful JavaScript: bytes and number arrays, nothing turned into strings ---
t = performance.now();
let starts = new Float64Array(1 << 21);
let n = 1;
let quoted = false;
for (let i = 0; i < csv.length; i++) {
  const b = csv[i];
  if (b === 34) quoted = !quoted;
  else if (b === 10 && !quoted && i + 1 < csv.length) starts[n++] = i + 1;
}
console.log(`js    index rows: ${n} rows in ${ms(t)} ms`);

t = performance.now();
const needle = Buffer.from('name 99999');
// walk every place the word occurs, counting each row once
let hits = 0;
for (let at = csv.indexOf(needle); at !== -1; at = csv.indexOf(needle, at + 1)) {
  hits++;
  // jump to the end of this row so a row is counted once
  const nl = csv.indexOf(10, at);
  if (nl === -1) break;
  at = nl;
}
console.log(`js    filter rows by a word: ${hits} hits in ${ms(t)} ms`);

t = performance.now();
let sum = 0;
const keys = new Float64Array(n);
for (let w = 1; w < n; w++) {
  const from = starts[w];
  const to = w + 1 < n ? starts[w + 1] : csv.length;
  let col = 0;
  let v = 0;
  for (let i = from; i < to; i++) {
    const b = csv[i];
    if (b === 44) { if (++col === 3) break; }
    else if (col === 2 && b >= 48 && b <= 57) v = v * 10 + (b - 48);
  }
  keys[w] = v;
  sum += v;
}
console.log(`js    sum of a column: ${sum} in ${ms(t)} ms`);

t = performance.now();
const order = new Uint32Array(n - 1);
for (let i = 0; i < n - 1; i++) order[i] = i + 1;
order.sort((a, b) => keys[a] - keys[b] || a - b);
console.log(`js    sort by a column: ${ms(t)} ms (first row ${order[0]})`);
console.log(`js    memory after the careful way: ${rss()} MB`);

// --- the usual JavaScript way: the whole file as text, a list of rows, each row a list of cells ---
t = performance.now();
let rows;
try {
  const text = csv.toString('utf8');
  rows = text.split('\n').map((line) => line.split(','));
  console.log(`js    the usual way (text, split into rows and cells): ${rows.length} rows in ${ms(t)} ms, memory ${rss()} MB`);
} catch (e) {
  console.log('js    the usual way failed: ' + e.message);
}
rows = null;

t = performance.now();
const log = fs.readFileSync(logFile);
const readMs = ms(t);
t = performance.now();
let lines = new Float64Array(1 << 23);
let ln = 1;
for (let at = log.indexOf(10); at !== -1; at = log.indexOf(10, at + 1)) lines[ln++] = at + 1;
const indexMs = ms(t);
t = performance.now();
let errors = 0;
const err = Buffer.from('ERROR');
for (let at = log.indexOf(err); at !== -1; at = log.indexOf(err, at + 1)) {
  errors++;
  const nl = log.indexOf(10, at);
  if (nl === -1) break;
  at = nl;
}
console.log(`js    log (${Math.round(log.length / 1048576)} MB): read ${readMs} ms, index ${ln - 1} lines in ${indexMs} ms, find ${errors} error lines in ${ms(t)} ms`);
try {
  t = performance.now();
  const text = log.toString('utf8');
  console.log(`js    the log as one piece of text: ${text.length} letters in ${ms(t)} ms, memory ${rss()} MB`);
} catch (e) {
  console.log('js    the log as one piece of text FAILED: ' + e.message);
}
