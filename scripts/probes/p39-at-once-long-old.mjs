// Probe (sweep of 3 Dec 2026, three rare families). Things at once: Save pressed several times
// in a moment, Save then the tab closed at once, six PDFs opened together, a tab closed while its
// PDF is still being read, the theme changed while a PDF is saved, Save All with marks in three
// PDFs. A long sitting: the same PDF opened and closed 20 times, 30 saves one after another, 60
// changes of size and 150 pages turned, side by side on and off 12 times: the helpers started
// for a PDF end with it, memory does not pile up, and the file stays a good PDF. And what an
// older Lampnote left behind: settings it no longer has, notes kept beside the app that are
// damaged, tabs of files that are gone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('at once, a long sitting, an older Lampnote');
const pages = (tag, n) => Array.from({ length: n }, (_, i) => [`${tag} page ${i + 1}`, ...Array.from({ length: 12 }, (_, k) => `${tag} line ${k + 1} of page ${i + 1}`)]);
const files = { 'note.md': '# Notes\n\nwords\n', 'main.pdf': pdf({ pages: pages('Main', 6) }), 'long.pdf': pdf({ pages: pages('Long', 300) }), 'saves.pdf': pdf({ pages: pages('Saves', 3) }) };
for (let i = 1; i <= 6; i++) files[`s${i}.pdf`] = pdf({ pages: pages(`S${i}`, i + 1) });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-long-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-long-work-'));
const settings = { autosave: false, sidebar: false };
let h = await launch({ files, open: 'main.pdf', scale: 1.25, userData, work, settings, keep: true });
let E = epdf(h);
const F = (name) => path.join(work, name);
const bytes = (name) => fs.readFileSync(F(name));
const L = (fn, a) => E.L(fn, a);
const title = () => L(() => window.__lampnote.active()?.title ?? null);
const tabs = () => L(() => window.__lampnote.docs.map((d) => d.title));
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const modalText = () => L(() => [...document.querySelectorAll('.modal')].filter((m) => m.offsetParent).map((m) => m.textContent).join(' | '));
const viewers = () => L(() => document.querySelectorAll('embedpdf-viewer').length);
const workers = () => h.page.workers().length;
const alive = () => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(15000).then(() => false)]);
const settled = async () => {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(300);
};
let nth = 0;
const mark = (page = 0) => E.V(`return v.get('annotation').create(a[0], { subtype: 'square', box: { x: 60 + (a[1] % 9) * 50, y: 400 + (a[1] % 7) * 40, width: 40, height: 30 } }).then(() => true)`, [page, nth++]);
const marks = () => E.V(`try { return v.get('annotation').list().length } catch { return -1 }`);
const mem = () => h.app.evaluate(({ app }) => Math.round(app.getAppMetrics().filter((p) => p.type === 'Tab').reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024));
const closeTab = async (force = true) => {
  if (force) await L(() => { const d = window.__lampnote.active(); if (d) d.dirty = false; });
  await L(() => void window.__lampnote.run('file.close'));
  await wait(250);
};

try {
  await settled();

  // ================= Save pressed several times in a moment
  const original = bytes('main.pdf');
  await mark();
  await E.until(E.dirty, 4000);
  await E.view('v.focus()');
  await wait(250);
  for (let i = 0; i < 4; i++) await h.page.keyboard.press('Control+s');
  await L(() => { for (let i = 0; i < 3; i++) void window.__lampnote.run('file.save'); });
  await E.until(async () => !(await E.dirty()), 15000);
  await wait(1500);
  const once = bytes('main.pdf');
  const info1 = await pdfInfo(once);
  r.note('Ctrl+S pressed four times and Save run three more in the same moment: the mark is written once, and the file is a good PDF', keeps(original, once) && info1.pageCount === 6 && (info1.pages?.[0]?.annots ?? []).length === 1 && (await L(() => 1 + 1)) === 2, `${original.length} → ${once.length}; marks in file ${JSON.stringify(info1.pages?.[0]?.annots)}`);
  await settled();
  r.note('…and there is one earlier save for it, not seven', (JSON.parse(fs.readFileSync(path.join(userData, 'store', 'pdfSaves.json'), 'utf8'))[Object.keys(JSON.parse(fs.readFileSync(path.join(userData, 'store', 'pdfSaves.json'), 'utf8')))[0]] ?? []).length === 1);

  // ================= Save, and the tab closed at once
  await mark(1);
  await E.until(E.dirty, 4000);
  const before2 = bytes('main.pdf');
  await L(() => { void window.__lampnote.run('file.save'); void window.__lampnote.run('file.close'); });
  await wait(4000);
  const asked = await modalText();
  if (asked) await L(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Save')?.click());
  await wait(3000);
  const after2 = bytes('main.pdf');
  const info2 = await pdfInfo(after2);
  r.note('Save, and the tab closed in the same moment: the mark is in the file (or the question was asked), never lost in silence, never half written', keeps(before2, after2) && info2.pageCount === 6 && ((info2.pages?.[1]?.annots ?? []).length === 1 || (await tabs()).includes('main.pdf')), `${before2.length} → ${after2.length}; asked: ${asked.slice(0, 60)}; tabs ${await tabs()}; marks p2 ${JSON.stringify(info2.pages?.[1]?.annots)}`);

  // ================= six PDFs opened together
  await L((paths) => Promise.all(paths.map((p) => window.__lampnote.openFile(p))).then(() => true), [1, 2, 3, 4, 5, 6].map((i) => h.file(`s${i}.pdf`)));
  await wait(2500);
  const wrong = [];
  for (let i = 1; i <= 6; i++) {
    await h.open(`s${i}.pdf`);
    await E.ready();
    if (!new RegExp(`of ${i + 1}\\b`).test(await E.status())) wrong.push(`s${i}: ${await E.status()}`);
  }
  r.note('six PDFs opened in the same moment: six tabs, each with its own pages', wrong.length === 0 && (await tabs()).filter((t) => /^s\d\.pdf$/.test(t)).length === 6, wrong);

  // ================= Save All, with marks in three of them
  const sizes = {};
  for (const n of ['s1.pdf', 's3.pdf', 's5.pdf']) {
    await h.open(n);
    await settled();
    sizes[n] = bytes(n);
    await mark();
    await E.until(E.dirty, 4000);
  }
  await h.open('note.md');
  await L(() => void window.__lampnote.run('file.saveAll'));
  await E.until(async () => (await L(() => window.__lampnote.docs.filter((d) => d.dirty).length)) === 0, 30000);
  await wait(1200);
  const all = [];
  for (const n of Object.keys(sizes)) {
    const i = await pdfInfo(bytes(n));
    if (!(keeps(sizes[n], bytes(n)) && bytes(n).length > sizes[n].length && (i.pages?.[0]?.annots ?? []).length === 1)) all.push(`${n}: ${sizes[n].length} → ${bytes(n).length}, ${i.error ?? JSON.stringify(i.pages?.[0]?.annots)}`);
  }
  r.note('Save All (asked for by name) with unsaved marks in three PDFs: each is saved, by adding to its end', all.length === 0, all);
  for (let i = 1; i <= 6; i++) {
    await h.open(`s${i}.pdf`);
    await closeTab();
  }

  // ================= closed while still being read
  const v0 = await viewers();
  const w0 = workers();
  const e0 = h.errors.length;
  for (let i = 0; i < 6; i++) {
    await L((p) => { void window.__lampnote.openFile(p); }, h.file('long.pdf'));
    await wait([0, 30, 80, 150, 300, 600][i]);
    await L(() => { const d = window.__lampnote.docs.find((d) => d.title === 'long.pdf'); if (d) { d.dirty = false; void window.__lampnote.run('file.close'); } });
    await wait(500);
    if ((await tabs()).includes('long.pdf')) { await h.open('long.pdf'); await closeTab(); }
  }
  await E.until(async () => workers() <= w0 && (await viewers()) === v0, 8000);
  r.note('a 300-page PDF opened and its tab closed at once, six times (after 0 to 600 ms): no error, no viewer and no helper left behind', h.errors.length === e0 && (await viewers()) === v0 && workers() <= w0 && !(await tabs()).includes('long.pdf'), `${await viewers()} viewers (was ${v0}), ${workers()} workers (was ${w0}); ${h.errors.slice(e0, e0 + 2)}`);

  // ================= the theme changed while a PDF is saved
  await h.open('saves.pdf');
  await settled();
  const s0 = bytes('saves.pdf');
  await mark();
  await E.until(E.dirty, 4000);
  const themes = await L(() => window.__lampnote.themes.map((t) => t.id ?? t.name ?? t));
  await L((t) => { void window.__lampnote.run('file.save'); window.__lampnote.setSetting('theme', t); }, themes.find((t) => /dark|night|ink|slate/i.test(String(t))) ?? themes[1]);
  await E.until(async () => !(await E.dirty()), 15000);
  await wait(2500);
  const s1 = bytes('saves.pdf');
  r.note('the theme changed in the same moment as a save: the mark is saved by adding to the end, and the PDF is drawn again', keeps(s0, s1) && s1.length > s0.length && /^Page \d of 3/.test(await E.status()) && (await marks()) === 1, `${s0.length} → ${s1.length}; ${await E.status()}; marks ${await marks()}`);
  await L((t) => window.__lampnote.setSetting('theme', t), themes[0]);
  await wait(1500);

  // ================= a long sitting: 30 saves one after another
  await settled();
  let slowest = 0;
  let failedAt = -1;
  const t30 = Date.now();
  for (let i = 0; i < 30; i++) {
    const was = bytes('saves.pdf').length;
    await mark(i % 3);
    if ((await E.until(E.dirty, 5000)) < 0) { failedAt = i; break; }
    const t = Date.now();
    await L(() => void window.__lampnote.run('file.save'));
    if ((await E.until(async () => !(await E.dirty()) && bytes('saves.pdf').length > was, 20000)) < 0) { failedAt = i; break; }
    await E.ready();
    await E.until(async () => (await marks()) === i + 2, 8000);
    slowest = Math.max(slowest, Date.now() - t);
  }
  const s30 = bytes('saves.pdf');
  const info30 = await pdfInfo(s30);
  const total = (info30.pages ?? []).reduce((n, p) => n + p.annots.length, 0);
  r.note('30 marks, each saved before the next: every save adds to the end, and the file has all 31 marks (read apart from the app)', failedAt < 0 && keeps(s1, s30) && total === 31, `failed at ${failedAt}; ${total} marks; ${s1.length} → ${s30.length} bytes; ${Math.round((Date.now() - t30) / 1000)} s`);
  r.note('…no save took long (the slowest under 6 s)', slowest > 0 && slowest < 6000, `${slowest} ms`);
  const kept = Object.values(JSON.parse(fs.readFileSync(path.join(userData, 'store', 'pdfSaves.json'), 'utf8'))).map((l) => l.length);
  r.note('…and the list of earlier saves stays within its limit (50 for a PDF)', kept.every((n) => n <= 50), kept);
  await closeTab();

  // ================= opened and closed 20 times
  await h.open('note.md');
  await wait(800);
  const wBase = workers();
  const mBase = await mem();
  for (let i = 0; i < 20; i++) {
    await h.open('long.pdf');
    await E.ready();
    if (i % 5 === 0) await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 6000);
    await closeTab();
  }
  await wait(3000);
  await L(() => globalThis.gc?.());
  const mAfter = await mem();
  r.note('a 300-page PDF opened and closed 20 times: no helper of it is left running', workers() <= wBase && (await viewers()) === 0, `${workers()} workers (was ${wBase}), ${await viewers()} viewers`);
  r.note('…and the memory of the window has not piled up (under 350 MB more than before)', mAfter - mBase < 350, `${mBase} MB → ${mAfter} MB`);

  // ================= sizes, pages, side by side
  await h.open('long.pdf');
  await settled();
  await E.view('v.focus()');
  const mOpen = await mem();
  for (let i = 0; i < 30; i++) {
    await E.V(`return v.commands.execute(a).then(() => true)`, i % 2 ? 'zoom:in' : 'zoom:out');
    await E.V(`return v.commands.execute(a).then(() => true)`, i % 3 ? 'zoom:in' : 'zoom:out');
  }
  await E.V(`return v.commands.execute('zoom:100').then(() => true)`);
  for (let i = 0; i < 150; i++) await h.page.keyboard.press('PageDown');
  await wait(1500);
  const far = await E.status();
  r.note('60 changes of size and 150 Page Downs in a row: the window keeps answering and the page it stops on is drawn', (await alive()) && Number(/^Page (\d+)/.exec(far)?.[1] ?? 0) > 60 && (await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 6000)) >= 0, far);
  const wOne = workers();
  for (let i = 0; i < 12; i++) {
    await L(() => void window.__lampnote.run('view.split'));
    await wait(i % 2 ? 350 : 120);
  }
  await E.until(async () => (await viewers()) === 1 && workers() <= wOne, 10000);
  r.note('side by side turned on and off 12 times (sometimes before the second view was ready): one viewer and its helpers remain', (await viewers()) === 1 && workers() <= wOne, `${await viewers()} viewers; workers ${wOne} → ${workers()}`);
  const mEnd = await mem();
  r.note('…and after all of it the window holds under 500 MB more than when the PDF was opened', mEnd - mOpen < 500, `${mOpen} MB → ${mEnd} MB`);
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the first part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await L(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}

// ================= what an older Lampnote left behind
try {
  // Settings it no longer has, and values it no longer knows.
  const set = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'));
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ ...set, pdfEngine: 'pdfjs', pdfScroll: 'page', pdfSpread: 'two', pdfTint: 'midnight', pdfZoom: 'fit-wide', readerKeys: { next: 'j' } }));
  // Notes beside the app, damaged each in its own way.
  const store = path.join(userData, 'store');
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'pdfSaves.json'), '[1, 2, "three"]');
  fs.writeFileSync(path.join(store, 'pdfViews.json'), '{"files": "all of them", "last": 7');
  for (const f of fs.readdirSync(store)) if (!/^pdf/.test(f)) fs.writeFileSync(path.join(store, f), fs.readFileSync(path.join(store, f), 'utf8').slice(0, 40) + '\u0000\u0000{{{');
  // Tabs of files that are gone.
  const sessionFile = path.join(userData, 'session.json');
  if (fs.existsSync(sessionFile)) {
    const s = fs.readFileSync(sessionFile, 'utf8');
    r.note('info: the tabs kept for next time', null, (s.match(/[\w ]+\.(pdf|md)/g) ?? []).slice(0, 8));
  }
  fs.rmSync(F('long.pdf'));
  h = await launch({ files: {}, open: 'main.pdf', scale: 1.25, userData, work, keep: true });
  E = epdf(h);
  await wait(1500);
  await h.open('main.pdf');
  await settled();
  r.note('started with settings of the old PDF view (its engine, its scrolling, a tint it does not know) and damaged notes beside the app: the PDF opens', /^Page \d of 6/.test(await E.status()), await E.status());
  r.note('…drawn by the one viewer there is now', (await viewers()) >= 1 && !(await L(() => !!document.querySelector('.editor-host.active .pdf-container'))));
  r.note('…the tab of the PDF that is gone is not there, or says plainly that the file is gone (no empty tab)', !(await tabs()).includes('long.pdf') || /gone|not found|no longer|could not/i.test(await L(() => document.querySelector('.editor-host .tree-problem:not([hidden])')?.textContent ?? '')), await tabs());
  // The damaged notes are usable again: a mark, a save, an earlier save listed.
  const m0 = bytes('main.pdf');
  await mark(2);
  await E.until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.save'));
  await E.until(async () => !(await E.dirty()), 15000);
  await wait(800);
  r.note('…a mark is saved, and its earlier save is kept (the damaged list is started afresh)', keeps(m0, bytes('main.pdf')) && bytes('main.pdf').length > m0.length && /"what"/.test(fs.readFileSync(path.join(store, 'pdfSaves.json'), 'utf8')), fs.readFileSync(path.join(store, 'pdfSaves.json'), 'utf8').slice(0, 120));
  await wait(1300);
  r.note('…and how the PDF is looked at is kept again', /"files"\s*:\s*\{/.test(fs.readFileSync(path.join(store, 'pdfViews.json'), 'utf8')), fs.readFileSync(path.join(store, 'pdfViews.json'), 'utf8').slice(0, 80));
  r.note('no errors after starting again', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the second part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(500);
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
process.exit(r.done() ? 1 : 0);
