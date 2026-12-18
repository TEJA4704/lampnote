// Probe: very large files (above 24 MB), read through the Rust core inside the app. Opening,
// the rows at the end, a filter, a pin, editing a cell, removing a row, a new row, saving byte
// for byte (also with a BOM and Windows line ends), JSON lines, a log, and another program
// changing the file. Synthetic files only: nothing of the user's is opened here.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, report, wait } from '../lib/launch.mjs';

const r = report('very large files');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-big-work-'));
const N = 820_000;
const CITIES = ['Pune', 'Leeds', 'Cork', 'Oslo'];
function makeCsv(eol, bom) {
  const parts = [bom ? '﻿' : '', 'id,name,city,score,note', eol];
  for (let i = 1; i <= N; i++) {
    const note = i % 5000 === 0 ? `"two${eol}lines"` : i % 7 === 0 ? '"has, comma"' : 'plain';
    parts.push(`${i},"Name ${i}",${CITIES[i % 4]},${(i * 37) % 100000},${note}${eol}`);
  }
  return parts.join('');
}
const big = makeCsv('\n', false);
const bom = makeCsv('\r\n', true);
const jsonl = Array.from({ length: 520_000 }, (_, i) => JSON.stringify({ ts: 1764670000 + i, user: 'u' + (i % 97), event: ['open', 'save', 'close'][i % 3], ms: (i * 17) % 3000 })).join('\n') + '\n';
const log = Array.from({ length: 560_000 }, (_, i) => `2026-12-02T${String(9 + Math.floor(i / 60000)).padStart(2, '0')}:${String(Math.floor(i / 1000) % 60).padStart(2, '0')}:00.000Z ${i % 1000 === 0 ? 'ERROR' : 'INFO'} [w${i % 4}] request ${i} handled`).join('\n') + '\n';
const files = { 'big.csv': big, 'bom.csv': bom, 'events.jsonl': jsonl, 'server.log': log };
for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(work, n), t);
console.log(`files: ${Object.entries(files).map(([n, t]) => `${n} ${Math.round(Buffer.byteLength(t) / 1048576)} MB`).join(', ')}`);

const h = await launch({ files: {}, work, scale: 1.25, settings: { autosave: false }, keep: true });
const L = (fn, arg) => h.page.evaluate(fn, arg);
const info = () => L(() => window.__lampnote.places.largeInfo(window.__lampnote.active()));
const until = async (fn, ms = 60000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v || Date.now() - t0 > ms) return v;
    await wait(150);
  }
};
const shownRows = () => L(() => [...document.querySelectorAll('.editor-host.active .tv-row:not([hidden])')].map((x) => x.textContent));
const toTop = async () => {
  await L(() => document.querySelector('.editor-host.active .tv-scroller')?.focus());
  await h.page.keyboard.press('Control+Home');
  await wait(400);
};
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' / '));
const cellBox = (text) =>
  L((text) => {
    const c = [...document.querySelectorAll('.editor-host.active .tv-c')].find((x) => x.textContent === text);
    if (!c) return null;
    const rr = c.getBoundingClientRect();
    return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
  }, text);

try {
  // ---- opening
  let t0 = Date.now();
  await L((f) => window.__lampnote.openFile(f), h.file('big.csv'));
  const first = await until(async () => (await shownRows()).some((t) => t.includes('Name 1')), 15000);
  const firstMs = Date.now() - t0;
  r.note('a 30 MB table opens through the large-file core, first rows at once', first && firstMs < 5000, `${firstMs} ms`);
  const done = await until(async () => (await info())?.done, 60000);
  const inf = await info();
  r.note('every row is counted, rows with a line break inside a quote counted once', done && inf.rows === N + 1, { rows: inf?.rows, want: N + 1, ms: Date.now() - t0 });
  const status = await L(() => document.querySelector('.status-kind')?.parentElement?.textContent ?? '');
  r.note('the status bar says it is shown in parts', /Table/.test(status) && /MB · shown in parts/.test(status), status.slice(0, 60));

  // ---- the end of the file
  await h.page.keyboard.press('Control+End');
  await wait(800);
  const end = await shownRows();
  r.note('Ctrl+End shows the last row', end.some((t) => t.includes(`Name ${N}`)), end.slice(-2));
  // The row numbers were cut short at the end of a very large file (9 Dec 2026: "0,145,023" for
  // 10,145,023): the column was sized when the file opened, while it was still being counted.
  const cut = await L(() =>
    [...document.querySelectorAll('.editor-host.active .tv-row:not([hidden]) .tv-num')]
      .filter((n) => n.textContent && n.scrollWidth > n.clientWidth)
      .map((n) => `${n.textContent} (${n.scrollWidth} > ${n.clientWidth})`),
  );
  const lastNum = await L(() => [...document.querySelectorAll('.editor-host.active .tv-row:not([hidden]) .tv-num')].map((n) => n.textContent).filter(Boolean).pop());
  r.note('the row numbers at the end are whole, not cut short', cut.length === 0 && String(lastNum).replace(/\D/g, '') === String(N), { cut: cut.slice(0, 3), lastNum });
  await h.page.keyboard.press('Control+Home');
  await wait(500);

  // ---- a pin on a row of a very large table
  await h.page.keyboard.press('PageDown');
  await h.page.keyboard.press('PageDown');
  await wait(300);
  await h.page.keyboard.press('Control+F2');
  await wait(300);
  const pins = await L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.map((p) => p.label));
  r.note('a row of a very large table can be pinned, named by its row number', pins.length === 1 && /^Row \d/.test(pins[0]), pins);

  // ---- a filter, through the core
  await L(() => document.querySelector('.editor-host.active .tv-filter').focus());
  await h.page.keyboard.type('Name 77777');
  await h.page.keyboard.press('Enter');
  await until(async () => (await info())?.viewRows != null, 20000);
  await wait(400);
  const filtered = await info();
  // "Name 77777" and "Name 777770" to "Name 777779".
  r.note('a filter runs over all rows in the core', filtered.viewRows === 11, filtered.viewRows);
  await L(() => document.querySelector('.editor-host.active .tv-clear').click());
  await until(async () => (await info())?.viewRows == null, 10000);
  await wait(400);

  // ---- edits: a cell, a removed row, a new row
  await h.page.keyboard.press('Control+Home');
  await wait(400);
  let box = await cellBox('Name 5');
  await h.page.mouse.click(box.x, box.y);
  await h.page.keyboard.press('Enter');
  await h.page.keyboard.press('Control+a');
  await h.page.keyboard.type('Edited');
  await h.page.keyboard.press('Enter');
  await wait(300);
  box = await L(() => {
    const row = [...document.querySelectorAll('.editor-host.active .tv-row')].find((x) => x.textContent.includes('Name 10'));
    const n = row.querySelector('.tv-num').getBoundingClientRect();
    return { x: n.left + n.width / 2, y: n.top + n.height / 2 };
  });
  await h.page.mouse.click(box.x, box.y, { button: 'right' });
  await wait(300);
  const remove = await L(() => {
    const it = [...document.querySelectorAll('.menu *')].find((x) => x.children.length === 0 && x.textContent === 'Remove this row');
    const rr = (it.closest('button, [role=menuitem], .menu-item') ?? it).getBoundingClientRect();
    return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
  });
  await h.page.mouse.click(remove.x, remove.y);
  await wait(300);
  await L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
  await wait(400);
  const edits = await L(() => window.__lampnote.places.largeEdits(window.__lampnote.active()));
  r.note('three edits are waiting: a cell, a removed row, a new row', edits === 3, edits);
  r.note('nothing is written before saving', fs.readFileSync(path.join(work, 'big.csv'), 'utf8') === big);
  // The safety copy of these edits is kept apart from the text one: Lampnote 0.1 reads "recovery"
  // after a downgrade and would offer to restore an empty text over the file.
  await wait(3000);
  const kept = await L(async () => {
    const b = window.__lampnote.backend;
    const plain = (await b.storeGet('recovery')) ?? [];
    const large = (await b.storeGet('recovery-large')) ?? [];
    return { plainLarge: plain.filter((x) => x.large).length, large: large.filter((x) => x.large && /big\.csv$/.test(x.path)).length };
  });
  r.note("the safety copy of a very large file's edits is kept where Lampnote 0.1 does not look", kept.plainLarge === 0 && kept.large === 1, kept);

  t0 = Date.now();
  await h.page.keyboard.press('Control+s');
  await until(async () => (await L(() => window.__lampnote.places.largeEdits(window.__lampnote.active()))) === 0, 60000);
  await wait(500);
  let want = big.replace('\n5,"Name 5",', '\n5,"Edited",').replace(/\n10,"Name 10",[^\n]*\n/, '\n') + ',,,,\n';
  let got = fs.readFileSync(path.join(work, 'big.csv'), 'utf8');
  r.note('saved byte for byte: only the edited row, the removed row and the new row differ', got === want, got === want ? `${Date.now() - t0} ms` : { len: got.length, want: want.length, at: [...got].findIndex((c, i) => c !== want[i]) });
  const after = await info();
  r.note('after saving, the core reads the saved file', after.rows === N + 1, after.rows);
  const noTmp = fs.readdirSync(work).filter((f) => f.includes('lampnote-tmp'));
  r.note('no temporary file is left beside it', noTmp.length === 0, noTmp);

  // ---- another program rewrites the file while an edit waits
  await toTop();
  box = await cellBox('Name 3');
  await h.page.mouse.click(box.x, box.y);
  await h.page.keyboard.press('Enter');
  await h.page.keyboard.press('Control+a');
  await h.page.keyboard.type('Mine');
  await h.page.keyboard.press('Enter');
  await wait(300);
  const outside = got.replace('"Name 30"', '"Name XX"');
  fs.writeFileSync(path.join(work, 'big.csv'), outside);
  const reread = await until(async () => /changed by another program/.test(await toasts()), 15000);
  r.note('another program rewrote it: Lampnote reads it again and says the edit was dropped', reread, (await toasts()).slice(0, 160));
  await until(async () => (await info())?.done, 30000);
  r.note('the other program\'s file is left as it wrote it', fs.readFileSync(path.join(work, 'big.csv'), 'utf8') === outside);

  // ---- a file that grows (rows added at the end)
  const before = (await info()).rows;
  fs.appendFileSync(path.join(work, 'big.csv'), `${N + 1},"Name new",Pune,1,plain\n${N + 2},"Name new2",Pune,2,plain\n`);
  const grown = await until(async () => (await info())?.rows === before + 2, 15000);
  r.note('rows added at the end by another program appear', grown, { before, now: (await info()).rows });

  // ---- a BOM and Windows line ends
  await L((f) => window.__lampnote.openFile(f), h.file('bom.csv'));
  await until(async () => (await info())?.done, 60000);
  const bi = await info();
  r.note('a file with a BOM and CRLF opens with the same count', bi.rows === N + 1 && bi.bom && bi.crlf, { rows: bi.rows, bom: bi.bom, crlf: bi.crlf });
  await until(async () => !!(await cellBox('Name 3')), 5000);
  await toTop();
  box = await cellBox('Name 3');
  await h.page.mouse.click(box.x, box.y);
  await h.page.keyboard.press('Enter');
  await h.page.keyboard.press('Control+a');
  await h.page.keyboard.type('Bom edit');
  await h.page.keyboard.press('Enter');
  await wait(200);
  await L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
  await wait(300);
  await h.page.keyboard.press('Control+s');
  await until(async () => (await L(() => window.__lampnote.places.largeEdits(window.__lampnote.active()))) === 0, 60000);
  await wait(500);
  want = bom.replace('\r\n3,"Name 3",', '\r\n3,"Bom edit",') + ',,,,\r\n';
  got = fs.readFileSync(path.join(work, 'bom.csv'), 'utf8');
  r.note('saved with its BOM and its CRLF line ends kept, the new row too', got === want, got === want ? 'same' : { len: got.length, want: want.length });

  // ---- JSON lines
  await L((f) => window.__lampnote.openFile(f), h.file('events.jsonl'));
  await until(async () => (await info())?.done, 60000);
  const head = await L(() => [...document.querySelectorAll('.editor-host.active .tv-h')].map((x) => x.textContent.trim()));
  r.note('JSON lines: one row per line, the keys as columns', ['ts', 'user', 'event', 'ms'].every((k) => head.some((x) => x.endsWith(k))) && (await info()).rows === 520_000, { head, rows: (await info()).rows });
  await L(() => document.querySelector('.editor-host.active .tv-filter').focus());
  await h.page.keyboard.type('"close"');
  await h.page.keyboard.press('Enter');
  await until(async () => (await info())?.viewRows != null, 20000);
  r.note('…and a filter over them', (await info()).viewRows === Math.floor(520_000 / 3), (await info()).viewRows);

  // ---- a log
  await L((f) => window.__lampnote.openFile(f), h.file('server.log'));
  await until(async () => (await info())?.done, 60000);
  const lv = await L(() => ({ kind: window.__lampnote.active().kind.id, rows: [...document.querySelectorAll('.editor-host.active .lv-row:not([hidden])')].length }));
  r.note('a large log opens as a log, line by line', lv.kind === 'log' && lv.rows > 10 && (await info()).rows === 560_000, { ...lv, total: (await info()).rows });
  await L(() => document.querySelector('.editor-host.active .tv-filter').focus());
  await h.page.keyboard.type('ERROR');
  await h.page.keyboard.press('Enter');
  await until(async () => (await info())?.viewRows != null, 20000);
  r.note('…and its errors can be picked out', (await info()).viewRows === 560, (await info()).viewRows);

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
}
// A failed check fails the run (CI runs this probe on its own).
process.exit(r.done() ? 1 : 0);
