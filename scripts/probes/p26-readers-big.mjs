// Probe: a real book of 2,288 pages (the owner's "Think in Patterns", 63.5 MB), in the PDF view.
// A copy is read; the original is never touched. Set LAMPNOTE_BIG_PDF to use another large PDF.
// Opening, going to a page, the contents, find through every page, zoom, selecting and copying,
// the trail with Back, a pin, and opening again after a restart where it was left. Time and
// memory are measured, as a person would feel them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, report, wait } from '../lib/launch.mjs';

const r = report('a 2,288-page PDF');
// The owner keeps the book in a folder beside this repository's.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = process.env.LAMPNOTE_BIG_PDF ?? path.join(repo, '..', 'handbooks', 'books', 'dsa-interview-bundle', 'out', 'dsa-interview-bundle.pdf');
if (!fs.existsSync(SOURCE)) {
  r.note(`info: the large PDF is not on this computer (${SOURCE}); nothing to measure`, null);
  r.done();
  process.exit(0);
}
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-big-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-big-work-'));
const NAME = 'big.pdf';
fs.copyFileSync(SOURCE, path.join(work, NAME));
const before = fs.statSync(path.join(work, NAME));
const settings = { autosave: false, sidebar: true, sidebarTab: 'outline', pdfEngine: 'pdfjs' };

let h = await launch({ files: { 'note.md': '# Notes\n' }, open: 'note.md', scale: 1.25, userData, work, settings, keep: true });
const L = (fn, a) => h.page.evaluate(fn, a);
const alive = async (ms = 15000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
const pageNow = async () => Number((/Page ([\d,]+)/.exec(await st())?.[1] ?? '0').replace(/,/g, ''));
const drawn = (n) => L((n) => !!document.querySelector(`.editor-host.active .page[data-page-number="${n}"] canvas`), n);
async function until(fn, limit) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return Date.now() - t0;
    if (Date.now() - t0 > limit) return -1;
    await wait(60);
  }
}
const toContainer = () => L(() => document.querySelector('.editor-host.active .pdf-container')?.focus());
const memoryMB = async () => Math.round((await h.app.evaluate(({ app }) => app.getAppMetrics().reduce((s, m) => s + (m.memory?.workingSetSize ?? 0), 0))) / 1024);
async function goByBox(n) {
  await L(() => { const b = document.querySelector('.editor-host.active .pdf-page'); b.focus(); b.select(); });
  await h.page.keyboard.type(String(n));
  await h.page.keyboard.press('Enter');
}

try {
  const mem0 = await memoryMB();
  // ---------------- opening
  const t0 = Date.now();
  await L((f) => window.__lampnote.openFile(f), h.file(NAME));
  const first = await until(() => drawn(1), 20000);
  r.note(`the first page is drawn quickly (under 4 s; Sumatra takes about 1 s)`, first >= 0 && Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
  await until(async () => /of 2,288|of [\d,]{5}/.test(await st()), 10000);
  const status = await st();
  r.note('it knows every page', /of 2,288/.test(status) || /of [\d,]{5}/.test(status), status);

  // ---------------- going to a page
  await toContainer();
  await h.page.keyboard.press('Control+g');
  await wait(200);
  r.note('Ctrl+G puts the keyboard in the page box', await L(() => document.activeElement?.classList.contains('pdf-page')));
  await h.page.keyboard.press('Escape');
  const g0 = Date.now();
  await goByBox(1500);
  const to1500 = await until(() => drawn(1500), 10000);
  r.note('page 1500, typed in the page box, is drawn within 2 s', to1500 >= 0 && Date.now() - g0 < 2000, `${Date.now() - g0} ms`);
  r.note('…and the status says so', (await pageNow()) === 1500, await st());
  await toContainer();
  await h.page.keyboard.press('End');
  await until(async () => (await pageNow()) > 2200, 8000);
  r.note('End goes to the last page', (await pageNow()) > 2200, await st());
  await h.page.keyboard.press('Home');
  await until(async () => (await pageNow()) === 1, 8000);
  r.note('Home goes to the first page', (await pageNow()) === 1, await st());

  // ---------------- the contents (the Outline panel)
  const outline = await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.outline?.() ?? []);
  r.note('its contents are read, each entry with its page', outline.length > 100, `${outline.length} entries`);
  const rows = await L(() => document.querySelectorAll('.outline-row').length);
  r.note('…and listed in the Outline panel', rows > 100, rows);
  const pick = Math.min(outline.length - 1, 40);
  const target = Math.floor(outline[pick].at / 1000) + 1;
  const row = await L((i) => { const el = document.querySelectorAll('.outline-row')[i]; el?.scrollIntoView({ block: 'center' }); const b = el?.getBoundingClientRect(); return b ? { x: b.left + 30, y: b.top + b.height / 2, text: el.textContent } : null; }, pick);
  if (row) {
    await h.page.mouse.click(row.x, row.y);
    await until(async () => (await pageNow()) === target, 6000);
  }
  r.note(`a click on "${(row?.text ?? '').trim().slice(0, 40)}" in the Outline goes to its page (${target})`, (await pageNow()) === target, await st());

  // ---------------- find through all the pages
  await toContainer();
  await h.page.keyboard.press('Control+f');
  await wait(300);
  r.note('Ctrl+F opens the find bar', await L(() => document.activeElement?.classList.contains('find-input')));
  const f0 = Date.now();
  await h.page.keyboard.type('binary search');
  await h.page.keyboard.press('Enter');
  const findDone = await until(async () => { const c = await L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? ''); return /^\d[\d,]* of [\d,]+$/.test(c) || c === 'Not found'; }, 90000);
  const count = await L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? '');
  const total = Number((/of ([\d,]+)/.exec(count)?.[1] ?? '0').replace(/,/g, ''));
  r.note('find counts "binary search" through all 2,288 pages (within 60 s)', findDone >= 0 && total > 50 && Date.now() - f0 < 60000, `${count} in ${Date.now() - f0} ms`);
  const pAt1 = await pageNow();
  await h.page.keyboard.press('Enter');
  await wait(900);
  const c2 = await L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? '');
  r.note('Enter goes to the next one', /^2 of/.test(c2), `${c2}, page ${pAt1} → ${await pageNow()}`);
  r.note('…and the match is lit on the page', await L(() => !!document.querySelector('.editor-host.active .textLayer .highlight')));
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('Esc closes the find bar', await L(() => document.querySelector('.editor-host.active .find-bar')?.hidden === true));
  r.note('the window answers after a search through every page', await alive());

  // ---------------- zoom
  const z0 = await st();
  const box = await L(() => { const b = document.querySelector('.editor-host.active .pdf-container').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await h.page.mouse.move(box.x, box.y);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, -240);
  await wait(150);
  await h.page.mouse.wheel(0, -240);
  await h.page.keyboard.up('Control');
  await wait(600);
  const z1 = await st();
  const pct = (s) => Number(/(\d+)%/.exec(s)?.[1] ?? 0);
  r.note('Ctrl + wheel over the pages zooms them (not the whole window)', pct(z1) > pct(z0) && (await L(() => window.__lampnote.settings.zoom)) === 100, `${pct(z0)}% → ${pct(z1)}%`);
  await toContainer();
  await h.page.keyboard.press('Control+0');
  await wait(500);
  r.note('Ctrl+0 fits the width again', pct(await st()) !== pct(z1), await st());

  // ---------------- selecting and copying text
  await goByBox(1200);
  await until(() => drawn(1200), 8000);
  await wait(1200);
  const word = await L(() => {
    const page = document.querySelector('.editor-host.active .page[data-page-number="1200"]');
    const c = document.querySelector('.editor-host.active .pdf-container').getBoundingClientRect();
    for (const s of page?.querySelectorAll('.textLayer span') ?? []) {
      const b = s.getBoundingClientRect();
      if (/^[A-Za-z]{5,}/.test(s.textContent) && b.top > c.top + 40 && b.bottom < c.bottom - 40 && b.width > 30) return { x: b.left + 6, y: b.top + b.height / 2, text: s.textContent };
    }
    return null;
  });
  if (word) {
    await h.page.mouse.dblclick(word.x, word.y);
    await wait(300);
    const sel = await L(() => getSelection().toString().trim());
    r.note('a double-click selects a word of the page', sel.length >= 3 && word.text.includes(sel.split(/\s/)[0]), `${JSON.stringify(sel)} in ${JSON.stringify(word.text.slice(0, 40))}`);
    await h.app.evaluate(({ clipboard }) => clipboard.writeText(''));
    await h.page.keyboard.press('Control+c');
    await wait(300);
    const copied = await h.app.evaluate(({ clipboard }) => clipboard.readText());
    r.note('…and Ctrl+C copies it', copied.trim().length >= 3 && sel.startsWith(copied.trim().slice(0, 3)), JSON.stringify(copied.slice(0, 40)));
  } else r.note('a word can be found on page 1200 to select', false);

  // ---------------- scrolling hard
  await toContainer();
  const s0 = Date.now();
  for (let i = 0; i < 60; i++) await h.page.keyboard.press('PageDown');
  r.note('sixty Page Downs in a row: the window keeps answering', (await alive(8000)) && Date.now() - s0 < 15000, `${Date.now() - s0} ms`);
  const after = await pageNow();
  await wait(1500);
  r.note('…and the page it stops on is drawn', await drawn(after), `page ${after}`);

  // ---------------- the trail, Back, a pin
  await goByBox(1500);
  await until(() => drawn(1500), 8000);
  await toContainer();
  await wait(2600); // a stop
  await h.run('places.pin');
  await wait(300);
  const pins = await L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.map((p) => p.label ?? p.at));
  r.note('Ctrl+F2 pins the page', pins.length === 1, pins);
  await goByBox(10);
  await until(() => drawn(10), 8000);
  await toContainer();
  await wait(2600);
  await h.page.keyboard.press('Alt+ArrowLeft');
  await until(async () => (await pageNow()) === 1500, 6000);
  r.note('Back (Alt+Left) returns to page 1500', (await pageNow()) === 1500, await st());
  await h.page.keyboard.press('Alt+ArrowRight');
  await until(async () => (await pageNow()) === 10, 6000);
  r.note('Forward (Alt+Right) goes to page 10 again', (await pageNow()) === 10, await st());
  const trail = await L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).trail.length);
  r.note('the places stopped at are on the trail', trail >= 2, trail);
  // The last place, for the restart.
  await goByBox(1777);
  await until(() => drawn(1777), 8000);
  await toContainer();
  await wait(2600);

  const mem = await memoryMB();
  r.note(`memory stays reasonable after all of this (under 2.5 GB for the whole app)`, mem < 2500, `${mem0} MB at the start, ${mem} MB now`);
  const errs = h.errors.filter((e) => !/Content Security Policy/.test(e));
  r.note('no errors in the page', errs.length === 0, errs.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
}

// ---------------- after a restart: where it was left, and the pin
h = await launch({ files: {}, open: NAME, scale: 1.25, userData, work, settings, keep: true });
try {
  const back = await until(async () => (await pageNow()) > 1, 15000);
  await wait(1500);
  const n = await pageNow();
  r.note('after a restart it opens where it was left (page 1777)', back >= 0 && Math.abs(n - 1777) <= 1, await st());
  const pins = await L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.length);
  r.note('…and the pin is still there (kept beside the app, not in the PDF)', pins === 1, pins);
  const now = fs.statSync(path.join(work, NAME));
  r.note('the PDF itself was never written (by reading)', now.size === before.size && now.mtimeMs === before.mtimeMs);

  // ---------------- a mark saved into the big PDF: only added to its end, and how long it takes
  await h.page.click('.editor-host.active .pdf-edit-toggle');
  await h.page.click('.editor-host.active .pdf-tool[data-tool="draw"]');
  await wait(400);
  // The middle of the window's view of the pages: always on a page.
  const box = await L(() => {
    const c = document.querySelector('.editor-host.active .pdf-container').getBoundingClientRect();
    return { x: c.left + c.width / 2, y: c.top + c.height / 2 };
  });
  await h.drag({ x: box.x - 120, y: box.y - 20 }, { x: box.x + 120, y: box.y + 20 }, 10);
  await until(() => L(() => !!window.__lampnote.active().dirty), 4000);
  r.note('a line drawn on a page of the big PDF counts as a change', await L(() => !!window.__lampnote.active().dirty));
  const head = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(path.join(work, NAME), 'r');
  fs.readSync(fd, head, 0, head.length, before.size - head.length);
  fs.closeSync(fd);
  const ts = Date.now();
  await L(() => window.__lampnote.run('file.save'));
  // Saved means written: the file has grown and the tab no longer says it has unsaved changes.
  // Until the file has grown, the tab must go on saying so.
  let early = false;
  const savedIn = await until(async () => {
    const dirtyNow = await L(() => window.__lampnote.active().dirty);
    const grownNow = fs.statSync(path.join(work, NAME)).size > before.size;
    if (!dirtyNow && !grownNow) early = true;
    return grownNow && !dirtyNow;
  }, 60000);
  const tookSave = Date.now() - ts;
  r.note('…and until the file is written, the tab still says it is not saved', !early);
  const grown = fs.statSync(path.join(work, NAME));
  // The last megabyte of the file as it was is still in place, right before what was added.
  const tail = Buffer.alloc(head.length);
  const fd2 = fs.openSync(path.join(work, NAME), 'r');
  fs.readSync(fd2, tail, 0, tail.length, before.size - head.length);
  fs.closeSync(fd2);
  r.note('a line drawn on a page of the 2,288-page PDF is saved by adding to its end', savedIn >= 0 && grown.size > before.size && tail.equals(head), `${(before.size / 1048576).toFixed(1)} MB + ${((grown.size - before.size) / 1024).toFixed(0)} KB in ${tookSave} ms`);
  r.note('…in under 15 seconds', savedIn >= 0 && tookSave < 15000, `${tookSave} ms`);
  r.note('no errors after the restart', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the restart part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
