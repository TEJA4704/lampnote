// Probe: another program changes a file while its table, tree, sheet or log is on screen. The
// view must show the change, stay where the reader was, and never put what is being typed into
// the wrong row. A log that keeps growing must not stop the window.
import fs from 'node:fs';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('files changed by another program, in the other views');
const csv = (n, edit = {}) => 'id,name,city\n' + Array.from({ length: n }, (_, i) => `${i},${edit[i] ?? 'Name ' + i},${['Pune', 'Leeds', 'Cork'][i % 3]}`).join('\n') + '\n';
const json = (v) => JSON.stringify({ top: { a: 1, b: 2 }, list: Array.from({ length: 300 }, (_, i) => ({ id: i, deep: { value: i === 250 ? v : 'v' + i } })) }, null, 2) + '\n';
const yaml = (v) => Array.from({ length: 40 }, (_, s) => `section${s}:\n` + Array.from({ length: 12 }, (_, k) => `  key_${k}: ${s === 2 && k === 3 ? v : `value ${s}-${k}`}\n`).join('')).join('');
const logLine = (i) => `2026-12-02T09:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z ${i % 50 ? 'INFO' : 'ERROR'} request ${i} handled`;
const files = {
  't.csv': csv(300),
  'type.csv': csv(300),
  'd.json': json('before'),
  's.yaml': yaml('before'),
  'live.log': Array.from({ length: 2000 }, (_, i) => logLine(i)).join('\n') + '\n',
  'big-live.log': Array.from({ length: 200000 }, (_, i) => logLine(i) + ' with some more words to make the line longer').join('\n') + '\n',
  'gone.csv': csv(20),
  'auto.csv': csv(300),
};
const h = await launch({ files, open: 't.csv', scale: 1.25, settings: { autosave: true } });
const t = rich(h);
const F = (name) => path.join(h.work, name);
const firstAt = (sel) => t.L((sel) => Number([...document.querySelectorAll('.editor-host.active ' + sel)].filter((x) => !x.hidden).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[1]?.dataset.at ?? -1), sel);
const stallWhile = async (act, watch) => {
  await h.page.evaluate((watch) => {
    window.__stall = { worst: 0, done: false };
    let last = performance.now();
    const end = last + watch;
    const tick = () => { const now = performance.now(); window.__stall.worst = Math.max(window.__stall.worst, now - last); last = now; if (now < end) setTimeout(tick, 8); else window.__stall.done = true; };
    setTimeout(tick, 8);
  }, watch);
  await act();
  for (let i = 0; i < 300; i++) {
    const s = await Promise.race([h.page.evaluate(() => window.__stall), wait(20000).then(() => null)]);
    if (!s) return 20000;
    if (s.done) return Math.round(s.worst);
    await wait(100);
  }
  return -1;
};
try {
  // ---------------- a table: a change far from where the reader is
  await t.open('t.csv', '.tv');
  await t.click(await t.cell('Name 3'));
  await t.key('PageDown', 8);
  const at0 = await firstAt('.tv-row');
  const active0 = await t.L(() => document.querySelector('.editor-host.active .tv-c.active')?.textContent);
  fs.writeFileSync(F('t.csv'), csv(300, { 10: 'Changed outside' }));
  await wait(1800);
  r.note('table: a change made by another program arrives', (await t.text()).includes('10,Changed outside,'), '');
  r.note('…the table stays where it was scrolled to', (await firstAt('.tv-row')) === at0 && at0 > 50, { before: at0, after: await firstAt('.tv-row') });
  r.note('…and the cell in hand stays in hand', (await t.L(() => document.querySelector('.editor-host.active .tv-c.active')?.textContent)) === active0, active0);
  const banner = await t.L(() => document.querySelector('.banner')?.textContent ?? '');
  r.note('…with a notice that says where to see what changed (a table has no bars beside lines)', /Review changes/.test(banner) && !/bar beside/.test(banner), banner);
  await t.L(() => [...document.querySelectorAll('.banner button')].find((b) => b.textContent === 'Review changes')?.click());
  await wait(600);
  const seen = await t.L(() => ({ text: getComputedStyle(document.querySelector('.editor-host.active > .cm-editor')).visibility !== 'hidden', table: document.querySelector('.editor-host.active').classList.contains('show-rich'), marked: document.querySelectorAll('.editor-host.active .cm-editor .cm-changedLine, .editor-host.active .cm-editor .cm-deletedChunk, .editor-host.active .cm-editor .cm-insertedLine, .editor-host.active .cm-editor [class*="cm-change"]').length }));
  r.note('…"Review changes" brings the text forward, with the change marked in it', seen.text && !seen.table && seen.marked > 0, seen);
  await t.L(() => [...document.querySelectorAll('.banner button')].find((b) => b.textContent === 'Done')?.click());
  await wait(600);
  r.note('…and "Done" brings the table back, still where it was', (await t.L(() => document.querySelector('.editor-host.active').classList.contains('show-rich'))) && (await firstAt('.tv-row')) === at0, { at: await firstAt('.tv-row') });

  // ---------------- a table: rows arrive above the cell that is being typed in
  await t.open('type.csv', '.tv');
  await t.dbl(await t.cell('Name 5'));
  await t.type('Typed here');
  fs.writeFileSync(F('type.csv'), 'id,name,city\n' + Array.from({ length: 4 }, (_, i) => `new${i},Fresh ${i},Oslo`).join('\n') + '\n' + csv(300).split('\n').slice(1).join('\n'));
  await wait(1800);
  await t.key('Enter');
  await wait(500);
  const typed = await t.text();
  const where = typed.split('\n').filter((l) => l.includes('Typed here'));
  r.note('table: rows arrive above while a cell is being typed in: the typing lands in its own row, or nowhere (never in another row)', where.length === 0 || (where.length === 1 && where[0].startsWith('5,')), { where, toasts: await t.toasts() });
  r.note('…and the rows that arrived are there', typed.includes('new0,Fresh 0,Oslo') && typed.includes('new3,Fresh 3,Oslo'));
  await t.clearToasts();

  // ---------------- a tree: unfolded parts and the place stay
  await t.open('d.json', '.tree');
  await t.click(await t.center('.tree-row', 'list', false));
  await t.key('End');
  await wait(300);
  const rowsBefore = await t.L(() => [...document.querySelectorAll('.editor-host.active .tree-row')].filter((x) => !x.hidden).length);
  const at1 = await firstAt('.tree-row');
  fs.writeFileSync(F('d.json'), json('after'));
  await wait(1800);
  r.note('tree: a change made by another program arrives', (await t.text()).includes('"value": "after"'), '');
  r.note('…the tree stays where it was scrolled to, with the same parts unfolded', (await firstAt('.tree-row')) === at1 && at1 > 100, { before: at1, after: await firstAt('.tree-row'), rowsBefore });

  // ---------------- a settings sheet
  await t.open('s.yaml', '.sheet');
  await t.L(() => (document.querySelector('.editor-host.active .sheet-scroller').scrollTop = 6000));
  await wait(400);
  const top0 = await t.L(() => document.querySelector('.editor-host.active .sheet-scroller').scrollTop);
  fs.writeFileSync(F('s.yaml'), yaml('after'));
  await wait(1800);
  r.note('sheet: a change made by another program arrives', (await t.text()).includes('key_3: after'), '');
  r.note('…the sheet stays where it was scrolled to', Math.abs((await t.L(() => document.querySelector('.editor-host.active .sheet-scroller').scrollTop)) - top0) < 4 && top0 > 3000, { before: top0, after: await t.L(() => document.querySelector('.editor-host.active .sheet-scroller').scrollTop) });

  // ---------------- a log that grows
  for (const [name, lines, limit] of [['live.log', 2000, 250], ['big-live.log', 200000, 400]]) {
    await t.open(name, '.lv');
    await t.L(() => document.querySelector('.editor-host.active .lv-follow').click());
    await wait(400);
    let n = lines;
    const worst = await stallWhile(async () => {
      for (let k = 0; k < 20; k++) {
        fs.appendFileSync(F(name), Array.from({ length: 10 }, () => logLine(n++) + (name.startsWith('big') ? ' with some more words to make the line longer' : '')).join('\n') + '\n');
        await wait(180);
      }
    }, 6500);
    await wait(1500);
    const last = await t.L(() => [...document.querySelectorAll('.editor-host.active .lv-row')].filter((x) => !x.hidden).map((x) => x.querySelector('.lv-msg')?.textContent ?? '').filter(Boolean).pop());
    r.note(`${name}: with Follow on, the lines another program adds appear and the end stays in view`, new RegExp(`request ${n - 1} handled`).test(last ?? ''), last);
    r.note(`…and while it grows (${(fs.statSync(F(name)).size / 1048576).toFixed(1)} MB, ten lines every fifth of a second) the window never stands still for more than ${limit} ms`, worst >= 0 && worst < limit, `${worst} ms`);
    await t.L(() => document.querySelector('.editor-host.active .lv-follow').click());
  }

  // ---------------- the file is deleted while it is shown
  await t.open('gone.csv', '.tv');
  await t.clearToasts();
  fs.rmSync(F('gone.csv'));
  await wait(1800);
  r.note('table: when the file is deleted it stays open and says so', (await t.toasts()).some((x) => /deleted or moved/.test(x)) && (await t.grid()).length > 5, await t.toasts());

  // ---------------- autosave: a cell changed far down is saved, and the table does not jump
  await t.open('auto.csv', '.tv');
  await t.click(await t.cell('Name 3'));
  await t.key('PageDown', 8);
  const at2 = await firstAt('.tv-row');
  const target = await t.L(() => { const row = [...document.querySelectorAll('.editor-host.active .tv-row')].filter((x) => !x.hidden)[5]; return { at: Number(row.dataset.at), name: row.querySelector('.tv-c[data-col="1"]').textContent }; });
  await t.dbl(await t.cellAt(target.at, 1));
  await t.type('Saved by itself');
  await t.key('Enter');
  let saved = false;
  for (let i = 0; i < 40 && !saved; i++) {
    await wait(250);
    saved = fs.readFileSync(F('auto.csv'), 'utf8').includes('Saved by itself');
  }
  r.note('autosave writes a cell changed in the table', saved);
  await wait(1200);
  r.note('…the table stays where it was, with no warning about another program', (await firstAt('.tv-row')) === at2 && (await t.L(() => document.querySelectorAll('.banner').length)) === 0, { before: at2, after: await firstAt('.tv-row') });
  r.note('…and only that cell changed in the file', fs.readFileSync(F('auto.csv'), 'utf8') === csv(300).replace(`,${target.name},`, ',Saved by itself,'));

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await Promise.race([h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {}), wait(3000)]);
  const kill = setTimeout(() => process.exit(r.done() ? 1 : 0), 15000);
  await h.close();
  clearTimeout(kill);
}
process.exit(r.done() ? 1 : 0);
