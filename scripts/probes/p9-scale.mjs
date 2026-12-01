// Family 9 (rare): very large things. A long book in one file, a table with thousands of rows, hundreds of
// diagrams, many open documents, a folder with thousands of notes. The app must stay usable, and the
// numbers are written down as they are measured.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('very large things');
const para = 'Lorem ipsum dolor sit amet, **consectetur** adipiscing elit, sed do [eiusmod](https://example.com) tempor incididunt ut labore et dolore magna aliqua. ';
const bigDoc = (sections, parasPer) => Array.from({ length: sections }, (_, s) => `## Section ${s + 1}\n\n` + Array.from({ length: parasPer }, (_, p) => para.repeat(3) + `(${s + 1}.${p + 1})`).join('\n\n')).join('\n\n') + '\n';
const book = '# Book\n\n' + bigDoc(900, 12); // about 5 MB, 20,000 lines
const table = '# Table\n\n| # | Name | Value | Note |\n| --- | --- | --- | --- |\n' + Array.from({ length: 3000 }, (_, i) => `| ${i + 1} | name ${i + 1} | ${(i * 37) % 1000} | note for row ${i + 1} |`).join('\n') + '\n\nAfter the table.\n';
const diagrams = '# Diagrams\n\n' + Array.from({ length: 120 }, (_, i) => `### Diagram ${i + 1}\n\n\`\`\`mermaid\ngraph LR\nA${i}[Start ${i}] --> B${i}[End ${i}]\n\`\`\`\n\n$$\nx_{${i}} = \\frac{a_{${i}}}{b_{${i}}}\n$$`).join('\n\n') + '\n';
const manyTables = '# Tables\n\n' + Array.from({ length: 250 }, (_, i) => `| a${i} | b${i} |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |`).join('\n\nText between.\n\n') + '\n';
const headings = '# Headings\n\n' + Array.from({ length: 4000 }, (_, i) => `${'#'.repeat((i % 5) + 2)} Heading number ${i + 1}\n\nLine.`).join('\n\n') + '\n';
const files = { 'book.md': book, 'table.md': table, 'diagrams.md': diagrams, 'manytables.md': manyTables, 'headings.md': headings };
for (let i = 0; i < 40; i++) files[`tabs/tab${i}.md`] = `# Tab ${i}\n\n${para}\n`;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p9-work-'));
// a folder with 5,000 notes
const vault = path.join(work, 'vault');
for (let d = 0; d < 50; d++) {
  fs.mkdirSync(path.join(vault, `folder ${d}`), { recursive: true });
  for (let f = 0; f < 100; f++) fs.writeFileSync(path.join(vault, `folder ${d}`, `note ${d}-${f}.md`), `# Note ${d}-${f}\n\nLinks to [[note ${d}-${(f + 1) % 100}]] and #tag${f % 7}.\n\n${para}\n`);
}
const h = await launch({ files, work, open: 'tabs/tab0.md', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
const frame = () => h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
const mem = async () => Math.round((await h.app.evaluate(({ app }) => app.getAppMetrics().reduce((n, p) => n + (p.memory?.workingSetSize ?? 0), 0))) / 1024);
/** Time from a key press to the letter being in the document and drawn. */
const typeLag = async (n = 12) => {
  const times = [];
  for (let i = 0; i < n; i++) {
    const t0 = Date.now();
    await h.page.keyboard.type('x');
    await frame();
    times.push(Date.now() - t0);
  }
  for (let i = 0; i < n; i++) await h.page.keyboard.press('Backspace');
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(n / 2)], worst: times[n - 1] };
};
const timed = async (fn) => { const t0 = Date.now(); await fn(); return Date.now() - t0; };
try {
  r.note('memory at the start (info, MB)', null, await mem());
  // --- a 5 MB book ---
  let ms = await timed(async () => { await h.open('book.md'); await frame(); });
  const size = (Buffer.byteLength(book) / 1048576).toFixed(1);
  r.note(`a ${size} MB document with ${book.split('\n').length} lines opens`, ms < 8000, `${ms} ms`);
  await h.caret(Math.floor(book.length / 2));
  await frame();
  let lag = await typeLag();
  // Limits here are "still usable" (a quarter of a second), not "fast": the measured figures are in docs/DEVELOPMENT.md.
  r.note('typing in the middle of it', lag.median < 250, `${lag.median} ms per letter (worst ${lag.worst} ms)`);
  ms = await timed(async () => { await h.page.keyboard.press('Control+End'); await frame(); });
  r.note('jumping to the end', ms < 1500, `${ms} ms`);
  ms = await timed(async () => { await h.page.keyboard.press('Control+Home'); await frame(); });
  r.note('jumping back to the start', ms < 1500, `${ms} ms`);
  ms = await timed(async () => { for (let i = 0; i < 30; i++) { await h.page.mouse.wheel(0, 2400); } await frame(); });
  r.note('scrolling 30 screens down', ms < 6000, `${ms} ms`);
  await h.caret('(450.6)');
  await h.page.keyboard.type('EDIT ');
  ms = await timed(async () => { await h.page.keyboard.press('Control+s'); await h.page.waitForFunction(() => !window.__lampnote.active().dirty, null, { timeout: 20000 }); });
  const onDisk = fs.readFileSync(path.join(work, 'book.md'), 'utf8');
  r.note('saving it', ms < 5000 && onDisk === book.replace('(450.6)', 'EDIT (450.6)'), `${ms} ms; exact: ${onDisk === book.replace('(450.6)', 'EDIT (450.6)')}`);
  ms = await timed(async () => { await h.run('view.mode', 'read'); await frame(); });
  const ms2 = await timed(async () => { await h.run('view.mode', 'source'); await frame(); });
  const ms3 = await timed(async () => { await h.run('view.mode', 'live'); await frame(); });
  r.note('switching to the reading view, the source view and back', Math.max(ms, ms2, ms3) < 4000, `${ms} / ${ms2} / ${ms3} ms`);
  ms = await timed(async () => { await h.page.keyboard.press('Control+f'); await wait(200); await h.page.keyboard.type('(899.12)'); await h.page.keyboard.press('Enter'); await frame(); });
  r.note('finding text near the end', (await h.sel()).text === '(899.12)' && ms < 4000, `${ms} ms`);
  await h.page.keyboard.press('Escape');
  ms = await timed(async () => { await h.page.keyboard.press('Control+a'); await frame(); });
  const boxes = await h.page.evaluate(() => document.querySelectorAll('.cm-tight-sel').length);
  r.note('selecting all of it draws the highlight only for the lines on screen', ms < 2000 && boxes < 400, `${ms} ms, ${boxes} boxes`);
  await h.caret(0);
  r.note('memory with the book open (info, MB)', null, await mem());

  // --- a table with 3,000 rows ---
  ms = await timed(async () => { await h.open('table.md'); await frame(); });
  r.note('a table with 3,000 rows opens', ms < 10000, `${ms} ms`);
  ms = await timed(async () => { await h.page.keyboard.press('Control+End'); await frame(); await wait(300); await frame(); });
  r.note('going to the end, past the table', ms < 6000 && (await h.sel()).from === table.length, `${ms} ms`);
  lag = await typeLag(8);
  r.note('typing after the table', lag.median < 250, `${lag.median} ms per letter (worst ${lag.worst} ms)`);
  // edit one cell in the middle
  const cellMs = await timed(async () => {
    const at = await h.page.evaluate(() => { const cells = document.querySelectorAll('.cm-table-wrap td'); const td = cells[cells.length - 6]; td?.scrollIntoView({ block: 'center' }); const b = td?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; });
    if (!at) return;
    await h.page.mouse.click(at.x, at.y);
    await wait(300);
    await h.page.keyboard.press('End');
    await h.page.keyboard.type('!');
    await h.page.keyboard.press('Tab');
    await frame();
  });
  const tNow = await h.text();
  const changed = tNow.split('\n').filter((l, i) => l !== table.split('\n')[i]).length;
  r.note('editing one cell of it changes one line of the file', changed === 1 && cellMs < 6000, `${cellMs} ms, ${changed} line(s) changed`);

  // --- 120 diagrams and 120 formulas ---
  ms = await timed(async () => { await h.open('diagrams.md'); await frame(); });
  r.note('a document with 120 diagrams and 120 formulas opens', ms < 8000, `${ms} ms`);
  ms = await timed(async () => { for (let i = 0; i < 25; i++) { await h.page.mouse.wheel(0, 2000); await wait(40); } await frame(); });
  await wait(1500);
  const drawn = await h.page.evaluate(() => document.querySelectorAll('.cm-content svg[id^="mmd"], .cm-content .cm-diagram svg').length);
  r.note('scrolling through it', ms < 8000, `${ms} ms; diagrams drawn on screen now: ${drawn}`);
  await h.caret('### Diagram 60');
  lag = await typeLag(8);
  r.note('typing between the diagrams', lag.median < 150, `${lag.median} ms per letter (worst ${lag.worst} ms)`);

  // --- 250 small tables ---
  ms = await timed(async () => { await h.open('manytables.md'); await frame(); });
  r.note('a document with 250 tables opens', ms < 6000, `${ms} ms`);
  await h.caret('Text between.');
  lag = await typeLag(8);
  r.note('typing between the tables', lag.median < 150, `${lag.median} ms per letter (worst ${lag.worst} ms)`);

  // --- 4,000 headings: the outline ---
  ms = await timed(async () => { await h.open('headings.md'); await frame(); });
  r.note('a document with 4,000 headings opens', ms < 6000, `${ms} ms`);
  ms = await timed(async () => { await h.run('palette.headings'); await wait(300); await h.page.keyboard.type('number 3999'); await wait(400); await h.page.keyboard.press('Enter'); await frame(); });
  const line = await h.page.evaluate(() => { const v = window.__lampnote.active().view; return v.state.doc.lineAt(v.state.selection.main.head).text; });
  r.note('"Jump to a section" finds heading 3999 among them', /Heading number 3999$/.test(line) && ms < 5000, `${ms} ms → ${line.slice(0, 40)}`);
  await h.caret(0);
  lag = await typeLag(8);
  r.note('typing in it', lag.median < 150, `${lag.median} ms per letter (worst ${lag.worst} ms)`);

  // --- 40 open documents ---
  ms = await timed(async () => { for (let i = 0; i < 40; i++) await h.page.evaluate((f) => window.__lampnote.openFile(f, { background: true }).then(() => true), h.file(`tabs/tab${i}.md`)); await frame(); });
  const tabs = await h.page.evaluate(() => { const els = [...document.querySelectorAll('.tab')]; const bar = document.querySelector('.titlebar').getBoundingClientRect(); return { count: els.length, sticking: els.filter((e) => e.getBoundingClientRect().right > bar.right - 130 && e.getBoundingClientRect().width > 0 && getComputedStyle(e.parentElement).overflowX === 'visible').length, page: [document.documentElement.scrollWidth, innerWidth] }; });
  r.note('40 more documents open as tabs; the top strip does not overflow the window', ms < 20000 && tabs.count >= 40 && tabs.page[0] <= tabs.page[1] + 1, { ms, tabs });
  await h.shot('p9-many-tabs');
  ms = await timed(async () => { for (let i = 0; i < 20; i++) await h.page.keyboard.press('Control+Tab'); await frame(); });
  r.note('switching through 20 tabs', ms < 6000, `${ms} ms`);
  r.note('memory with everything open (info, MB)', null, await mem());

  // --- a folder with 5,000 notes ---
  await h.app.evaluate(({}, p) => { globalThis.__pick = p; }, vault);
  ms = await timed(async () => {
    await h.page.evaluate((p) => window.__lampnote.workspace.setFolder ? window.__lampnote.workspace.setFolder(p) : window.__lampnote.run('file.openFolder'), vault.replace(/\\/g, '/'));
    await h.page.waitForFunction(() => window.__lampnote.index.files.size >= 5000, null, { timeout: 90000 }).catch(() => {});
  });
  const indexed = await h.page.evaluate(() => window.__lampnote.index.files.size);
  r.note('a folder with 5,000 notes is read in', indexed >= 5000 && ms < 60000, `${indexed} notes in ${ms} ms`);
  ms = await timed(async () => { await h.page.keyboard.press('Control+p'); await wait(300); await h.page.keyboard.type('note 37-42'); await wait(500); });
  const top = await h.page.evaluate(() => document.querySelector('.palette .palette-item, .palette-list > *')?.textContent ?? '');
  r.note('"Find a document" among 5,000 answers quickly', /37-42/.test(top) && ms < 3000, `${ms} ms → ${top.slice(0, 40)}`);
  await h.page.keyboard.press('Escape');
  await h.open('tabs/tab0.md');
  await h.caret('Lorem');
  lag = await typeLag(8);
  r.note('typing with that folder open', lag.median < 120, `${lag.median} ms per letter (worst ${lag.worst} ms)`);
  r.note('memory at the end (info, MB)', null, await mem());
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3).map((e) => e.slice(0, 160)));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(10000)]);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
}
r.done();
process.exit(0);
