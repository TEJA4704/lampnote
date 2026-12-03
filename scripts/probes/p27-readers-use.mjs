// Probe: reading books, comics and pictures as a person does. Keys and the wheel inside a book's
// pages, find through the whole book, the contents, the map, the theme's colours in the pages,
// text size and one long page, pins, the trail with Back and Forward, a marker pen, the AI chat
// with a selected passage (only that passage is sent), files changed on disk while open,
// pictures next and previous in their folder, comics one or two pages at a time, the commands
// that write being away, and everything where it was after a restart.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { cbz, epub, pdf, png, prose } from '../lib/readerFixtures.mjs';

const r = report('reading books, comics and pictures');

// A stand-in AI service on this computer (OpenAI's form): it keeps what it is sent.
const sent = [];
const ai = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'test-model' }] }));
    }
    sent.push(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'A fox and a dog.' } }] })}\n\ndata: [DONE]\n\n`);
  });
});
await new Promise((ok) => ai.listen(0, '127.0.0.1', ok));
const AI = `http://127.0.0.1:${ai.address().port}`;

const CHAPTERS = 40;
const book = epub({ title: 'The Long Book', chapters: Array.from({ length: CHAPTERS }, (_, i) => ({ title: `Chapter ${i + 1}`, body: prose(i + 1, 50) })) });
const story = (title, n) => epub({ title, chapters: Array.from({ length: n }, (_, i) => ({ title: `Part ${i + 1}`, body: prose(i + 1, 12) })) });
const comic = cbz([1, 2, 3, 4, 5, 6].map((k) => png(240, 360, [60 + k * 25, 120, 200 - k * 20], k)));
const files = {
  'note.md': '# Notes\n\nA note beside the reading.\n',
  'long.epub': book,
  'story.epub': story('First Edition', 3),
  'doc.pdf': pdf({ pages: [['Page one'], ['Page two'], ['Page three']] }),
  'comic.cbz': comic,
  'pics/a.png': png(300, 200, [200, 60, 60], 1),
  'pics/b.png': png(200, 300, [60, 200, 60], 2),
  'pics/c.png': png(320, 320, [60, 60, 200], 3),
  'pics/readme.txt': 'not a picture\n',
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-use-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-use-work-'));
const settings = { autosave: false, sidebar: true, sidebarTab: 'outline', aiProvider: 'custom', aiCustomUrl: AI, aiModel: 'test-model', aiContext: 'document' };
let h = await launch({ files, open: 'note.md', scale: 1.25, userData, work, settings, keep: true });
const L = (fn, a) => h.page.evaluate(fn, a);
const alive = async (ms = 15000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
const here = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.here?.() ?? null);
const pct = async () => Number(/^(\d+)%/.exec(await st())?.[1] ?? -1);
const title = () => L(() => window.__lampnote.active()?.title);
async function until(fn, limit) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return Date.now() - t0;
    if (Date.now() - t0 > limit) return -1;
    await wait(80);
  }
}
const ready = () => until(async () => { const s = await st(); return !!s && s !== 'Opening…'; }, 15000);
const stage = () => L(() => document.querySelector('.editor-host.active .book-stage, .editor-host.active .pdf-container, .editor-host.active .pic-scroller')?.focus());
/** What each of the book's page frames shows: its text colour and size, its selection, its lit pens. (No code is passed in: the app forbids running text as code.) */
const frameInfo = () =>
  L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    return (v?.renderer?.getContents?.() ?? []).map(({ doc }) => ({
      color: doc.defaultView.getComputedStyle(doc.body).color,
      size: doc.defaultView.getComputedStyle(doc.documentElement).fontSize,
      selection: doc.getSelection()?.toString().trim() ?? '',
      pens: [...(doc.defaultView.CSS.highlights?.keys() ?? [])].filter((k) => k.startsWith('pen-')).length,
    }));
  });
/** A paragraph inside the book's page that can be seen, as a place on the screen. */
const visibleParagraph = () =>
  L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    const box = document.querySelector('.editor-host.active .book-stage').getBoundingClientRect();
    for (const { doc } of v?.renderer?.getContents?.() ?? []) {
      const f = doc.defaultView.frameElement.getBoundingClientRect();
      for (const p of doc.querySelectorAll('p')) {
        const b = p.getBoundingClientRect();
        const x = f.left + b.left + 12;
        const y = f.top + b.top + 8;
        if (x > box.left + 20 && x < box.right - 60 && y > box.top + 20 && y < box.bottom - 20) return { x, y, text: p.textContent.slice(0, 40) };
      }
    }
    return null;
  });
const toRgb = (css) => L((c) => { const el = document.createElement('i'); el.style.color = c; document.body.append(el); const v = getComputedStyle(el).color; el.remove(); return v; }, css);

try {
  // ================= a long book
  await h.open('long.epub');
  await ready();
  r.note('a book of 40 chapters opens', /%/.test(await st()), await st());
  await until(async () => (await L(() => document.querySelectorAll('.outline-row').length)) > 0, 4000);
  const outline = await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.outline?.() ?? []);
  r.note('its chapters are its contents, in the Outline panel', outline.length === CHAPTERS && (await L(() => document.querySelectorAll('.outline-row').length)) === CHAPTERS, `${outline.length} chapters, ${await L(() => document.querySelectorAll('.outline-row').length)} rows`);

  // keys on the stage, and inside the page itself
  await stage();
  const p0 = await here();
  await h.page.keyboard.press('ArrowRight');
  await wait(500);
  const p1 = await here();
  r.note('Right arrow turns the page', p1 > p0, `${p0} → ${p1}`);
  await h.page.keyboard.press('ArrowLeft');
  await wait(500);
  r.note('Left arrow turns it back', (await here()) < p1, `${p1} → ${await here()}`);
  const para = await visibleParagraph();
  if (para) {
    await h.page.mouse.click(para.x, para.y);
    await wait(200);
    const q0 = await here();
    await h.page.keyboard.press('PageDown');
    await wait(500);
    r.note('with the keyboard inside the page, Page Down turns the page', (await here()) > q0, `${q0} → ${await here()}`);
    const t0 = await title();
    await h.page.keyboard.press('Control+Tab');
    await wait(500);
    r.note('…and the app\'s own shortcuts still work there (Ctrl+Tab goes to the next tab)', (await title()) !== t0, `${t0} → ${await title()}`);
    await h.open('long.epub');
    await wait(400);
  } else r.note('a paragraph of the book can be seen to click', false);
  const box = await L(() => { const b = document.querySelector('.editor-host.active .book-stage').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await h.page.mouse.move(box.x, box.y);
  const w0 = await here();
  await h.page.mouse.wheel(0, 300);
  await wait(700);
  r.note('the wheel turns pages', (await here()) > w0, `${w0} → ${await here()}`);
  await stage();
  await h.page.keyboard.press('End');
  await wait(900);
  r.note('End goes to the end of the book', (await pct()) >= 97, await st());
  await h.page.keyboard.press('Home');
  await wait(900);
  r.note('Home goes to its start', (await pct()) <= 1, await st());

  // the contents and the map
  const row = await L(() => { const el = document.querySelectorAll('.outline-row')[19]; el?.scrollIntoView({ block: 'center' }); const b = el?.getBoundingClientRect(); return b ? { x: b.left + 30, y: b.top + b.height / 2 } : null; });
  if (row) await h.page.mouse.click(row.x, row.y);
  await wait(1200);
  const bar = await L(() => document.querySelector('.editor-host.active .book-view .tv-bar .tv-status.muted')?.textContent ?? '');
  r.note('a click on "Chapter 20" in the Outline opens chapter 20', /Chapter 20/.test(bar), bar);
  const map = await L(() => { const m = document.querySelector('.editor-host.active .book-view .map-strip').getBoundingClientRect(); return { x: m.left + m.width / 2, y: m.top + m.height * 0.75 }; });
  await h.page.mouse.click(map.x, map.y);
  await wait(1200);
  r.note('a click three quarters down the map goes three quarters into the book', Math.abs((await pct()) - 75) <= 4, await st());

  // the theme's colours, the text size, one long page
  await L(() => { window.__lampnote.setSetting('darkTheme', 'ink'); window.__lampnote.setSetting('appearance', 'dark'); });
  await wait(900);
  let colours = await L(() => getComputedStyle(document.querySelector('.app')).getPropertyValue('--text').trim());
  let inPage = (await frameInfo()).map((f) => f.color);
  r.note('in a dark theme the book\'s text takes the theme\'s colour', inPage.length > 0 && inPage.every((c) => c === inPage[0]) && inPage[0] === (await toRgb(colours)), { theme: colours, page: inPage[0] });
  await L(() => window.__lampnote.setSetting('appearance', 'light'));
  await wait(900);
  colours = await L(() => getComputedStyle(document.querySelector('.app')).getPropertyValue('--text').trim());
  inPage = (await frameInfo()).map((f) => f.color);
  r.note('…and back in a light theme, the light one\'s', inPage[0] === (await toRgb(colours)), { theme: colours, page: inPage[0] });
  const clickBar = async (label) => {
    const p = await L((label) => { const b = [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((x) => x.textContent.trim() === label); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; }, label);
    if (p) await h.page.mouse.click(p.x, p.y);
    await wait(700);
    return !!p;
  };
  const before = await pct();
  await clickBar('A+');
  const size = (await frameInfo()).map((f) => f.size);
  r.note('A+ makes the text larger (in the pages, and remembered)', (await L(() => window.__lampnote.settings.bookTextSize)) === 110, size);
  r.note('…and the reader stays at the same place in the book', Math.abs((await pct()) - before) <= 2, `${before}% → ${await pct()}%`);
  await clickBar('A−');
  await clickBar('Pages');
  r.note('"Pages" switches to one long page', (await L(() => window.__lampnote.settings.bookFlow)) === 'scrolled' && (await L(() => document.querySelector('.editor-host.active foliate-view')?.renderer?.getAttribute('flow'))) === 'scrolled');
  await clickBar('Scroll');
  r.note('…and back to page by page', (await L(() => window.__lampnote.settings.bookFlow)) === 'paginated');

  // find through the whole book
  await stage();
  await h.page.keyboard.press('Control+f');
  await wait(300);
  await h.page.keyboard.type('paragraph 17.');
  await h.page.keyboard.press('Enter');
  await until(async () => /^\d+ of \d+$/.test(await L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? '')), 30000);
  const count = await L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? '');
  r.note('Ctrl+F finds "paragraph 17." in every chapter (40)', /^1 of 40$/.test(count), count);
  const f0 = await here();
  await h.page.keyboard.press('Enter');
  await wait(900);
  r.note('Enter goes to the next one, in the next chapter', /^2 of 40$/.test(await L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? '')) && (await here()) !== f0);
  await h.page.keyboard.press('Escape');
  await wait(300);

  // pins, the trail, Back and Forward
  // (To 30% as a person gets there, by a click on the map: a place reached by a script call alone
  // was never noted as a stop, and only the timing of a fast machine hid that.)
  const map30 = await L(() => { const m = document.querySelector('.editor-host.active .book-view .map-strip').getBoundingClientRect(); return { x: m.left + m.width / 2, y: m.top + m.height * 0.3 }; });
  await h.page.mouse.click(map30.x, map30.y);
  await until(async () => Math.abs((await pct()) - 30) <= 4, 6000);
  await stage();
  await wait(2700);
  await h.run('places.pin');
  await wait(300);
  const pins = await L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.map((p) => p.label));
  r.note('Ctrl+F2 pins the place, named by its chapter', pins.length === 1 && /Chapter \d+/.test(pins[0] ?? ''), pins);
  const at30 = await pct();
  // Turn pages with the keyboard inside the page, then stop: that is a stop on the trail too.
  const para2 = await visibleParagraph();
  if (para2) await h.page.mouse.click(para2.x, para2.y);
  for (let i = 0; i < 25; i++) await h.page.keyboard.press('ArrowRight'), await wait(60);
  await wait(2700);
  const later = await pct();
  await h.page.keyboard.press('Alt+ArrowLeft');
  await wait(1200);
  r.note('Back (Alt+Left), pressed inside the page, returns to the place before', Math.abs((await pct()) - at30) <= 1, `${at30}% → ${later}% → ${await pct()}%`);
  await stage();
  await h.page.keyboard.press('Alt+ArrowRight');
  await wait(1200);
  r.note('Forward (Alt+Right) goes on again', Math.abs((await pct()) - later) <= 1, await st());

  // a marker pen on a word selected in the page
  const para3 = await visibleParagraph();
  if (para3) {
    await h.page.mouse.dblclick(para3.x + 2, para3.y);
    await wait(300);
    const word = (await frameInfo()).map((f) => f.selection).find(Boolean) ?? '';
    await h.page.keyboard.press('Control+Alt+h');
    await wait(700);
    const pens = await L(() => window.__lampnote.places.pens.map((p) => p.word));
    r.note('Ctrl+Alt+H puts a marker pen on the word selected in the page', !!word && pens.includes(word), { word, pens });
    const lit = (await frameInfo()).map((f) => f.pens);
    r.note('…and the word is lit in the page', lit.some((n) => n > 0), lit);
    await h.page.keyboard.press('Control+Alt+h');
    await wait(400);
  } else r.note('a paragraph can be seen for the marker pen', false);

  // the AI chat with a selected passage
  const para4 = await visibleParagraph();
  if (para4) {
    await h.page.mouse.click(para4.x + 2, para4.y, { clickCount: 3 });
    await wait(300);
    const passage = (await frameInfo()).map((f) => f.selection).find(Boolean) ?? '';
    await h.run('ai.panel');
    await wait(700);
    const hint = await L(() => document.querySelector('.side-empty')?.textContent ?? '');
    r.note('the AI chat opens beside a book, and says only the selected passage is sent', /only the passage you select/.test(hint), hint.slice(0, 120));
    await L(() => document.querySelector('textarea[aria-label="Message to the AI helper"]')?.focus());
    await h.page.keyboard.type('What happens here?');
    await h.page.keyboard.press('Enter');
    await until(() => sent.length > 0, 10000);
    await wait(500);
    const body = sent[0] ?? '';
    r.note('…and what it sends is the passage and the question, not the book', !!passage && body.includes(passage.slice(0, 30)) && body.includes('What happens here?') && !body.includes('Chapter 39, paragraph') && body.length < 8000, { passage: passage.slice(0, 50), bytes: body.length });
    r.note('…and the answer is shown', await L(() => /A fox and a dog/.test(document.querySelector('.right-panel, .rightbar, [data-panel="ai"]')?.textContent ?? document.body.textContent)));
  } else r.note('a paragraph can be seen for the AI', false);

  // what writes is away
  await h.open('long.epub');
  await stage();
  const bytesBefore = fs.readFileSync(path.join(work, 'long.epub'));
  await h.page.keyboard.type('xyz');
  await h.page.keyboard.press('Control+s');
  await wait(400);
  await h.run('file.saveAs');
  await wait(500);
  r.note('typing, Ctrl+S and Save As do nothing to a book (no dialog, no change)', (await h.asked()).length === 0 && !(await L(() => window.__lampnote.active().dirty)) && Buffer.compare(bytesBefore, fs.readFileSync(path.join(work, 'long.epub'))) === 0);

  // ================= files changed on disk while open
  await h.open('story.epub');
  await ready();
  const bt0 = await L(() => document.querySelector('.editor-host.active .book-title')?.textContent);
  fs.writeFileSync(path.join(work, 'story.epub'), story('Second Edition', 5));
  const re = await until(async () => /Second Edition/.test(await L(() => document.querySelector('.editor-host.active .book-title')?.textContent ?? '')), 8000);
  r.note('a book written again on disk is read again by itself', re >= 0, `${bt0} → ${await L(() => document.querySelector('.editor-host.active .book-title')?.textContent)}`);
  await h.open('doc.pdf');
  await ready();
  r.note('a PDF of 3 pages', /of 3/.test(await st()), await st());
  fs.writeFileSync(path.join(work, 'doc.pdf'), pdf({ pages: [['One'], ['Two'], ['Three'], ['Four'], ['Five']] }));
  const rp = await until(async () => /of 5/.test(await st()), 8000);
  r.note('…written again with 5 pages, shows 5', rp >= 0, await st());
  fs.writeFileSync(path.join(work, 'doc.pdf'), 'now broken');
  await until(async () => !!(await L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])'))), 8000);
  r.note('…and written again broken, it says so (and shows no stale pages)', !!(await L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])'))) && (await L(() => document.querySelectorAll('.editor-host.active .pdfViewer .page').length)) === 0);
  fs.writeFileSync(path.join(work, 'doc.pdf'), pdf({ pages: [['Back again'], ['Two']] }));
  const rb = await until(async () => /of 2/.test(await st()), 8000);
  r.note('…and when it is mended, it is read again', rb >= 0, await st());

  // ================= pictures, next and previous in their folder
  await h.open(path.join(work, 'pics', 'b.png'));
  await ready();
  r.note('a picture opens as a picture', /200 × 300/.test(await st()), await st());
  await until(async () => !!(await L(() => document.querySelector('.editor-host.active .pic-count')?.textContent)), 4000);
  r.note('…and knows its place among the pictures of its folder', (await L(() => document.querySelector('.editor-host.active .pic-count')?.textContent)) === '2 of 3');
  const tabs0 = await L(() => window.__lampnote.docs.length);
  await stage();
  await h.page.keyboard.press('ArrowRight');
  // While c.png is read, the status may be empty, never b.png's size under c.png's name.
  let stale = '';
  await until(async () => {
    const [t, s] = [await title(), await st()];
    if (t === 'c.png' && /200 × 300/.test(s)) stale = s;
    return t === 'c.png' && /320 × 320/.test(s);
  }, 4000);
  r.note('Right arrow shows the next picture, in the same tab', (await title()) === 'c.png' && (await L(() => window.__lampnote.docs.length)) === tabs0 && /320 × 320/.test(await st()), `${await title()} ${await st()}`);
  r.note('…and never shows the size of the picture before under its name', !stale, stale || 'no stale size seen');
  await h.page.keyboard.press('ArrowRight');
  await until(async () => (await title()) === 'a.png', 4000);
  r.note('…past the last one, it comes round to the first (the .txt is not a picture)', (await title()) === 'a.png', await title());
  await h.page.keyboard.press('r');
  await wait(300);
  r.note('R turns it a quarter', /turned 90°/.test(await st()), await st());
  await h.page.keyboard.press('1');
  await wait(300);
  r.note('1 shows it at its actual size', /· 100%/.test(await st()), await st());
  await h.page.keyboard.press('0');
  await wait(300);
  r.note('0 fits it to the window again', /fit/.test(await st()), await st());
  fs.writeFileSync(path.join(work, 'pics', 'a.png'), png(640, 480, [10, 10, 10], 4));
  const rpic = await until(async () => /640 × 480/.test(await st()), 8000);
  r.note('a picture changed on disk is shown again', rpic >= 0, await st());

  // ================= a comic
  await h.open('comic.cbz');
  await ready();
  r.note('a comic opens at its first page', /Page 1 of 6/.test(await st()), await st());
  await stage();
  await h.page.keyboard.press('ArrowRight');
  await wait(500);
  r.note('Right arrow shows the next page', /Page 2 of 6/.test(await st()), await st());
  await h.page.keyboard.press('End');
  await wait(600);
  r.note('End shows the last page', /Page 6 of 6/.test(await st()), await st());
  await clickBar('One page');
  await ready();
  await wait(600);
  r.note('"One page" switches to two pages side by side (and is remembered)', (await L(() => window.__lampnote.settings.comicSpread)) === 'two' && !!(await L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].some((b) => b.textContent.trim() === 'Two pages'))));
  r.note('…at the same page', /Page [56] of 6/.test(await st()), await st());
  await clickBar('Two pages');
  await ready();

  // the last place in the long book, for the restart
  await h.open('long.epub');
  await ready();
  const map60 = await L(() => { const m = document.querySelector('.editor-host.active .book-view .map-strip').getBoundingClientRect(); return { x: m.left + m.width / 2, y: m.top + m.height * 0.6 }; });
  await h.page.mouse.click(map60.x, map60.y);
  await wait(900);
  r.note('info: the long book is left at', null, await st());
  fs.writeFileSync(path.join(userData, 'probe-left-at.txt'), String(await pct()));
  r.note('the window answers after all of this', await alive());
  const errs = h.errors.filter((e) => !/Content Security Policy|frame is sandboxed/.test(e));
  r.note('no errors in the page', errs.length === 0, errs.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  // Closed as a person closes it (File → Quit), straight after the last move: the place must be kept.
  await Promise.race([h.run('app.requestClose').catch(() => {}), wait(5000)]);
  await wait(1500);
  await h.close();
}

// ================= after a restart: the same tabs, the same places, the pin
h = await launch({ files: {}, scale: 1.25, userData, work, settings, keep: true });
try {
  await wait(2500);
  const open = await L(() => window.__lampnote.docs.map((d) => d.title));
  r.note('after a restart the reading tabs are open again', ['long.epub', 'comic.cbz', 'doc.pdf'].every((t) => open.includes(t)), open);
  await h.open('long.epub');
  await ready();
  await wait(1200);
  // (Where the map click left it: about 60%, a few points either way with other fonts.)
  const leftAt = Number(fs.readFileSync(path.join(userData, 'probe-left-at.txt'), 'utf8'));
  r.note(`the long book opens where it was left (${leftAt}%), though the app was closed a second after the last move`, Math.abs(leftAt - 60) <= 6 && Math.abs((await pct()) - leftAt) <= 1, await st());
  r.note('…and its pin is still there', (await L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.length)) === 1);
  const changed = ['long.epub', 'comic.cbz', 'pics/b.png', 'pics/c.png'].filter((n) => Buffer.compare(fs.readFileSync(path.join(work, n)), files[n]) !== 0);
  r.note('no book, comic or picture was ever written by the app', changed.length === 0, changed);
  const errs = h.errors.filter((e) => !/Content Security Policy|frame is sandboxed/.test(e));
  r.note('no errors after the restart', errs.length === 0, errs.slice(0, 3));
} catch (err) {
  r.note('the restart part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
  ai.close();
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
