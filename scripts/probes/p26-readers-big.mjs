// Probe: a real book of 2,288 pages (the owner's "Think in Patterns", 63.5 MB), in the PDF view.
// A copy is read; the original is never touched. Set LAMPNOTE_BIG_PDF to use another large PDF.
// Opening, going to a page, the contents, find through every page, zoom, selecting and copying,
// paging hard, the trail with Back, a pin, opening again after a restart where it was left, and
// a mark saved by adding to the end of the file. Time and memory are measured, as a person
// would feel them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, report, wait } from '../lib/launch.mjs';
import { epdf } from '../lib/epdf.mjs';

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
const settings = { autosave: false, sidebar: true, sidebarTab: 'outline' };

let h = await launch({ files: { 'note.md': '# Notes\n' }, open: 'note.md', scale: 1.25, userData, work, settings, keep: true });
let E = epdf(h);
const alive = async (ms = 15000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
const pageNow = async () => Number((/Page ([\d,]+)/.exec(await E.status())?.[1] ?? '0').replace(/,/g, ''));
/** Every page picture on screen has arrived. */
const drawn = () =>
  E.SR(`const box = sr.host.getBoundingClientRect(); const shown = [...sr.querySelectorAll('img[src^="blob:"]')].filter((i) => { const q = i.getBoundingClientRect(); return q.bottom > box.top && q.top < box.bottom && q.width > 200; }); return shown.length > 0 && shown.every((i) => i.complete && i.naturalWidth > 0);`);
const memoryMB = async () => Math.round((await h.app.evaluate(({ app }) => app.getAppMetrics().reduce((s, m) => s + (m.memory?.workingSetSize ?? 0), 0))) / 1024);
const goTo = async (n) => {
  await E.view(`v.reveal(${(n - 1) * 1000})`);
  await E.until(async () => (await pageNow()) === n, 8000);
  return E.until(drawn, 10000, 60);
};
const pct = (s) => Number(/(\d+)%/.exec(s)?.[1] ?? 0);

try {
  const mem0 = await memoryMB();
  // ---------------- opening
  const t0 = Date.now();
  await E.L((f) => window.__lampnote.openFile(f), h.file(NAME));
  const first = await E.until(drawn, 20000, 40);
  r.note('the first page is drawn quickly (under 4 s; Sumatra takes about 1 s)', first >= 0 && Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
  await E.until(async () => /of 2,288|of [\d,]{5}/.test(await E.status()), 10000);
  r.note('it knows every page', /of 2,288|of [\d,]{5}/.test(await E.status()), await E.status());

  // ---------------- going to a page
  const g0 = Date.now();
  const to1500 = await goTo(1500);
  r.note('page 1500 is drawn within 2 s of asking for it', to1500 >= 0 && Date.now() - g0 < 2000, `${Date.now() - g0} ms`);
  r.note('…and the status says so', (await pageNow()) === 1500, await E.status());
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('End');
  await E.until(async () => (await pageNow()) > 2200, 8000);
  r.note('End goes to the last page', (await pageNow()) > 2200, await E.status());
  await h.page.keyboard.press('Home');
  await E.until(async () => (await pageNow()) === 1, 8000);
  r.note('Home goes to the first page', (await pageNow()) === 1, await E.status());

  // ---------------- the contents (the Outline panel)
  await E.until(async () => ((await E.view('return v.outline()')) ?? []).length > 100, 20000);
  const outline = (await E.view('return v.outline()')) ?? [];
  r.note('its contents are read, each entry with its page', outline.length > 100, `${outline.length} entries`);
  await E.until(() => E.L(() => document.querySelectorAll('.outline-row').length > 100), 6000);
  const rows = await E.L(() => document.querySelectorAll('.outline-row').length);
  r.note('…and listed in the Outline panel', rows > 100, rows);
  const pick = Math.min(outline.length - 1, 40);
  const target = Math.floor(outline[pick].at / 1000) + 1;
  const row = await E.L((i) => {
    const el = document.querySelectorAll('.outline-row')[i];
    el?.scrollIntoView({ block: 'center' });
    const b = el?.getBoundingClientRect();
    return b ? { x: b.left + 30, y: b.top + b.height / 2, text: el.textContent } : null;
  }, pick);
  if (row) {
    await h.page.mouse.click(row.x, row.y);
    await E.until(async () => (await pageNow()) === target, 6000);
  }
  r.note(`a click on "${(row?.text ?? '').trim().slice(0, 40)}" in the Outline goes to its page (${target})`, (await pageNow()) === target, await E.status());
  r.note('"you are here" names the chapter', ((await E.view('return v.where()')) ?? []).length === 1, await E.view('return v.where()'));

  // ---------------- find through all the pages
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Control+f');
  await wait(500);
  r.note('Ctrl+F opens the find box', (await E.SR(`const i = [...sr.querySelectorAll('input')].find((i) => i.offsetParent && /search/i.test(i.placeholder || '')); return !!i && sr.activeElement === i;`)) === true);
  const f0 = Date.now();
  await h.page.keyboard.type('binary search');
  await h.page.keyboard.press('Enter');
  const findDone = await E.until(async () => (await E.V(`const s = v.get('search'); return s.getStatus() === 'complete' ? s.getHitCount() : -1`)) >= 0, 90000, 250);
  const total = await E.V(`return v.get('search').getHitCount()`);
  r.note('find counts "binary search" through all 2,288 pages (within 60 s)', findDone >= 0 && total > 50 && Date.now() - f0 < 60000, `${total} in ${Date.now() - f0} ms`);
  await wait(600);
  const hit1 = await E.V(`return v.get('search').getActiveHitIndex()`);
  const pAt1 = await pageNow();
  r.note('the first match at or after the page being read is shown at once', hit1 >= 0 && pAt1 >= target, `match ${hit1 + 1}, page ${pAt1}`);
  await h.page.keyboard.press('Enter');
  await wait(900);
  const hit2 = await E.V(`return v.get('search').getActiveHitIndex()`);
  r.note('Enter goes to the next one', hit2 === hit1 + 1, `match ${hit1 + 1} → ${hit2 + 1}, page ${pAt1} → ${await pageNow()}`);
  await E.click('Close');
  r.note('the window answers after a search through every page', await alive());

  // ---------------- zoom
  const z0 = await E.status();
  const o = await E.origin();
  await h.page.mouse.move(o.x + o.w / 2, o.y + o.h / 2);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, -240);
  await wait(150);
  await h.page.mouse.wheel(0, -240);
  await h.page.keyboard.up('Control');
  await wait(600);
  const z1 = await E.status();
  r.note('Ctrl + wheel over the pages zooms them (not the whole window)', pct(z1) > pct(z0) && (await E.L(() => window.__lampnote.settings.zoom)) === 100, `${pct(z0)}% → ${pct(z1)}%`);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, 240);
  await wait(150);
  await h.page.mouse.wheel(0, 240);
  await h.page.keyboard.up('Control');
  await wait(600);

  // ---------------- selecting and copying text
  await goTo(1200);
  await wait(600);
  // A line of the page that is on screen: where the page's text is, from the viewer itself.
  const line = await E.V(`return (async () => { const stage = v.get('stage'); const page = stage.getCurrentPage(); const sel = v.get('selection'); sel.selectPage(page); const text = await sel.readText(); const rects = sel.listRects(page); sel.clear(); const shown = stage.getPageBox(page).visibleRect; const rect = rects.find((q) => q.width > 150 && q.y > shown.y + 30 && q.y + q.height < shown.y + shown.height - 30); return { text, rect: rect ?? null }; })()`);
  const at = line?.rect ? await E.onScreen(1199, line.rect) : null;
  if (at) {
    await h.drag({ x: at.x + 2, y: at.y + at.h / 2 }, { x: at.x + Math.min(at.w - 2, 140), y: at.y + at.h / 2 }, 8);
    await wait(500);
    const picked = (await E.view('return v.selectedText()')).trim();
    const flat = (t) => String(t).replace(/\s+/g, ' ');
    r.note('words dragged over on page 1,200 are selected', picked.length >= 3 && flat(line.text).includes(flat(picked)), JSON.stringify(picked));
    await h.app.evaluate(({ clipboard }) => clipboard.writeText(''));
    await h.page.keyboard.press('Control+c');
    await wait(300);
    const copied = await h.app.evaluate(({ clipboard }) => clipboard.readText());
    r.note('…and Ctrl+C copies them', copied.trim() === picked && picked.length >= 3, JSON.stringify(copied.slice(0, 40)));
    await h.page.keyboard.press('Escape');
  } else r.note('a line of text can be found on page 1,200 to select', false, JSON.stringify(line).slice(0, 120));

  // ---------------- paging hard
  await E.view('v.focus()');
  await wait(300);
  const p0 = await pageNow();
  const s0 = Date.now();
  for (let i = 0; i < 60; i++) await h.page.keyboard.press('PageDown');
  r.note('sixty Page Downs in a row: the window keeps answering', (await alive(8000)) && Date.now() - s0 < 15000, `${Date.now() - s0} ms, page ${p0} → ${await pageNow()}`);
  r.note('…and the pages it stops on are drawn', (await E.until(drawn, 8000, 60)) >= 0 && (await pageNow()) > p0 + 15, `page ${await pageNow()}`);

  // ---------------- the trail, Back, a pin
  await goTo(1500);
  await wait(2600); // a stop
  await h.run('places.pin');
  await wait(300);
  const pins = await E.L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.map((p) => p.label ?? p.at));
  r.note('Ctrl+F2 pins the page', pins.length === 1, pins);
  await goTo(10);
  await wait(2600);
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Alt+ArrowLeft');
  await E.until(async () => (await pageNow()) === 1500, 6000);
  r.note('Back (Alt+Left) returns to page 1,500', (await pageNow()) === 1500, await E.status());
  await h.page.keyboard.press('Alt+ArrowRight');
  await E.until(async () => (await pageNow()) === 10, 6000);
  r.note('Forward (Alt+Right) goes to page 10 again', (await pageNow()) === 10, await E.status());
  const trail = await E.L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).trail.length);
  r.note('the places stopped at are on the trail', trail >= 2, trail);
  // The last place, for the restart.
  await goTo(1777);
  await wait(2600);

  const mem = await memoryMB();
  r.note('memory stays reasonable after all of this (under 2.5 GB for the whole app)', mem < 2500, `${mem0} MB at the start, ${mem} MB now`);
  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
}

// ---------------- after a restart: where it was left, and the pin
h = await launch({ files: {}, open: NAME, scale: 1.25, userData, work, settings, keep: true });
E = epdf(h);
try {
  const back = await E.until(async () => (await pageNow()) > 1, 15000);
  await wait(1500);
  const n = await pageNow();
  r.note('after a restart it opens where it was left (page 1,777)', back >= 0 && Math.abs(n - 1777) <= 1, await E.status());
  const pins = await E.L(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.length);
  r.note('…and the pin is still there (kept beside the app, not in the PDF)', pins === 1, pins);
  const now = fs.statSync(path.join(work, NAME));
  r.note('the PDF itself was never written (by reading)', now.size === before.size && now.mtimeMs === before.mtimeMs);

  // ---------------- a mark saved into the big PDF: only added to its end, and how long it takes
  await E.until(drawn, 10000, 60);
  await E.click('Annotate');
  await E.click('Draw');
  const o = await E.origin();
  const mid = { x: o.x + o.w / 2, y: o.y + o.h / 2 };
  await h.drag({ x: mid.x - 120, y: mid.y - 20 }, { x: mid.x + 120, y: mid.y + 20 }, 10);
  await E.until(E.dirty, 4000);
  r.note('a line drawn on a page of the big PDF counts as a change', await E.dirty());
  const tail = Buffer.alloc(1024 * 1024);
  let fd = fs.openSync(path.join(work, NAME), 'r');
  fs.readSync(fd, tail, 0, tail.length, before.size - tail.length);
  fs.closeSync(fd);
  const ts = Date.now();
  await E.L(() => void window.__lampnote.run('file.save'));
  // Saved means written: the file has grown and the tab no longer says it has unsaved changes.
  // Until the file has grown, the tab must go on saying so.
  let early = false;
  const savedIn = await E.until(async () => {
    const dirtyNow = await E.dirty();
    const grownNow = fs.statSync(path.join(work, NAME)).size > before.size;
    if (!dirtyNow && !grownNow) early = true;
    return grownNow && !dirtyNow;
  }, 60000);
  const tookSave = Date.now() - ts;
  r.note('…and until the file is written, the tab still says it is not saved', !early);
  const after = fs.statSync(path.join(work, NAME));
  const again = Buffer.alloc(tail.length);
  fd = fs.openSync(path.join(work, NAME), 'r');
  fs.readSync(fd, again, 0, again.length, before.size - again.length);
  fs.closeSync(fd);
  r.note('a line drawn on a page of the 2,288-page PDF is saved by adding to its end', savedIn >= 0 && after.size > before.size && again.equals(tail), `${(before.size / 1048576).toFixed(1)} MB + ${Math.round((after.size - before.size) / 1024)} KB in ${tookSave} ms`);
  r.note('…in under 15 seconds', savedIn >= 0 && tookSave < 15000, `${tookSave} ms`);
  await E.until(async () => Math.abs((await pageNow()) - 1777) <= 1 && (await drawn()), 15000);
  r.note('…and the book is read again at the same page', Math.abs((await pageNow()) - 1777) <= 1, await E.status());
  r.note('no errors after the restart', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the second part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
