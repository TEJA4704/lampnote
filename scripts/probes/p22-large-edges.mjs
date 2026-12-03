// Probe: the edges of very large files (read through the Rust core): the last row, a file that
// ends without a line break, Windows line ends, a line break inside a quoted cell, undoing
// everything. After each save the file is compared byte for byte with what it should be.
// Synthetic files only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('the edges of very large files');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-edges-'));
const N = 400_000;
function make(eol, finalBreak) {
  const parts = ['id,name,note'];
  for (let i = 0; i < N; i++) parts.push(`${i},Name ${i},"a note long enough to pass the line, row ${i}"`);
  // One cell with a line break inside its quotes, near the end.
  parts[N - 2] = `${N - 3},Name ${N - 3},"two${eol}lines"`;
  return parts.join(eol) + (finalBreak ? eol : '');
}
const texts = { 'lf.csv': make('\n', true), 'nobreak.csv': make('\n', false), 'crlf.csv': make('\r\n', true), 'crlf-nobreak.csv': make('\r\n', false) };
for (const [n, t] of Object.entries(texts)) fs.writeFileSync(path.join(work, n), t);
console.log('each file about', Math.round(texts['lf.csv'].length / 1048576), 'MB');

const h = await launch({ work, files: { 'small.md': '# Small\n' }, open: 'small.md', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const edits = () => h.page.evaluate(() => window.__lampnote.places.largeEdits(window.__lampnote.active()));
const ready = async () => { for (let i = 0; i < 300; i++) { if (await h.page.evaluate(() => window.__lampnote.places.largeInfo(window.__lampnote.active())?.done)) return true; await wait(100); } return false; };
const save = async (name) => {
  await h.page.keyboard.press('Control+s');
  for (let i = 0; i < 240; i++) { await wait(250); if ((await edits()) === 0) break; }
  await wait(500);
  return fs.readFileSync(path.join(work, name), 'latin1');
};
const toEnd = async () => { await t.L(() => document.querySelector('.editor-host.active .tv-scroller').focus()); await t.key('Control+End'); await wait(900); };
const eq = (name, got, want) => {
  const ok = got === want;
  let at = -1;
  if (!ok) for (let i = 0; i < Math.max(got.length, want.length); i++) if (got[i] !== want[i]) { at = i; break; }
  r.note(name, ok, ok ? '' : { lengths: [got.length, want.length], firstDifferenceAt: at, got: JSON.stringify(got.slice(Math.max(0, at - 30), at + 50)), want: JSON.stringify(want.slice(Math.max(0, at - 30), at + 50)) });
};
const lastRowText = (eol) => `${N - 1},Name ${N - 1},"a note long enough to pass the line, row ${N - 1}"`;
try {
  for (const [name, eol, finalBreak] of [['lf.csv', '\n', true], ['nobreak.csv', '\n', false], ['crlf.csv', '\r\n', true], ['crlf-nobreak.csv', '\r\n', false]]) {
    let want = texts[name];
    await t.open(name, '.tv');
    const isReady = await ready();
    await wait(500);
    r.note(`${name}: opens as a very large file with all its rows`, isReady && (await t.status()).startsWith('400,000 rows'), await t.status());

    // The last row: one cell changed.
    await toEnd();
    await t.dbl(await t.cell(`Name ${N - 1}`));
    await t.type('Last');
    await t.key('Enter');
    want = want.replace(`${N - 1},Name ${N - 1},`, `${N - 1},Last,`);
    eq(`${name}: a cell of the last row changed, nothing else (the end of the file as it was)`, await save(name), want);

    // The cell with a line break inside: opened in the large box, changed there.
    await toEnd();
    await t.click(await t.cell('two ⏎ lines'));
    await t.key('Enter');
    await wait(400);
    const boxed = await t.L(() => document.activeElement?.tagName === 'TEXTAREA' ? document.activeElement.value : null);
    r.note(`${name}: a cell with a line break opens in the large box`, boxed !== null && /two\r?\nlines/.test(boxed), boxed);
    await t.key('Control+End');
    await t.type('!');
    await t.key('Control+Enter');
    await wait(300);
    want = want.replace(`"two${eol}lines"`, `"two${eol}lines!"`);
    eq(`${name}: typing at its end keeps the line break inside it as the file has it`, await save(name), want);

    // A new row at the end.
    await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
    await wait(500);
    // From here the core answers for rows slowly (eight seconds), as a slow machine does just
    // after a save: the new row is shown before its text has arrived. (On GitHub's machine
    // "Remove this row" on such a row once did nothing at all.)
    await h.page.evaluate(() => {
      const api = window.__lampnote.backend;
      window.__fastRows = api.largeRows;
      api.largeRows = (...a) => new Promise((ok) => setTimeout(ok, 8000)).then(() => window.__fastRows.apply(api, a));
    });
    const withRow = await save(name);
    const wantRow = finalBreak ? want + ',,' + eol : want + eol + ',,';
    eq(`${name}: a new row at the end is one more line, with the file's own line ends`, withRow, wantRow);
    want = wantRow;

    // Remove that new row again (it is the last row of the file now).
    await toEnd();
    // (As a person does: the new, empty row is waited for on screen before it is clicked. A slow
    // machine, as GitHub's, draws it a moment after the jump to the end.)
    const emptyLast = () =>
      t.L(() => {
        const rows = [...document.querySelectorAll('.editor-host.active .tv-row')].filter((x) => !x.hidden);
        const last = rows.sort((a, b) => Number(b.dataset.at) - Number(a.dataset.at))[0];
        return last && [...last.querySelectorAll('.tv-cell')].every((c) => c.textContent.trim() === '') ? Number(last.dataset.at) : null;
      });
    // (In a file without a final line break the last row is shown only once the core has read
    // to the end of the file again after the save: on a slow machine, some seconds.)
    for (let i = 0; i < 200 && (await emptyLast()) === null; i++) await wait(150);
    const seenBefore = await t.status();
    const lastAt = await emptyLast();
    let removedIt = false;
    for (let i = 0; i < 3 && !removedIt && lastAt !== null; i++) {
      await t.click(await t.rowNumber(lastAt));
      await wait(250);
      removedIt = await t.menu('Remove this row');
    }
    await h.page.evaluate(() => {
      window.__lampnote.backend.largeRows = window.__fastRows;
    });
    // And the table says it has one row fewer before the file is looked at.
    for (let i = 0; i < 200 && !(await t.status()).startsWith('400,000 rows'); i++) await wait(150);
    const removed = await save(name);
    want = finalBreak ? want.slice(0, -(',,' + eol).length) : want.slice(0, -(eol + ',,').length);
    eq(`${name}: removing the last row leaves the file ending as it did before the row was added`, removed, want);
    if (removed !== want) r.note(`info: ${name}: what the remove step saw`, null, { lastAt, removedIt, before: seenBefore, after: await t.status() });

    // Change, then undo: nothing to save, nothing written.
    const mtime = fs.statSync(path.join(work, name)).mtimeMs;
    await t.L(() => document.querySelector('.editor-host.active .tv-scroller').focus());
    await t.key('Control+Home');
    await wait(600);
    await t.dbl(await t.cell('Name 2'));
    await t.type('Never saved');
    await t.key('Enter');
    await t.key('Control+z');
    await wait(300);
    r.note(`${name}: a change taken back leaves nothing waiting`, (await edits()) === 0 && (await h.page.evaluate(() => window.__lampnote.active().dirty)) === false, await edits());
    await h.page.keyboard.press('Control+s');
    await wait(1200);
    r.note('…and saving then writes nothing', fs.statSync(path.join(work, name)).mtimeMs === mtime && fs.readFileSync(path.join(work, name), 'latin1') === want);
    await h.run('file.close');
    await wait(400);
  }
  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  await Promise.race([h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {}), wait(3000)]);
  const kill = setTimeout(() => process.exit(r.done() ? 1 : 0), 20000);
  await h.close();
  clearTimeout(kill);
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
