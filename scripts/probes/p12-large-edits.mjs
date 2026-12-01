// Large documents: typing speed, and whether the pieces the editor remembers between keystrokes
// (tables, formulas, diagrams, pictures) stay right through hundreds of random edits.
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('large documents and remembered pieces');
const para = 'Lorem ipsum dolor sit amet, **consectetur** adipiscing elit, sed do [eiusmod](https://example.com) tempor incididunt ut labore et dolore magna aliqua. ';
const section = (i) =>
  [
    `## Section ${i}`, '', para + `(${i})`, '',
    `| Name ${i} | Value |`, '| --- | --- |', `| a${i} | ${i} |`, '',
    i % 3 === 0 ? '```mermaid\ngraph LR\nA' + i + '-->B' + i + '\n```\n' : '```js\nconst n = ' + i + ';\n```\n',
    i % 4 === 0 ? `$$\nx_{${i}} = ${i}\n$$\n` : `Inline maths $y_${i}$ and a picture ![p${i}](pic${i}.png) here.\n`,
    i % 5 === 0 ? `<div class="box">html block ${i}</div>\n` : `- item one ${i}\n  - nested ![n${i}](n${i}.png)\n- item two\n`,
    i % 7 === 0 ? `> quoted ${i}\n>\n> | q | r |\n> | - | - |\n> | 1 | 2 |\n` : `> [!NOTE]\n> note ${i}\n`,
    i % 11 === 0 ? '[toc]\n' : '',
  ].join('\n');
const mixed = '---\ntitle: Mixed\n---\n\n# Mixed\n\n' + Array.from({ length: 220 }, (_, i) => section(i + 1)).join('\n');
const book = '# Book\n\n' + Array.from({ length: 900 }, (_, s) => `## Section ${s + 1}\n\n` + Array.from({ length: 12 }, (_, p) => para.repeat(3) + `(${s + 1}.${p + 1})`).join('\n\n')).join('\n\n') + '\n';
const table = '# Table\n\n| # | Name | Value | Note |\n| --- | --- | --- | --- |\n' + Array.from({ length: 3000 }, (_, i) => `| ${i + 1} | name ${i + 1} | ${(i * 37) % 1000} | note for row ${i + 1} |`).join('\n') + '\n\nAfter the table.\n';
const h = await launch({ files: { 'mixed.md': mixed, 'book.md': book, 'table.md': table }, open: 'mixed.md', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
const frame = () => h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
const parsed = () => h.page.evaluate(() => new Promise((res) => { const t0 = performance.now(); const tick = () => { const v = window.__lampnote.active().view; const done = window.__lampnote.treeDone(v.state); if (done || performance.now() - t0 > 30000) res({ done, ms: Math.round(performance.now() - t0) }); else setTimeout(tick, 100); }; tick(); }));
const typeLag = async (n = 14) => {
  const times = [];
  for (let i = 0; i < n; i++) { const t0 = Date.now(); await h.page.keyboard.type('x'); await frame(); times.push(Date.now() - t0); }
  for (let i = 0; i < n; i++) await h.page.keyboard.press('Backspace');
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(n / 2)], worst: times[n - 1] };
};
try {
  // ---------- remembered pieces against a fresh look, through random edits ----------
  let p = await parsed();
  r.note(`a ${Math.round(mixed.length / 1024)} KB document with 220 tables, diagrams, formulas and pictures is read to its end in the background`, p.done, p);
  const first = await h.page.evaluate(() => window.__lampnote.verifyBlocks(window.__lampnote.active().view.state));
  r.note('what the editor remembers matches a fresh look through the whole document', first === null, first);
  const result = await h.page.evaluate(async () => {
    const L = window.__lampnote;
    const v = L.active().view;
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const bits = ['x', ' ', '\n', '\n\n', '| a | b |\n| - | - |\n| 1 | 2 |\n', '```mermaid\ngraph LR\nX-->Y\n```\n', '$$\nz\n$$\n', '![new](new.png)', '> ', '- ', '<div>h</div>\n', '[toc]\n', '`', '*', '|', '$', '<', '#', '```\n'];
    let bad = null;
    let edits = 0;
    for (let i = 0; i < 400 && !bad; i++) {
      const len = v.state.doc.length;
      const pos = rnd(len + 1);
      const kind = rnd(10);
      let spec;
      if (kind < 5) spec = { changes: { from: pos, insert: bits[rnd(bits.length)] } };
      else if (kind < 8) spec = { changes: { from: pos, to: Math.min(len, pos + 1 + rnd(kind === 7 ? 400 : 6)) } };
      else spec = { changes: { from: pos, to: Math.min(len, pos + rnd(30)), insert: bits[rnd(bits.length)] } };
      v.dispatch(spec);
      edits++;
      bad = L.verifyBlocks(v.state);
      if (bad) bad = `after edit ${edits} at ${pos}: ${bad}`;
      if (i % 40 === 39) await new Promise((res) => setTimeout(res, 30)); // let the background reading run in between
    }
    // undo everything in a few steps, checking on the way
    for (let i = 0; i < 12 && !bad; i++) { L.run('edit.undo'); bad = L.verifyBlocks(v.state); if (bad) bad = `after undo ${i}: ${bad}`; }
    return { edits, bad, errors: 0 };
  });
  r.note(`through ${result.edits} random edits (typing, deleting, new tables, fences, formulas, half-finished marks) and undo, it stays equal to a fresh look`, result.bad === null, result.bad);
  await wait(1500);
  const drawn = await h.page.evaluate(() => { const v = window.__lampnote.active().view; v.dispatch({ selection: { anchor: 0 } }); return { tables: v.contentDOM.querySelectorAll('.cm-table-wrap').length, ok: window.__lampnote.verifyBlocks(v.state) }; });
  r.note('the document is still drawn (tables on screen) and consistent afterwards', drawn.tables > 0 && drawn.ok === null, drawn);

  // ---------- speed ----------
  await h.open('book.md');
  p = await parsed();
  r.note(`a ${(book.length / 1048576).toFixed(1)} MB document is read to its end in the background`, p.done && p.ms < 20000, `${p.ms} ms`);
  await h.caret(Math.floor(book.length / 2));
  await frame();
  let lag = await typeLag();
  r.note('typing in the middle of it', lag.median < 70, `${lag.median} ms per letter (worst ${lag.worst} ms); it was about 120 ms before`);
  // typing straight after opening, before the background reading is done, must not be slower than that
  await h.run('file.close');
  await h.open('book.md');
  await h.caret(Math.floor(book.length / 2));
  await frame();
  lag = await typeLag(10);
  r.note('typing in it straight after opening, while it is still being read', lag.median < 110, `${lag.median} ms per letter (worst ${lag.worst} ms)`);
  r.note('nothing changed in it', (await h.text()) === book);

  await h.open('table.md');
  p = await parsed();
  await wait(800);
  const at = await h.page.evaluate(() => { const cells = document.querySelectorAll('.cm-table-wrap td'); const td = cells[cells.length - 6]; td?.scrollIntoView({ block: 'center' }); const b = td?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; });
  await wait(400);
  let t0 = Date.now();
  await h.page.mouse.click(at.x, at.y);
  await frame();
  const clickMs = Date.now() - t0;
  await wait(300);
  await h.page.keyboard.press('End');
  t0 = Date.now();
  await h.page.keyboard.type('!');
  await frame();
  const keyMs = Date.now() - t0;
  t0 = Date.now();
  await h.page.keyboard.press('Tab');
  await frame();
  const commitMs = Date.now() - t0;
  const now = await h.text();
  const changed = now.split('\n').filter((l, i) => l !== table.split('\n')[i]).length;
  r.note('a 3,000-row table: clicking into a cell, typing a letter, and moving on with Tab', changed === 1 && clickMs < 1500 && keyMs < 300 && commitMs < 1500, `click ${clickMs} ms, letter ${keyMs} ms, Tab ${commitMs} ms; ${changed} line changed (the whole edit took about 4.6 s before)`);
  await h.page.keyboard.press('Escape');
  await h.page.evaluate(() => window.__lampnote.active().view.focus());
  await h.page.keyboard.press('Control+End');
  await frame();
  lag = await typeLag(10);
  // The paragraph right under a table is the one place where the parser reads the table again on every letter (about 80 ms for 3,000 rows, measured in scripts/perf-parse-table.mjs). Anywhere else it costs nothing.
  r.note('typing in the paragraph right under that table', lag.median < 150, `${lag.median} ms per letter (worst ${lag.worst} ms); it was about 150 ms before, 80 ms of it is the parser reading the table again`);
  const errors = h.errors.filter((e) => !/Failed to load resource/.test(e)); // the test document names pictures that do not exist
  r.note('no errors in the console', errors.length === 0, errors.slice(0, 3).map((e) => e.slice(0, 200)));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(10000)]);
}
r.done();
process.exit(0);
