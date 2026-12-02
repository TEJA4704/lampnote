// Probe: unsaved edits to a very large file survive a crash. The app is started with the safety
// copy that 1.0 leaves behind; Restore brings the edit back, saving changes only that row, and the
// safety copy is gone afterwards. The copy lives in "recovery-large", never in "recovery": Lampnote
// 0.1 reads "recovery" after a downgrade and would offer to restore an empty text over the file.
// Synthetic files only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';

const r = report('unsaved edits to a very large file after a crash');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-restore-'));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-restore-data-'));
const file = path.join(work, 'big.csv');
const rows = ['id,name,value,note'];
for (let i = 0; i < 400_000; i++) rows.push(`${i},"Name ${i}",${(i * 37) % 100000},"a note long enough to pass the line, row ${i}"`);
const big = rows.join('\n') + '\n';
fs.writeFileSync(file, big);

const ROW = 6;
const AFTER = '5,"Restored",1,"kept through a crash"';
fs.mkdirSync(path.join(userData, 'store'), { recursive: true });
fs.writeFileSync(path.join(userData, 'store', 'recovery-large.json'), JSON.stringify([{ path: file.replace(/\\/g, '/'), title: 'big.csv', text: '', large: { replaced: [[ROW, AFTER]], deleted: [], inserted: [] }, t: Date.now() }]));
// Left by an older 1.0 build: a very large file's entry without its edits. It must never be offered.
fs.writeFileSync(path.join(userData, 'store', 'recovery.json'), JSON.stringify([{ path: file.replace(/\\/g, '/'), title: 'big.csv', text: '', large: null, t: Date.now() }]));

const h = await launch({ work, userData, settings: { autosave: false } });
const L = (fn) => h.page.evaluate(fn);
try {
  await wait(2500);
  const offer = await L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).find((t) => /not saved last time/.test(t)) ?? null);
  r.note('the next start offers the unsaved edits, once', /^1 document was not saved/.test(offer ?? ''), offer);
  await L(() => [...document.querySelectorAll('.toast button')].find((b) => b.textContent.trim() === 'Restore')?.click());
  let edits = -1;
  for (let i = 0; i < 60 && edits < 1; i++) {
    await wait(500);
    edits = await L(() => { const d = window.__lampnote.active(); return d ? window.__lampnote.places.largeEdits(d) : -1; });
  }
  r.note('Restore brings the edit back into the very large file', edits === 1, edits);
  r.note('the file itself is untouched until saving', fs.readFileSync(file, 'utf8') === big);
  for (let i = 0; i < 120; i++) {
    if (await L(() => window.__lampnote.places.largeInfo(window.__lampnote.active())?.done)) break;
    await wait(500);
  }
  await h.page.keyboard.press('Control+s');
  for (let i = 0; i < 120; i++) {
    await wait(500);
    if ((await L(() => window.__lampnote.places.largeEdits(window.__lampnote.active()))) === 0) break;
  }
  await wait(800);
  const got = fs.readFileSync(file, 'utf8').split('\n');
  const want = big.split('\n');
  const diff = got.map((l, i) => (l !== want[i] ? i : -1)).filter((i) => i >= 0);
  r.note('after saving, exactly one row differs and it holds the restored text', got.length === want.length && diff.length === 1 && got[diff[0]] === AFTER, { lines: got.length, diff: diff.slice(0, 3) });
  await wait(3500); // the safety copy is rewritten 2.5 s after the last change
  const left = await L(async () => ({ plain: await window.__lampnote.backend.storeGet('recovery'), large: await window.__lampnote.backend.storeGet('recovery-large') }));
  r.note('after saving, no safety copy is left', (left.plain ?? []).length === 0 && (left.large ?? []).length === 0, left);
  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
