// Probe (5 Dec 2026, the owner's second report on selecting a PDF's text: "if I dragged the mouse
// left it is selecting the left side and when dragged right then selecting right", and "when
// selecting till the end the mouse is not scrolling down automatically").
//
//  1. A table under a box that was drawn last (a browser draws a bordered note after everything
//     else): a drag from the box into the table takes whole rows, the same rows whichever column
//     it ends in. The reading order had let the table's right-hand cells jump ahead of the box's
//     last, short line, so a drag took only the columns on the pointer's side.
//  2. A drag held near or past the bottom or top of the pages scrolls them, and the selection goes
//     on into the pages that come into sight.
//  3. A drag that leaves the letters (a margin, the gap between two pages, below a page's text)
//     moves the selection to the nearest place in the text instead of leaving it where it last
//     touched a letter. Shift+click extends a selection; the wheel turned during a drag moves it.
//
// Everything with the real mouse; the text is read from the viewer, never the clipboard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('selecting a PDF\'s text: tables, the edges, gaps and margins');

/** A PDF written object by object; `pages` are content streams. */
function rawPdf(pages) {
  const objects = { 1: '<< /Type /Catalog /Pages 2 0 R >>', 3: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' };
  const kids = [];
  pages.forEach((content, k) => {
    const page = 4 + k * 2;
    kids.push(`${page} 0 R`);
    objects[page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`;
    objects[page + 1] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let out = '%PDF-1.7\n';
  const offsets = {};
  const size = Math.max(...Object.keys(objects).map(Number)) + 1;
  for (let n = 1; n < size; n++) {
    if (!objects[n]) continue;
    offsets[n] = Buffer.byteLength(out, 'latin1');
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) out += `${String(offsets[n] ?? 0).padStart(10, '0')} 00000 ${offsets[n] !== undefined ? 'n' : 'f'} \n`;
  out += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const T = (x, y, s, size = 14) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;

// ── the table page, drawn as a browser prints it: the text above, the heading, the table row by
// row, and last the box between them (its last line short, clear of the right-hand columns).
const rows = [
  ['#', 'Problem', 'Code', 'Level', 'Page'],
  ['1', 'Contains Duplicate', 'C217', 'Easy', 'N134'],
  ['2', 'Valid Anagram', 'C242', 'Easy', 'N139'],
  ['3', 'First Unique', 'C387', 'Easy', 'N144'],
  ['4', 'Two Sum', 'C001', 'Easy', 'N149'],
];
const COLS = [80, 120, 330, 410, 500];
const tableContent = [
  T(72, 740, 'Sorting the list to make lookups easy then losing the order'),
  T(72, 560, 'Problems in this chapter', 16),
  ...rows.flatMap((row, i) => row.map((cell, c) => T(COLS[c], 530 - i * 24, cell, 12))),
  `0.5 G 64 590 480 125 re S`,
  T(76, 695, 'From my notebook'),
  T(90, 672, 'Before any clever idea ask would a dictionary of what I have'),
  T(90, 650, 'Say the key out loud what am I looking up and what do I store'),
  T(90, 628, 'Most bugs here are a wrong key'),
].join('\n');

// ── four pages of plain lines: P1L01 to P4L30
const linesPage = (p) =>
  Array.from({ length: 30 }, (_, k) => T(72, 740 - k * 22, `P${p}L${String(k + 1).padStart(2, '0')} the words of this line go on and on`)).join('\n');

const files = {
  'table.pdf': rawPdf([tableContent]),
  'lines.pdf': rawPdf([1, 2, 3, 4].map(linesPage)),
};
const SAMPLE = process.env.LAMPNOTE_SAMPLE_PDF ?? path.join(os.homedir(), 'Downloads', 'Think-in-Patterns-sample.pdf');
const haveSample = fs.existsSync(SAMPLE);
if (haveSample) files['sample.pdf'] = fs.readFileSync(SAMPLE); // a copy, in the probe's own folder

const h = await launch({ files, open: 'table.pdf', scale: 1.25, settings: { autosave: false, sidebar: false } });
const E = epdf(h);
// The viewer copies with navigator.clipboard: a stand-in takes what it writes, so nothing here ever
// reaches the clipboard of the person at this computer.
await h.page.evaluate(() => {
  window.__copied = [];
  const stand = { writeText: (t) => (window.__copied.push(String(t)), Promise.resolve()), readText: () => Promise.resolve(''), write: () => Promise.resolve(), read: () => Promise.resolve([]) };
  Object.defineProperty(navigator, 'clipboard', { value: stand, configurable: true });
});
const flat = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const selected = () => E.V(`return (async () => { const s = v.get('selection'); return { has: s.hasSelection(), text: await s.readText() }; })()`);
const clearSel = () => E.V(`v.get('selection').clear(); return true`);
const pageNow = () => E.V(`return v.get('stage').getCurrentPageIndex()`);
const camY = () => E.V(`return v.get('stage').getCamera().y`);
const mouse = h.page.mouse;
/** The middle of a word's left (or right) edge on the screen. */
async function at(word, page, end = false) {
  const b = await E.word(word, page);
  return b && { x: end ? b.x + b.w - 1 : b.x + 1, y: b.y + b.h / 2 };
}
/** A word's place on the screen among all its matches on a page, the one `pick` chooses (by its page box). */
async function hit(word, page, pick, end = false) {
  const boxes = await E.V(`return (async () => { const s = v.get('search'); await s.search({ text: a[0], matchCase: true }); const hits = s.listHits().filter((h) => h.pageIndex === a[1]); s.clear(); return hits.map((h) => h.bounds); })()`, [word, page]);
  const q = (boxes ?? []).find(pick);
  const b = q && (await E.onScreen(page, q));
  return b && { x: end ? b.x + b.w - 1 : b.x + 1, y: b.y + b.h / 2 };
}
/** Press at a, move through the points (each in steps), and keep the button held. */
async function press(a, ...points) {
  await mouse.move(a.x, a.y);
  await mouse.down();
  for (const p of points) await mouse.move(p.x, p.y, { steps: 10 });
}
async function openAt(name, pageIndex) {
  await h.open(name);
  await E.ready(30000);
  if (pageIndex) await E.V(`v.get('stage').goToPage(${pageIndex}, { behavior: 'instant' }); return true`);
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 15000);
  await wait(900);
}

try {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
  await wait(700);

  // ================= 1. the table under a box drawn last
  const rowText = (i) => rows[i].join(' ');
  const box = 'From my notebook Before any clever idea ask would a dictionary of what I have Say the key out loud what am I looking up and what do I store Most bugs here are a wrong key';
  let a = await at('From', 0);
  let b = await at('N144', 0, true);
  await h.drag(a, b, 14);
  let s = await selected();
  r.note('from the box to the right-hand cell of row 3: the box, the heading, then rows 1 to 3 whole, row by row', flat(s.text) === `${box} Problems in this chapter ${rowText(0)} ${rowText(1)} ${rowText(2)} ${rowText(3)}`, flat(s.text));
  await clearSel();
  b = await at('3', 0, true);
  // "3" is also in C387: the row's first cell is the one in the left column
  const three = await E.V(`return (async () => { const s = v.get('search'); await s.search({ text: '3', matchCase: true, wholeWord: true }); const hits = s.listHits(); s.clear(); return hits.map((h) => h.bounds); })()`);
  const cell3 = (three ?? []).find((q) => q.x < 100);
  if (cell3) b = await E.onScreen(0, cell3).then((q) => q && { x: q.x + q.w - 1, y: q.y + q.h / 2 });
  await h.drag(a, b, 14);
  s = await selected();
  r.note('…and to the left-hand cell of the same row: the same rows 1 and 2 whole, then just "3" (not one column of the table)', flat(s.text) === `${box} Problems in this chapter ${rowText(0)} ${rowText(1)} ${rowText(2)} 3`, flat(s.text));
  await clearSel();
  a = await at('Most', 0);
  b = await at('C217', 0, true);
  await h.drag(a, b, 14);
  s = await selected();
  r.note('from the box\'s short last line into the table: that line, the heading, the header row and row 1 to "C217"', flat(s.text) === `Most bugs here are a wrong key Problems in this chapter ${rowText(0)} 1 Contains Duplicate C217`, flat(s.text));
  await clearSel();

  // ================= 2.–3. dragging in a long document
  await openAt('lines.pdf');
  const area = await E.origin();
  r.note('the pages\' viewport is found on the screen', !!area, area);
  // Off the letters, on the same page: past a line's end (the right margin), and below the text.
  a = await at('P1L02', 0);
  let line6 = await at('P1L06', 0);
  if (a && line6) {
    await press(a, { x: area.x + area.w - 40, y: line6.y });
    await wait(200);
    s = await selected();
    await mouse.up();
    r.note('a drag into the right margin, at the height of line 6: lines 2 to 6 whole', /^P1L02 .* P1L06 the words of this line go on and on$/.test(flat(s.text)) && !/P1L07/.test(s.text), flat(s.text).slice(-60));
    await clearSel();
  }
  // Into the gap between page 1 and page 2: the rest of page 1, nothing of page 2.
  const gapAt = await E.V(`const st = v.get('stage'); const p1 = st.pageRectToViewport(0, { x: 0, y: 0, width: 612, height: 792 }); return p1 && p1.y + p1.height;`);
  if (gapAt != null) await E.V(`v.get('stage').scrollBy({ top: a[0], behavior: 'instant' }); return true`, [gapAt - area.h / 2]);
  await wait(600);
  const gap = await E.V(`const st = v.get('stage'); const p1 = st.pageRectToViewport(0, { x: 0, y: 0, width: 612, height: 792 }); const p2 = st.pageRectToViewport(1, { x: 0, y: 0, width: 612, height: 792 }); return p1 && p2 && { y1: p1.y + p1.height, y2: p2.y, x: p1.x + p1.width / 2 };`);
  a = await at('P1L24', 0);
  if (gap && a && gap.y2 - gap.y1 > 2 && gap.y1 < area.h - 30 && a.y > area.y) {
    await press(a, { x: area.x + gap.x, y: area.y + (gap.y1 + gap.y2) / 2 });
    await wait(250);
    s = await selected();
    await mouse.up();
    r.note('a drag into the gap between two pages: the rest of page 1 (to its last line), nothing of page 2', /^P1L24 /.test(flat(s.text)) && /P1L30 the words of this line go on and on$/.test(flat(s.text)) && !/P2L/.test(s.text), flat(s.text).slice(-50));
    await clearSel();
  } else r.note('the gap between page 1 and page 2 is on screen to drag into', false, { gap, a });

  // Held below the bottom of the pages: they scroll, and the selection goes on into page 2.
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await wait(500);
  a = await at('P1L03', 0);
  const y0 = await camY();
  await press(a, { x: a.x + 80, y: area.y + area.h + 25 });
  let grew = -1;
  for (let i = 0; i < 40 && grew < 0; i++) {
    await wait(100);
    const t = (await selected()).text ?? '';
    if (/P2L1[0-9]/.test(t)) grew = i;
  }
  const y1 = await camY();
  s = await selected();
  await mouse.up();
  await wait(300);
  const kept = await selected();
  r.note('a drag held below the pages scrolls them down', y1 > y0 + 200, { y0, y1 });
  r.note('…and the selection goes on into page 2 as it comes into sight', grew >= 0 && /^P1L03 /.test(flat(s.text)) && /P2L1[0-9]/.test(s.text), flat(s.text).slice(-40));
  r.note('…and stays when the button is let go', kept.has && flat(kept.text).length >= flat(s.text).length - 1, flat(kept.text).slice(-40));
  await clearSel();

  // Held above the top: they scroll up, the selection reaches back into the page before.
  await E.V(`v.get('stage').goToPage(2, { behavior: 'instant' }); return true`);
  await wait(600);
  a = await at('P3L05', 2, true);
  const u0 = await camY();
  await press(a, { x: a.x - 40, y: area.y - 25 });
  let back = -1;
  for (let i = 0; i < 40 && back < 0; i++) {
    await wait(100);
    const t = (await selected()).text ?? '';
    if (/P2L2[0-9]/.test(t)) back = i;
  }
  const u1 = await camY();
  s = await selected();
  await mouse.up();
  r.note('a drag held above the pages scrolls them up', u1 < u0 - 150, { u0, u1 });
  r.note('…and the selection reaches back into page 2, ending where it began, at P3L05', back >= 0 && /P2L2[0-9]/.test(s.text) && /P3L05$/.test(flat(s.text)), flat(s.text).slice(0, 30) + ' … ' + flat(s.text).slice(-20));
  await clearSel();
  // Let go away from the edge: the scrolling stops.
  const still0 = await camY();
  await wait(500);
  r.note('the pages stop scrolling once the button is let go', Math.abs((await camY()) - still0) < 1);

  // Shift+click extends a selection; the wheel turned during a drag moves its end.
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await wait(500);
  a = await at('P1L02', 0);
  b = await at('P1L02', 0, true);
  await h.drag(a, b, 8);
  const p5 = await at('P1L05', 0, true);
  await h.page.keyboard.down('Shift');
  await mouse.click(p5.x, p5.y);
  await h.page.keyboard.up('Shift');
  await wait(300);
  s = await selected();
  r.note('Shift+click on line 5 extends a selection from line 2 to there', /^P1L02 .*P1L05$/.test(flat(s.text)), flat(s.text).slice(-40));
  await clearSel();
  a = await at('P1L04', 0);
  await press(a, { x: a.x + 60, y: a.y + 30 });
  await wait(200);
  const before = flat((await selected()).text);
  await mouse.wheel(0, 500);
  await wait(900);
  s = await selected();
  await mouse.up();
  r.note('the wheel turned during a drag scrolls, and the selection follows the pointer down the page', flat(s.text).length > before.length + 100 && /^P1L04 /.test(flat(s.text)), { before: before.slice(-30), after: flat(s.text).slice(-30) });
  await clearSel();

  // Zoomed in, a page wider than the viewport: held at the right edge, the pages scroll sideways.
  await E.V(`v.get('stage').zoomTo(3); return true`);
  await wait(900);
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await wait(600);
  const x0 = await E.V(`return v.get('stage').getCamera().x`);
  a = await at('P1L03', 0);
  if (a && a.x > area.x && a.x < area.x + area.w - 60 && a.y > area.y && a.y < area.y + area.h) {
    await press(a, { x: area.x + area.w + 20, y: a.y });
    await wait(900);
    const x1 = await E.V(`return v.get('stage').getCamera().x`);
    s = await selected();
    await mouse.up();
    r.note('zoomed in, a drag held past the right edge scrolls the pages sideways, the selection along its line', x1 > x0 + 100 && /^P1L03 the words/.test(flat(s.text)) && !/P1L04/.test(s.text), { x0, x1, text: flat(s.text).slice(0, 50) });
  } else r.note('zoomed in, the start of line 3 is on screen', false, { a, area });
  await clearSel();
  await E.V(`v.get('stage').fitWidth(); return true`).catch(() => null);
  await wait(700);
  // Two pages side by side: a drag from the left page into the right one goes on in order.
  await E.V(`v.commands.execute('view:two-pages'); return true`);
  await wait(900);
  await E.V(`v.commands.execute('zoom:fit-page'); return true`); // both pages whole on the screen
  await wait(900);
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await wait(700);
  a = await at('P1L28', 0);
  b = await at('P2L02', 1, true);
  if (a && b && b.x > a.x + 100) {
    await h.drag(a, b, 14);
    s = await selected();
    r.note('two pages side by side: a drag from the left page\'s line 28 to the right page\'s line 2 takes page 1\'s end, then page 2\'s start', /^P1L28 .*P1L30 .*P2L01 .*P2L02$/.test(flat(s.text)), flat(s.text).slice(0, 30) + ' … ' + flat(s.text).slice(-30));
    // Held in the space between the two pages: page 1 to its end, nothing of page 2.
    const mid = await E.V(`const st = v.get('stage'); const p1 = st.pageRectToViewport(0, { x: 0, y: 0, width: 612, height: 792 }); const p2 = st.pageRectToViewport(1, { x: 0, y: 0, width: 612, height: 792 }); return p1 && p2 && { x: p1.x + p1.width + Math.min(3, (p2.x - p1.x - p1.width) / 3), gap: p2.x - (p1.x + p1.width) };`); // just right of page 1's edge, nearer it than page 2
    if (mid && mid.gap > 3) {
      await clearSel();
      await press(a, { x: area.x + mid.x, y: a.y + 40 });
      await wait(250);
      s = await selected();
      await mouse.up();
      r.note('…and held in the space between them, it takes page 1 to its end, nothing of page 2', /P1L30 the words of this line go on and on$/.test(flat(s.text)) && !/P2L/.test(s.text), flat(s.text).slice(-40));
    }
  } else r.note('two pages side by side are shown', false, { a, b });
  await clearSel();
  await E.V(`v.commands.execute('view:single-page'); return true`);
  await wait(900);

  // Old ways still work: a double click takes a word, a triple click a line, a click clears.
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await wait(500);
  const w = await at('P1L08', 0);
  await mouse.dblclick(w.x + 8, w.y);
  await wait(300);
  r.note('a double click selects a word', flat((await selected()).text) === 'P1L08', (await selected()).text);
  await clearSel();
  await wait(700);
  // Near the word's start, where the handle that the second click brings stands: the third
  // click must still reach the text (it was taken by the handle's grab padding).
  await mouse.click(w.x + 4, w.y, { clickCount: 3 });
  await wait(300);
  r.note('a triple click selects the line, also when clicked at the start of a word (where a handle appears)', flat((await selected()).text) === 'P1L08 the words of this line go on and on', (await selected()).text);
  // A click in the right margin, above the selection (the floating Copy/Highlight bar stands below it).
  const l2 = await at('P1L02', 0);
  await wait(500);
  await mouse.click(area.x + area.w - 140, l2.y); // the page's right margin (not the scroll bar at the edge)
  await wait(300);
  r.note('a click beside the text clears the selection', !(await selected()).has);

  // ================= the owner's book, page 24: the table under "From my notebook"
  if (haveSample) {
    await openAt('sample.pdf');
    await E.V(`v.commands.execute('zoom:fit-page'); return true`); // the whole page on the screen
    await wait(800);
    await E.V(`v.get('stage').goToPage(23, { behavior: 'instant' }); return true`);
    await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 15000);
    await wait(1200);
    a = await at('From my notebook', 23);
    b = await hit('169', 23, (q) => q.x > 480, true); // the Page column's, not LeetCode #169
    await h.drag(a, b, 14);
    s = await selected();
    const t = flat(s.text);
    const order = ['From my notebook', 'Most bugs here are a wrong key', 'Problems in this chapter', 'Contains Duplicate', 'Group Anagrams', 'Valid Sudoku'];
    const idx = order.map((x) => t.indexOf(x));
    r.note('your book, page 24: from "From my notebook" to "169": the box, the heading, then rows 1 to 8 in order', idx.every((v, k) => v >= 0 && (k === 0 || v > idx[k - 1])) && /169$/.test(t) && !/Longest Consecutive/.test(t), t.slice(0, 60) + ' … ' + t.slice(-60));
    r.note('…every cell of rows 1 to 7 (the left-hand columns too)', /1 Contains Duplicate #217 Easy/.test(t) && /7 Group Anagrams #49 Medium/.test(t), t.slice(t.indexOf('Problems'), t.indexOf('Problems') + 120));
    await clearSel();
    // The same drag ending in the row's left-hand cell ("8"): the same rows, and of row 8 just "8".
    b = await hit('8', 23, (q) => q.x < 115 && q.y > 500 && q.y < 540, true);
    await h.drag(a, b, 14);
    const u = flat((await selected()).text);
    r.note('…and ending on "8" in the left-hand column: rows 1 to 7 whole again, then "8" (not one column)', /7 Group Anagrams #49 Medium 164 8$/.test(u) && u.indexOf('1 Contains Duplicate #217 Easy 134') > 0, u.slice(-60));
    await clearSel();
    // The contents page: its entries are links. A drag that starts on one selects text; a click follows it.
    await E.V(`v.get('stage').goToPage(1, { behavior: 'instant' }); return true`);
    await E.until(() => E.SR(`return [...sr.querySelectorAll('a')].length > 3`), 10000);
    await wait(900);
    const links = await E.SR(`return [...sr.querySelectorAll('a')].map((a) => { const r = a.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }).filter((r) => r.w > 20 && r.y > 0);`);
    if (links?.length >= 3) {
      const [l1, , l3] = links;
      await h.drag({ x: l1.x + 3, y: l1.y + l1.h / 2 }, { x: l3.x + l3.w - 3, y: l3.y + l3.h / 2 }, 12);
      const lt = flat((await selected()).text);
      r.note('your book\'s contents: a drag that starts on a link selects the entries (it selected nothing)', lt.split(' ').length >= 6 && /Before you start|Start here|Copyright/.test(lt) && (await pageNow()) === 1, lt);
      await clearSel();
      await wait(600);
      await mouse.click(l1.x + 20, l1.y + l1.h / 2);
      await wait(1200);
      r.note('…and a click on a link still goes where it points', (await pageNow()) > 1, await pageNow());
    } else r.note('your book\'s contents page shows its links', false, links);
  } else r.note('the owner\'s sample book is here to check (skipped)', true);

  // ================= Ctrl+A and the Edit menu's Copy on a PDF tab
  await h.open('lines.pdf');
  await E.ready(20000);
  await wait(700);
  const area2 = await E.origin();
  await mouse.click(area2.x + area2.w - 20, area2.y + 30);
  await wait(300);
  await h.page.keyboard.press('Control+a');
  await wait(600);
  const all = await E.V(`return (async () => { const s = v.get('selection'); const r = s.getRange(); const pages = v.documents.listPages(); return { has: s.hasSelection(), first: r && r.start.page.objectNumber === pages[0].ref.objectNumber && r.start.index === 0, last: r && r.end.page.objectNumber === pages[pages.length - 1].ref.objectNumber }; })()`);
  r.note('Ctrl+A on a PDF selects all of its text, first page to last (it did nothing)', all?.has && all.first && all.last, all);
  // Edit → Copy runs the viewer's own copy, into the stand-in clipboard installed at the start.
  await h.page.evaluate(() => (window.__copied = []));
  await h.run('edit.copy');
  await E.until(() => h.page.evaluate(() => window.__copied.length > 0), 5000);
  const copied = flat((await h.page.evaluate(() => window.__copied))[0]);
  r.note('the Edit menu\'s Copy on a PDF copies the selected text, as Ctrl+C does (it fell to the window\'s own copy, which had nothing)', /^P1L01 the words/.test(copied) && /P4L30 the words of this line go on and on$/.test(copied) && copied.indexOf('P2L01') > copied.indexOf('P1L30'), copied.slice(0, 30) + ' … ' + copied.slice(-30));
  await clearSel();

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.page.mouse.up().catch(() => {});
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
