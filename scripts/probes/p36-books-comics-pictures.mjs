// Probe (sweep of 3 Dec 2026, two families). Books at their edges: a book of one chapter, an
// empty chapter in the middle, a link from one chapter into another and Back, a book read from
// right to left, an FB2 book, titles with marks of HTML in them, a word that is nowhere, odd
// things typed into Find, copying, the window made narrow while reading, text size at its ends.
// Comics and pictures at theirs: pages of different shapes, files that are not pages inside the
// archive, names that sort as numbers (2 before 10), folders inside, one page only, a damaged
// page among good ones, JPEG pages; a very large picture, a picture of one dot, JPEG, GIF, BMP,
// a JPEG named .png, zoom at its ends, a picture deleted or added beside the one shown.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { launch, report, wait } from '../lib/launch.mjs';
import { cbz, epub, fb2, png, prose } from '../lib/readerFixtures.mjs';

const r = report('books, comics and pictures at their edges');

// ---------------------------------------------------------------- the books
const chapter = (i, extra = '') => ({ title: `Chapter ${i}`, body: `${extra}${prose(i, 14)}` });
const linked = epub({
  title: 'Linked',
  chapters: [
    { title: 'Start', body: `<p id="first">The start. <a id="jump" href="c2.xhtml#target">Go to the target in chapter three</a>.</p>${prose(1, 10)}` },
    chapter(2),
    { title: 'Third', body: `${prose(3, 6)}<p id="target">TARGET paragraph, far into chapter three.</p>${prose(3, 6)}` },
  ],
});
const withEmpty = epub({ title: 'With an empty chapter', chapters: [chapter(1), { title: 'Nothing here', body: '' }, chapter(3)] });
const single = epub({ title: 'One chapter', chapters: [{ title: 'Only', body: '<p>Only one short paragraph in the whole book.</p>' }] });
const marks = epub({
  title: 'Marks &amp; <i>titles</i>',
  chapters: [
    { title: 'Tom &amp; Jerry &lt;b&gt;bold&lt;/b&gt;', body: prose(1, 6) },
    { title: 'Same name', body: prose(2, 6) },
    { title: 'Same name', body: prose(3, 6) },
  ],
});
const rtlChapters = [1, 2, 3].map((i) => ({ title: `فصل ${i}`, body: `<div dir="rtl">${Array.from({ length: 30 }, (_, p) => `<p>فصل ${i} فقرة ${p + 1}. هذا نص عربي للتجربة يقرأ من اليمين إلى اليسار في هذا الكتاب.</p>`).join('')}</div>` }));
const rtl = epub({
  title: 'From right to left',
  chapters: rtlChapters,
  extra: {
    'OEBPS/content.opf': `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">lampnote-rtl</dc:identifier><dc:title>From right to left</dc:title><dc:language>ar</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${rtlChapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine page-progression-direction="rtl">${rtlChapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`,
  },
});
const fb = fb2({ title: 'An FB2 Book', sections: [1, 2, 3].map((i) => ({ title: `Section ${i}`, paragraphs: Array.from({ length: 25 }, (_, p) => `Section ${i}, paragraph ${p + 1}. ${i === 2 && p === 3 ? 'The word zebracorn is only here. ' : ''}Plain words of an FB2 book for reading.`) })) });

// ---------------------------------------------------------------- the comics
const zip = (entries) => Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : new Uint8Array(v)])), { level: 0 }));
// Each page is known by its width.
const numbered = zip({ '1.png': png(101, 150), '2.png': png(102, 150), '10.png': png(110, 150), '3.png': png(103, 150) });
const junk = zip({ 'page-001.png': png(201, 300), 'Thumbs.db': 'not a page', '__MACOSX/._page-001.png': 'resource fork', '.DS_Store': 'x', 'notes.txt': 'read me', 'page-002.png': png(202, 300), 'ComicInfo.xml': '<ComicInfo><Title>T</Title></ComicInfo>' });
const folders = zip({ 'vol2/001.png': png(221, 300), 'vol1/002.png': png(212, 300), 'vol1/001.png': png(211, 300) });
const shapes = cbz([png(240, 360), png(720, 360), png(120, 480), png(360, 360)]);
const onePage = cbz([png(300, 420)]);
const good = png(231, 300);
const damaged = zip({ 'page-001.png': good, 'page-002.png': good.subarray(0, 60), 'page-003.png': png(233, 300) });

// ---------------------------------------------------------------- the pictures
// A BMP of one colour, and a GIF of one dot.
function bmp(w, hgt, [red, green, blue]) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * hgt);
  b.write('BM', 0);
  b.writeUInt32LE(b.length, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18);
  b.writeInt32LE(hgt, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * hgt, 34);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) b.set([blue, green, red], 54 + y * row + x * 3);
  return b;
}
const gif = Buffer.from('R0lGODlhAQABAIAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

const files = {
  'note.md': '# Notes\n',
  'linked.epub': linked,
  'empty.epub': withEmpty,
  'single.epub': single,
  'walk.epub': epub({ title: 'A walk', chapters: [1, 2, 3, 4].map((i) => chapter(i)) }),
  'marks.epub': marks,
  'rtl.epub': rtl,
  'book.fb2': fb,
  'numbered.cbz': numbered,
  'junk.cbz': junk,
  'folders.cbz': folders,
  'shapes.cbz': shapes,
  'one.cbz': onePage,
  'damaged.cbz': damaged,
  'pics/a.png': png(300, 200, [200, 60, 60], 1),
  'pics/b.png': png(200, 300, [60, 200, 60], 2),
  'pics/c.png': png(320, 320, [60, 60, 200], 3),
  'kinds/dot.png': png(1, 1),
  'kinds/large.png': png(6000, 4000, [90, 140, 200], 5),
  'kinds/plain.bmp': bmp(64, 48, [200, 120, 40]),
  'kinds/dot.gif': gif,
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-bcp-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-bcp-work-'));
const h = await launch({ files, open: 'note.md', scale: 1.25, userData, work, settings: { autosave: false, sidebar: true, sidebarTab: 'outline' }, keep: true });
const L = (fn, a) => h.page.evaluate(fn, a);
const F = (name) => path.join(work, name);
const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
const pct = async () => Number(/^(\d+)%/.exec(await st())?.[1] ?? -1);
const title = () => L(() => window.__lampnote.active()?.title);
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const problem = () => L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])')?.textContent ?? '');
async function until(fn, limit) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return Date.now() - t0;
    if (Date.now() - t0 > limit) return -1;
    await wait(80);
  }
}
const ready = () => until(async () => { const s = await st(); return (!!s && s !== 'Opening…') || !!(await problem()); }, 20000);
const focusStage = () => L(() => document.querySelector('.editor-host.active .book-stage, .editor-host.active .pic-scroller')?.focus());
const outline = () => L(() => [...document.querySelectorAll('.side .outline-item, .sidebar .outline-item, .outline-list > *, .side-list > *')].map((e) => e.textContent.trim()).filter(Boolean));
/** The text the book's page frames show now, and the widths of the pictures in them (a comic page). */
const frames = () =>
  L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    return (v?.renderer?.getContents?.() ?? []).map(({ doc }) => ({ text: (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 4000), widths: [...doc.querySelectorAll('img, image')].map((i) => i.naturalWidth || 0), sel: doc.getSelection()?.toString() ?? '' }));
  });
const pageWidth = async () => {
  await wait(250);
  const f = await frames();
  return f.flatMap((x) => x.widths).filter(Boolean);
};
const open = async (name) => {
  await h.open(name);
  await ready();
  await wait(500);
  await focusStage();
};
const key = async (k, n = 1, pause = 260) => {
  for (let i = 0; i < n; i++) {
    await h.page.keyboard.press(k);
    await wait(pause);
  }
};
const alive = () => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(15000).then(() => false)]);
const sideText = () => L(() => document.querySelector('.side, .sidebar')?.textContent ?? '');

try {
  // ================= books
  await open('single.epub');
  r.note('a book of one short chapter opens', /^\d+%/.test(await st()) && (await frames()).some((f) => /Only one short paragraph/.test(f.text)), await st());
  await key('ArrowRight', 3);
  await key('End');
  await key('PageDown', 2);
  r.note('…and turning past its only page does nothing wrong', (await alive()) && !(await problem()) && h.errors.length === 0, `${await st()} ${h.errors.slice(0, 2)}`);

  await open('empty.epub');
  const seen = new Set();
  for (let i = 0; i < 40 && (await pct()) < 99; i++) {
    for (const f of await frames()) for (const m of f.text.matchAll(/Chapter (\d+), paragraph/g)) seen.add(m[1]);
    await key('PageDown', 1, 200);
  }
  r.note('a book with an empty chapter in the middle is read through to its end (chapters 1 and 3 seen)', seen.has('1') && seen.has('3') && (await pct()) >= 99 && !(await problem()), `${[...seen]} ${await st()}`);

  await open('linked.epub');
  const before = await pct();
  // The link is clicked with the real mouse, where it is drawn.
  const jump = await L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    for (const { doc } of v?.renderer?.getContents?.() ?? []) {
      const a = doc.getElementById('jump');
      if (!a) continue;
      const f = doc.defaultView.frameElement.getBoundingClientRect();
      const b = a.getBoundingClientRect();
      return { x: f.left + b.left + Math.min(b.width / 2, 30), y: f.top + b.top + b.height / 2 };
    }
    return null;
  });
  if (jump) await h.page.mouse.click(jump.x, jump.y);
  await until(async () => (await frames()).some((f) => /TARGET paragraph/.test(f.text)), 6000);
  await wait(500);
  const at = await pct();
  r.note('a link from one chapter into another goes there (to the paragraph it names)', !!jump && (await frames()).some((f) => /TARGET paragraph/.test(f.text)) && at > before + 30, `${before}% → ${at}%`);
  await h.page.keyboard.press('Alt+ArrowLeft');
  await until(async () => (await pct()) <= before, 5000);
  await wait(400);
  const backAt = await L(() => { const f = document.querySelector('.editor-host.active foliate-view'); return `${f?.lastLocation?.section?.current}:${f?.renderer?.page}`; });
  r.note('…and Back (Alt+Left) returns to the page the link was on, though it was clicked a moment after opening', (await pct()) === before && backAt === '0:1', `${await st()} (chapter:page ${backAt})`);

  // Every page of a book is a place that can be come back to exactly (Back, a pin, opening
  // again): gone away from (End), then back to the place noted.
  await open('walk.epub');
  await key('Home');
  const pageNow = () => L(() => { const f = document.querySelector('.editor-host.active foliate-view'); return `${f?.lastLocation?.section?.current}:${f?.renderer?.page}`; });
  const placeNow = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active()).here());
  const strayed = [];
  let walked = 0;
  for (; walked < 12; walked++) {
    const was = await pageNow();
    const noted = await placeNow();
    await key('End', 1, 300);
    await L((at) => window.__lampnote.places.richViewOf(window.__lampnote.active()).reveal(at), noted);
    await wait(450);
    if ((await pageNow()) !== was) strayed.push(`${was} → ${await pageNow()}`);
    const p = await pct();
    await key('PageDown', 1, 300);
    if (p >= 100) break;
  }
  r.note('every page of a book comes back exactly when its place is gone to (not the page after it)', strayed.length === 0 && walked >= 3, `${walked + 1} pages; strayed: ${strayed}`);

  await open('marks.epub');
  await wait(600);
  const side = await sideText();
  r.note('chapter titles with & and marks of HTML in them are shown as plain text in the Outline', /Tom & Jerry <b>bold<\/b>/.test(side) && !(await L(() => !!document.querySelector('.side b, .sidebar b'))), side.slice(0, 120));
  r.note('…and two chapters of the same name are both listed', (side.match(/Same name/g) ?? []).length === 2, (side.match(/Same name/g) ?? []).length);

  await open('rtl.epub');
  const start = await pct();
  await key('PageDown', 3);
  const forward = await pct();
  r.note('a book read from right to left: Page Down still goes on through the book', forward > start, `${start}% → ${forward}%`);
  await key('ArrowLeft', 2);
  const left = await pct();
  await key('ArrowRight', 2);
  const right = await pct();
  r.note('…Left arrow turns to the next page (as its pages lie) and Right arrow back', left > forward && right < left, `${forward}% → ${left}% → ${right}%`);
  const dir = await L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    const d = v?.renderer?.getContents?.()?.[0]?.doc;
    return d ? d.defaultView.getComputedStyle(d.querySelector('p')).direction : null;
  });
  r.note('…and its text runs from right to left', dir === 'rtl', dir);

  await open('book.fb2');
  r.note('an FB2 book opens, with its sections as contents', /^\d+%/.test(await st()) && /Section 1/.test(await sideText()) && /Section 3/.test(await sideText()), (await sideText()).slice(0, 80));
  // Find: a word that is nowhere, then one that is in section 2, then odd things.
  await h.page.keyboard.press('Control+f');
  await until(() => L(() => document.activeElement?.classList.contains('find-input')), 3000);
  const findCount = () => L(() => document.querySelector('.find-bar .find-count')?.textContent ?? '');
  await h.page.keyboard.type('qqzzxx');
  await h.page.keyboard.press('Enter');
  await until(async () => /no|0/i.test(await findCount()), 8000);
  const none = await findCount();
  const placeBefore = await pct();
  r.note('Find for a word that is nowhere in the book says so, and the page stays', /no match|not found|0 /i.test(none) && (await pct()) === placeBefore, none);
  await h.page.keyboard.press('Control+a');
  await h.page.keyboard.type('zebracorn');
  await h.page.keyboard.press('Enter');
  await until(async () => /1/.test(await findCount()) && (await frames()).some((f) => /zebracorn/.test(f.text)), 8000);
  r.note('Find for a word that is once in the book goes to it (in section 2)', /1/.test(await findCount()) && (await frames()).some((f) => /zebracorn/.test(f.text)), `${await findCount()}; ${await st()}`);
  const errorsBefore = h.errors.length;
  for (const odd of ['(.*', '[', '\\', '*', '   ', 'a'.repeat(600)]) {
    await h.page.keyboard.press('Control+a');
    await h.page.keyboard.type(odd, { delay: 0 });
    await h.page.keyboard.press('Enter');
    await wait(350);
  }
  r.note('odd things typed into Find (brackets, a backslash, a star, spaces, 600 letters) break nothing', (await alive()) && h.errors.length === errorsBefore, h.errors.slice(errorsBefore, errorsBefore + 2));
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('Esc closes Find', !(await L(() => !!document.querySelector('.find-bar')?.offsetParent)));

  // Copying: Ctrl+A then Ctrl+C in the page copies the book's words, not the window's.
  await open('linked.epub');
  await h.app.evaluate(({ clipboard }) => clipboard.writeText('untouched'));
  const para = await L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    for (const { doc } of v?.renderer?.getContents?.() ?? []) {
      const a = doc.getElementById('first');
      if (!a) continue;
      const f = doc.defaultView.frameElement.getBoundingClientRect();
      const b = a.getBoundingClientRect();
      return { x: f.left + b.left + 8, y: f.top + b.top + b.height / 2 };
    }
    return null;
  });
  if (para) await h.page.mouse.click(para.x, para.y, { clickCount: 2 });
  await wait(300);
  await h.page.keyboard.press('Control+c');
  await wait(400);
  const word = await h.app.evaluate(({ clipboard }) => clipboard.readText());
  r.note('a word double-clicked in a book, then Ctrl+C: the word is copied', /^(The|start)\s?$/.test(word), JSON.stringify(word));
  await h.page.keyboard.press('Control+a');
  await wait(200);
  await h.page.keyboard.press('Control+c');
  await wait(400);
  const all = await h.app.evaluate(({ clipboard }) => clipboard.readText());
  r.note("Ctrl+A then Ctrl+C in a book copies the chapter's words, none of the window's own", /The start\./.test(all) && /Chapter 1, paragraph 10/.test(all) && !/Outline|Files|Themes/.test(all), `${all.length} characters: ${JSON.stringify(all.slice(0, 50))}`);

  // The window made narrow and wide again while reading: the words at the top of the page stay
  // on screen (a narrow page may start a few lines earlier, with them further down). (The
  // percentage is how far the END of the page shown is, so a narrow page says less; only the
  // words tell whether the place was kept. The window is un-maximized first: a maximized
  // window on a screen ignores a new size, and the check then tested nothing.)
  await open('empty.epub');
  await key('PageDown', 4);
  const shown = () => L(() => (document.querySelector('.editor-host.active foliate-view')?.lastLocation?.range?.toString() ?? '').replace(/\s+/g, ' ').trim());
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
  await wait(1200);
  const here = await pct();
  const words = await shown();
  const size = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(620, 520));
  await wait(1200);
  const narrowSize = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  const narrowWords = await shown();
  const narrow = await pct();
  await h.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setSize(s[0], s[1]), size);
  await wait(1200);
  const wideWords = await shown();
  const wide = await pct();
  r.note('the window made narrow and wide again: the same words stay on screen', !!words && narrowSize[0] < size[0] && narrowWords.includes(words.slice(0, 30)) && wideWords.startsWith(words.slice(0, 30)) && Math.abs(wide - here) <= 3, `${JSON.stringify(words.slice(0, 40))} at ${here}% → ${narrowSize.join("x")} ${JSON.stringify(narrowWords.slice(0, 40))} ${narrow}% → ${JSON.stringify(wideWords.slice(0, 40))} ${wide}%`);

  // Text size at its ends.
  const fontSize = () => L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    const d = v?.renderer?.getContents?.()?.[0]?.doc;
    return d ? parseFloat(d.defaultView.getComputedStyle(d.querySelector('p') ?? d.body).fontSize) : 0;
  });
  const bar = (label) => L((label) => { const b = [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === label || (b.title || '').startsWith(label)); b?.click(); return !!b; }, label);
  for (let i = 0; i < 30; i++) await bar('A−') || (await bar('Smaller'));
  await wait(600);
  const smallest = await fontSize();
  for (let i = 0; i < 60; i++) await bar('A+') || (await bar('Larger'));
  await wait(800);
  const largest = await fontSize();
  r.note('text size pressed smaller 30 times and larger 60 times stops at sensible ends (readable, and not a letter a page)', smallest >= 8 && largest <= 60 && largest > smallest, `${smallest}px … ${largest}px`);
  r.note('…and the book is still drawn', (await frames()).some((f) => /Chapter \d+, paragraph/.test(f.text)) && !(await problem()));
  await L(() => window.__lampnote.setSetting('bookTextSize', 100));

  // ================= comics
  await open('numbered.cbz');
  const order = [];
  for (let i = 0; i < 4; i++) {
    order.push((await pageWidth())[0]);
    await key('ArrowRight', 1, 350);
  }
  r.note('comic pages named 1, 2, 3, 10 are read in that order (not 1, 10, 2, 3)', order.join() === '101,102,103,110', order);

  await open('junk.cbz');
  r.note('files in the archive that are not pages (Thumbs.db, notes, __MACOSX, ComicInfo.xml) are not counted as pages', /^Page 1 of 2$/.test(await st()), await st());
  await key('ArrowRight', 1, 350);
  r.note('…and the second page is the second picture', (await pageWidth())[0] === 202, await pageWidth());

  await open('folders.cbz');
  const inFolders = [];
  for (let i = 0; i < 3; i++) {
    inFolders.push((await pageWidth())[0]);
    await key('ArrowRight', 1, 350);
  }
  r.note('pages kept in folders inside the archive are read folder by folder (vol1 then vol2)', inFolders.join() === '211,212,221', inFolders);

  await open('one.cbz');
  await key('ArrowRight', 2);
  await key('End');
  await key('ArrowLeft', 2);
  r.note('a comic of one page: the arrows and End stay on it', /^Page 1 of 1$/.test(await st()) && (await pageWidth())[0] === 300 && h.errors.length === 0, await st());
  await L(() => window.__lampnote.setSetting('comicSpread', 'two'));
  await wait(700);
  r.note('…in two-page mode too', /^Page 1 of 1$/.test(await st()) && !(await problem()), await st());

  await open('shapes.cbz');
  const fits = [];
  for (let i = 0; i < 4; i++) {
    await wait(300);
    fits.push(
      await L(() => {
        const stage = document.querySelector('.editor-host.active .book-stage').getBoundingClientRect();
        const v = document.querySelector('.editor-host.active foliate-view');
        let ok = true;
        let n = 0;
        for (const { doc } of v?.renderer?.getContents?.() ?? []) {
          const f = doc.defaultView.frameElement.getBoundingClientRect();
          if (f.width < 2) continue;
          n++;
          if (f.left < stage.left - 2 || f.right > stage.right + 2 || f.top < stage.top - 2 || f.bottom > stage.bottom + 2) ok = false;
        }
        return n > 0 && ok;
      }),
    );
    await key('ArrowRight', 1, 350);
  }
  r.note('pages of different shapes (tall, wide, narrow, square) are each fitted inside the window, two at a time', fits.every(Boolean), fits);
  await L(() => window.__lampnote.setSetting('comicSpread', 'one'));
  await wait(500);

  await open('damaged.cbz');
  const errorsAt = h.errors.length;
  const dw = [];
  for (let i = 0; i < 3; i++) {
    dw.push((await pageWidth())[0] ?? 0);
    await key('ArrowRight', 1, 400);
  }
  r.note('a comic with one damaged page among good ones: the good pages before and after it are shown', dw[0] === 231 && dw[2] === 233 && (await alive()), `${dw}; ${await st()}`);
  r.note('info: errors while showing the damaged page', null, h.errors.slice(errorsAt, errorsAt + 2));
  h.errors.length = errorsAt;

  // JPEG pages (made from the PNGs by the shell's own picture code).
  const jpgs = await h.app.evaluate(({ nativeImage }, list) => list.map((b64) => nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).toJPEG(80).toString('base64')), [png(241, 300), png(242, 300)].map((b) => b.toString('base64')));
  fs.writeFileSync(F('jpeg.cbz'), zip({ 'a.jpg': Buffer.from(jpgs[0], 'base64'), 'b.JPEG': Buffer.from(jpgs[1], 'base64') }));
  fs.writeFileSync(F('kinds/photo.jpg'), Buffer.from(jpgs[0], 'base64'));
  fs.writeFileSync(F('kinds/really-jpeg.png'), Buffer.from(jpgs[1], 'base64'));
  await open('jpeg.cbz');
  r.note('a comic of JPEG pages (one named .JPEG) shows both', /^Page 1 of 2$/.test(await st()) && (await pageWidth())[0] === 241, `${await st()} ${await pageWidth()}`);

  // ================= pictures
  const count = () => L(() => document.querySelector('.editor-host.active .pic-count')?.textContent ?? '');
  const t0 = Date.now();
  await h.open('kinds/large.png');
  const large = await until(async () => /6,000 × 4,000/.test(await st()), 20000);
  r.note('a very large picture (6,000 × 4,000) is shown, fitted to the window, in under 8 s', large >= 0 && Date.now() - t0 < 8000 && /fit/.test(await st()), `${Date.now() - t0} ms; ${await st()}`);
  await focusStage();
  await key('1', 1, 500);
  r.note('…1 shows it at its actual size, and the window keeps answering', /100%/.test(await st()) && (await alive()), await st());
  for (let i = 0; i < 40; i++) await h.page.keyboard.press('+');
  await wait(500);
  const most = Number(/· ([\d,]+)%/.exec(await st())?.[1].replace(/,/g, '') ?? 0);
  for (let i = 0; i < 80; i++) await h.page.keyboard.press('-');
  await wait(500);
  const least = Number(/· ([\d,]+)%/.exec(await st())?.[1].replace(/,/g, '') ?? 0);
  r.note('+ pressed 40 times and − 80 times stop at their ends (the window keeps answering)', most > 100 && most <= 3200 && least >= 1 && least < 100 && (await alive()), `${most}% … ${least}%`);
  await key('0');

  await h.open('kinds/dot.png');
  await until(async () => /1 × 1/.test(await st()), 6000);
  r.note('a picture of one dot opens, and says its size', /^1 × 1/.test(await st()), await st());
  for (const [name, want] of [['kinds/photo.jpg', /241 × 300/], ['kinds/plain.bmp', /64 × 48/], ['kinds/dot.gif', /1 × 1/], ['kinds/really-jpeg.png', /242 × 300/]]) {
    await h.open(name);
    await until(async () => want.test(await st()), 6000);
    r.note(`${name.split('/')[1]} is shown${name.includes('really') ? ' (a JPEG named .png: shown all the same)' : ''}`, want.test(await st()), (await st()) || (await L(() => document.querySelector('.editor-host.active .tv-status')?.textContent)));
  }

  // A picture taken away, and one added, beside the one shown.
  await h.open('pics/b.png');
  await until(async () => (await count()) === '2 of 3', 6000);
  fs.rmSync(F('pics/c.png'));
  fs.writeFileSync(F('pics/d.png'), png(260, 260, [10, 10, 10], 4));
  fs.writeFileSync(F('pics/e.png'), png(270, 270, [10, 10, 10], 5));
  await wait(900);
  await focusStage();
  await key('ArrowRight', 1, 700);
  r.note('the next picture was deleted by another program, and two were added: Right arrow goes to the next one that is there', (await title()) === 'd.png' && /260 × 260/.test(await st()), `${await title()}: ${await st()}`);
  r.note('…and the count is of the pictures that are there now', (await count()) === '3 of 4', await count());
  await key('ArrowRight', 2, 600);
  r.note('…round past the last to the first', (await title()) === 'a.png', await title());

  // Turning a picture changes nothing in its file.
  const aBytes = fs.readFileSync(F('pics/a.png'));
  await key('r', 3);
  await wait(300);
  r.note('turning a picture (R) changes the view only: its file is as it was, the tab not changed', fs.readFileSync(F('pics/a.png')).equals(aBytes) && !(await L(() => window.__lampnote.active().dirty)));

  r.note('the window answers after all of this', await alive());
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(400);
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
