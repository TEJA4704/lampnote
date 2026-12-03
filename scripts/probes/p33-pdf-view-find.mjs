// Probe (sweep of 3 Dec 2026, two families). How a PDF is looked at: its size, one page or two
// side by side, scrolling or page by page, turned; and that this is kept when the tab is left
// and come back to, when a change is saved, and when Lampnote is closed and started again
// (kept beside the app, never in the PDF), with the layout chosen last used for a PDF opened
// for the first time. And finding and selecting: a word that is not there, capitals, going
// round at the end, Esc, a selection over two pages, Ctrl+A, Ctrl+C with nothing selected.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('looking at a PDF, finding and selecting');
const lines = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1} of the page`);
const files = {
  'note.md': '# Notes\n\nSome words.\n',
  'view.pdf': pdf({ pages: Array.from({ length: 8 }, (_, i) => [`Chapter page ${i + 1}`, ...lines(28, 'p' + (i + 1)), ...(i === 2 ? ['Needle and needle and NEEDLE here'] : []), ...(i === 6 ? ['one more needle at the end'] : [])]) }),
  'second.pdf': pdf({ pages: Array.from({ length: 4 }, (_, i) => [`Second file page ${i + 1}`]) }),
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-view-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-view-work-'));
const settings = { autosave: false, sidebar: false };
let h = await launch({ files, open: 'view.pdf', scale: 1.25, userData, work, settings, keep: true });
let E = epdf(h);
const F = (name) => path.join(work, name);
/** One of the viewer's own commands (those of its View and Zoom menus). */
const cmd = (id) => E.V(`return v.commands.execute(a).then(() => true)`, id);
const look = () =>
  E.V(`const s = v.get('stage'); const st = s.getSettings(); return { zoom: Math.round(s.getZoomLevel() * 100), mode: s.getZoomMode(), spread: st.spread, flow: st.flow, layout: st.layout, turned: s.getViewRotation(), page: s.getCurrentPageIndex() + 1 }`);
const same = (a, b, keys) => keys.every((k) => a?.[k] === b?.[k]);
const KEYS = ['zoom', 'spread', 'flow', 'layout', 'turned', 'page'];
const settled = async () => {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(600);
};
const hits = () => E.V(`const s = v.get('search'); return { n: s.getHitCount(), at: s.getActiveHitIndex(), status: s.getStatus() }`);
const findBox = () => E.SR(`const i = [...sr.querySelectorAll('input')].find((i) => i.offsetParent && /search/i.test(i.placeholder || '')); return i ? { focused: sr.activeElement === i, value: i.value } : null;`);

try {
  await settled();
  const first = await look();
  r.note('info: a PDF as first opened', null, first);

  // ================= size, two pages, page by page, turned
  await cmd('zoom:200');
  await wait(400);
  r.note('200%: the pages are at 200%, and the status bar says so', (await look()).zoom === 200 && /200%/.test(await E.status()), await E.status());
  await cmd('zoom:fit-width');
  await wait(400);
  const fit = await look();
  r.note('Fit to Width: the size follows the window', fit.mode === 'fit-width' && fit.zoom !== 200, fit);
  await cmd('view:two-pages');
  await wait(500);
  r.note('Two Page: two pages side by side', (await look()).spread !== 'none', (await look()).spread);
  await cmd('view:scroll-paged');
  await wait(500);
  r.note('Page by page: one screen of pages at a time', (await look()).flow !== first.flow, (await look()).flow);
  await cmd('view:rotate-clockwise');
  await wait(500);
  r.note('Rotate Clockwise: the view is turned a quarter (the PDF is not changed)', (await look()).turned === 90 && !(await E.dirty()), (await look()).turned);
  await E.view('v.reveal(4000)');
  await wait(700);
  const mine = await look();
  r.note('…and page 5 is being read', mine.page === 5, mine);

  // ================= left and come back to
  await h.open('note.md');
  await wait(500);
  await h.open('view.pdf');
  await wait(900);
  r.note('another tab, and back: everything is as it was left', same(await look(), mine, KEYS), await look());

  // ================= a second PDF takes the layout chosen last, not this one's place
  await wait(1200); // (the view is noted a moment after it changes)
  await h.open('second.pdf');
  await settled();
  const other = await look();
  r.note('a PDF opened for the first time takes the layout chosen last (two pages, page by page)', other.spread === mine.spread && other.flow === mine.flow && other.page === 1, other);
  r.note('…but is not turned, and starts at its first page', other.turned === 0 && other.page === 1, other);
  await h.run('file.close');
  await wait(500);
  await h.open('view.pdf');
  await wait(800);

  // ================= a change saved
  await cmd('view:rotate-counterclockwise');
  await cmd('view:scroll-vertical');
  await cmd('view:single-page');
  await cmd('zoom:150');
  await E.view('v.reveal(2300)');
  await wait(700);
  const before = await look();
  const sizeBefore = fs.statSync(F('view.pdf')).size;
  await E.V(`return v.get('annotation').create(2, { subtype: 'square', box: { x: 300, y: 500, width: 80, height: 40 } }).then(() => true)`);
  await E.until(E.dirty, 4000);
  await E.L(() => void window.__lampnote.run('file.save'));
  await E.until(async () => !(await E.dirty()) && fs.statSync(F('view.pdf')).size > sizeBefore, 15000);
  await settled();
  r.note('after a change is saved (the PDF is read again), size, layout and place are as they were', same(await look(), before, KEYS), { before, after: await look() });
  await wait(1300);
} catch (err) {
  r.note('the first part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
}

// ================= closed and started again
h = await launch({ files: {}, open: 'view.pdf', scale: 1.25, userData, work, settings, keep: true });
E = epdf(h);
try {
  await settled();
  await wait(600);
  const again = await look();
  r.note('Lampnote closed and started again: the PDF is at the same size and page (150%, page 3)', again.zoom === 150 && again.page === 3 && again.spread === 'none', again);
  const store = JSON.stringify(fs.readdirSync(userData).filter((f) => /store|pdf/i.test(f)));
  r.note('…kept beside the app, and the PDF itself holds none of it', !fs.readFileSync(F('view.pdf')).includes('pdfViews'), store);

  // ================= a damaged note of how it was looked at
  await h.close();
  for (const f of fs.readdirSync(userData)) {
    const full = path.join(userData, f);
    if (!fs.statSync(full).isFile() || !/\.json$/.test(f)) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (text.includes('pdfViews')) fs.writeFileSync(full, text.replace(/"pdfViews"\s*:\s*\{/, '"pdfViews":{"files":[1,2,3],"last":"nonsense","x":{'));
  }
  h = await launch({ files: {}, open: 'view.pdf', scale: 1.25, userData, work, settings, keep: true });
  E = epdf(h);
  await settled();
  r.note('with that note damaged, the PDF still opens (at its first page, as new)', /^Page \d+ of 8/.test(await E.status()) && h.errors.length === 0, `${await E.status()}; ${h.errors.slice(0, 2)}`);

  // ================= finding
  await cmd('zoom:100');
  await E.view('v.reveal(0)');
  await E.view('v.focus()');
  await wait(400);
  await h.page.keyboard.press('Control+f');
  await E.until(async () => (await findBox())?.focused === true, 3000);
  await h.page.keyboard.type('zzyzx');
  await h.page.keyboard.press('Enter');
  await E.until(async () => (await hits()).status === 'complete', 6000);
  await wait(300);
  const none = await E.SR(`return sr.textContent.match(/No (results|matches)[^.]*|0 (results|matches)|Nothing found/i)?.[0] ?? null`);
  r.note('a word that is nowhere: no match, said so, and the page stays', (await hits()).n === 0 && !!none && /^Page 1 /.test(await E.status()), `${JSON.stringify(await hits())}; says "${none}"`);
  // Another word, typed over it.
  await h.page.keyboard.press('Control+a');
  await h.page.keyboard.type('needle');
  await h.page.keyboard.press('Enter');
  await E.until(async () => (await hits()).status === 'complete' && (await hits()).n > 0, 6000);
  await wait(500);
  let found = await hits();
  r.note('"needle" is found in every writing (Needle, needle, NEEDLE): four on two pages', found.n === 4 && found.at === 0 && /^Page 3 /.test(await E.status()), `${JSON.stringify(found)}, ${await E.status()}`);
  for (let i = 0; i < 3; i++) {
    await h.page.keyboard.press('Enter');
    await wait(350);
  }
  r.note('Enter goes on to the last one, on page 7', (await hits()).at === 3 && /^Page 7 /.test(await E.status()), `${JSON.stringify(await hits())}, ${await E.status()}`);
  await h.page.keyboard.press('Enter');
  await wait(450);
  r.note('…and round to the first again', (await hits()).at === 0 && /^Page 3 /.test(await E.status()), `${JSON.stringify(await hits())}, ${await E.status()}`);
  await h.page.keyboard.press('Shift+Enter');
  await wait(450);
  r.note('Shift+Enter goes back (round to the last)', (await hits()).at === 3, await hits());
  await h.page.keyboard.press('Escape');
  await wait(400);
  r.note('Esc closes the find box', (await findBox()) === null, await findBox());

  // ================= selecting
  await E.view('v.reveal(0)');
  await wait(500);
  await E.selectWord('Chapter page 1', 0);
  await wait(400);
  r.note('words dragged over are selected', (await E.view('return v.selectedText()')) === 'Chapter page 1', await E.view('return v.selectedText()'));
  await h.app.evaluate(({ clipboard }) => clipboard.writeText('untouched'));
  await h.page.keyboard.press('Escape');
  // A click on the empty paper lets the selection go.
  const paper = await E.onScreen(0, { x: 540, y: 420, width: 1, height: 1 });
  await h.page.mouse.click(paper.x, paper.y);
  await wait(300);
  await h.page.keyboard.press('Control+c');
  await wait(300);
  r.note('Ctrl+C with nothing selected leaves the clipboard as it was', (await h.app.evaluate(({ clipboard }) => clipboard.readText())) === 'untouched', await h.app.evaluate(({ clipboard }) => clipboard.readText()));
  // Ctrl+A in a PDF: its text, never the window's own menus and bars.
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Control+a');
  await wait(500);
  const pageSel = await E.L(() => getSelection()?.toString() ?? '');
  r.note("Ctrl+A in a PDF does not select Lampnote's own menus and bars", !/File|Paragraph|Themes/.test(pageSel), JSON.stringify(pageSel.slice(0, 80)));
  await h.page.keyboard.press('Control+c');
  await wait(400);
  const all = await h.app.evaluate(({ clipboard }) => clipboard.readText());
  r.note('info: Ctrl+A then Ctrl+C in a PDF copies', null, JSON.stringify(all.slice(0, 60)) + ` (${all.length} characters)`);
  await h.page.keyboard.press('Escape');

  r.note('reading, finding and selecting changed nothing in the file', !(await E.dirty()));
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the second part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
