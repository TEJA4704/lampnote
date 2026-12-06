// Probe (sweep of 3 Dec 2026, two rare families). PDFs that are unusual inside: the table of
// objects written as a stream (as most programs write it today), bytes of something else before
// the PDF begins, pages of very different sizes and turned, a page 200 inches wide, a page of
// 10 points, no pages at all, a page that is only a picture, 300 contents entries. Each is
// opened, marked, saved by adding to its end, and read again (by PDFium apart from the app, and
// by the app). And files with unusual names and places: #, %, &, +, an apostrophe, brackets,
// Telugu, an emoji, capitals in the ending, a very long name, a path longer than 260 letters, a
// read-only file, a file another program holds open.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('unusual PDFs, unusual names');
const three = (tag) => [[`${tag} one`, 'alpha beta gamma'], [`${tag} two`], [`${tag} three`]];
const odd = {
  'stream.pdf': pdf({ pages: three('Stream'), xrefStream: true }),
  'junk.pdf': pdf({ pages: three('Junk'), junk: 300 }),
  'junk-stream.pdf': pdf({ pages: three('Both'), junk: 500, xrefStream: true }),
  'sizes.pdf': pdf({ pages: three('Sizes'), sizes: [[200, 200], [2000, 3000], [612, 792]], rotate: [0, 90, 270] }),
  'huge.pdf': pdf({ pages: [['Huge page']], sizes: [[14400, 14400]] }),
  'tiny.pdf': pdf({ pages: [[]], sizes: [[10, 10]] }),
  'outline.pdf': pdf({ pages: Array.from({ length: 30 }, (_, i) => [`Outline page ${i + 1}`]), outline: Array.from({ length: 300 }, (_, i) => ({ title: `Entry ${i + 1}`, page: i % 30 })) }),
  'picture-only.pdf': pdf({ pages: [[], ['Words on the second page']], pictures: [{ page: 0, rect: [72, 300, 400, 300], rgb: [200, 40, 40] }] }),
};
const NAMES = [
  'a#b.pdf',
  '100% done %20.pdf',
  'q&a + more.pdf',
  "it's here.pdf",
  '[brackets] (parens) {braces}.pdf',
  'semi;colon,comma=equals.pdf',
  'తెలుగు పత్రం.pdf',
  'emoji 📄 file.pdf',
  'CAPITALS.PDF',
  'name.pdf.pdf',
  `${'long name '.repeat(17)}end.pdf`, // 180 letters
];
const files = { 'note.md': '# n\n', 'empty.pdf': pdf({ pages: [] }), ...odd };
for (const n of NAMES) files[n] = pdf({ pages: three('Named') });
files['dir#1/50% off/in folder.pdf'] = pdf({ pages: three('Folder') });
files['readonly.pdf'] = pdf({ pages: three('Read only') });
files['held.pdf'] = pdf({ pages: three('Held') });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-odd-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-odd-work-'));
// A path longer than 260 letters (the old limit of Windows).
const deepDir = path.join(work, ...Array.from({ length: 6 }, (_, i) => `a folder with a long name number ${i + 1} to make the path long`));
let deep = null;
try {
  fs.mkdirSync(deepDir, { recursive: true });
  deep = path.join(deepDir, 'deep.pdf');
  fs.writeFileSync(deep, pdf({ pages: three('Deep') }));
} catch (err) {
  deep = null;
  r.note('info: this computer does not make a path longer than 260 letters', null, String(err).slice(0, 100));
}
const h = await launch({ files, open: 'note.md', scale: 1.25, userData, work, settings: { autosave: false, sidebar: true, sidebarTab: 'outline' }, keep: true });
const E = epdf(h);
const { L, SR, V, until, status } = E;
const F = (name) => path.join(work, name);
const title = () => L(() => window.__lampnote.active()?.title ?? null);
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const modalText = () => L(() => [...document.querySelectorAll('.modal')].filter((m) => m.offsetParent).map((m) => m.textContent).join(' | '));
const problem = () => L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])')?.textContent ?? '');
const mark = (page = 0, box = { x: 20, y: 20, width: 40, height: 20 }) => V(`return v.get('annotation').create(a[0], { subtype: 'square', box: a[1] }).then(() => true)`, [page, box]);
const marks = () => V(`try { return v.get('annotation').list().length } catch { return -1 }`);
const drawn = () => until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
const closeTab = async () => {
  await L(() => { const d = window.__lampnote.active(); if (d) d.dirty = false; });
  await L(() => void window.__lampnote.run('file.close'));
  await wait(300);
};
/** Open it, mark its first page, save, and say what the file and the app then hold. */
async function round(file, pagesWanted, box) {
  const full = path.isAbsolute(file) ? file : F(file);
  const original = fs.readFileSync(full);
  await h.open(full);
  const opened = await E.ready(15000);
  if (opened < 0) return { ok: false, why: `did not open: ${(await problem()) || (await status()) || 'no page'}` };
  await drawn();
  const st = await status();
  if (!new RegExp(`of ${pagesWanted}\\b`).test(st)) return { ok: false, why: `status ${st}` };
  await mark(0, box);
  if ((await until(E.dirty, 5000)) < 0) return { ok: false, why: 'a mark did not make the tab unsaved' };
  await L(() => void window.__lampnote.run('file.save'));
  const done = await until(async () => !(await E.dirty()) || /cannot be added to/.test(await modalText()), 15000);
  if (/cannot be added to/.test(await modalText())) return { ok: false, offered: await modalText(), original };
  if (done < 0) return { ok: false, why: `not saved: ${JSON.stringify(await toasts())} ${await modalText()}` };
  const now = fs.readFileSync(full);
  if (!(now.length > original.length && keeps(original, now))) return { ok: false, why: `not added to the end (${original.length} → ${now.length})` };
  const info = await pdfInfo(now);
  if (info.pageCount !== pagesWanted || (info.pages?.[0]?.annots ?? []).length < 1) return { ok: false, why: `read again apart from the app: ${info.error ?? `${info.pageCount} pages, marks ${JSON.stringify(info.pages?.[0]?.annots)}`}` };
  await E.ready(15000);
  if ((await until(async () => (await marks()) === 1, 8000)) < 0) return { ok: false, why: `read again in the app: ${await marks()} marks, ${await status()}` };
  return { ok: true, why: `${original.length} → ${now.length} bytes, ${await status()}`, info };
}

try {
  // ================= unusual inside
  for (const [name, what, pagesWanted, box] of [
    ['stream.pdf', 'its table of objects written as a stream', 3],
    ['junk.pdf', '300 bytes of something else before it begins', 3],
    ['junk-stream.pdf', 'both of those', 3],
    ['sizes.pdf', 'pages of 200 × 200, 2,000 × 3,000 (turned) and letter size (turned)', 3],
    ['huge.pdf', 'one page 200 inches wide', 1, { x: 7000, y: 7000, width: 400, height: 300 }],
    ['tiny.pdf', 'one page of 10 × 10 points', 1, { x: 2, y: 2, width: 4, height: 4 }],
    ['picture-only.pdf', 'a first page that is only a picture', 2],
  ]) {
    if (/^junk/.test(name)) await h.app.evaluate((_e, f) => (globalThis.__pick = f), F(name.replace('.pdf', ' kept.pdf')));
    const got = await round(name, pagesWanted, box);
    if (got.offered) {
      // Its own bytes can not stay as the beginning of what the viewer writes: nothing is added
      // to it, and nothing is rewritten in place. A new PDF is offered, in words that say why.
      const honest = /written in an unusual way/.test(got.offered) && !/another program/.test(got.offered);
      await L(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Save as a new PDF…')?.click());
      const kept = F(name.replace('.pdf', ' kept.pdf'));
      await until(() => fs.existsSync(kept), 10000);
      const info = fs.existsSync(kept) ? await pdfInfo(fs.readFileSync(kept)) : {};
      r.note(`a PDF with ${what}: marked, then Save says it cannot be added to (and why, truthfully) and offers a new PDF`, honest, got.offered.slice(0, 150));
      r.note('…the new PDF has the pages and the mark; the unusual file itself is untouched, byte for byte', info.pageCount === pagesWanted && (info.pages?.[0]?.annots ?? []).length === 1 && fs.readFileSync(F(name)).equals(got.original), info.error ?? `${info.pageCount} pages, marks ${JSON.stringify(info.pages?.[0]?.annots)}`);
      await wait(900);
      await h.app.evaluate(() => (globalThis.__pick = null));
      await closeTab();
      await h.open(name);
      await closeTab();
      continue;
    }
    r.note(`a PDF with ${what}: opened, marked, saved by adding to its end, read again with the mark`, got.ok, got.why);
    if (name === 'sizes.pdf' && got.ok) {
      r.note('…the pages kept their turning in the file', JSON.stringify(got.info.pages.map((p) => p.rotation)) === '[0,1,3]', got.info.pages.map((p) => p.rotation));
      // The turned 2,000 × 3,000 page lies on its side on screen: wider than tall.
      const box2 = await V(`const s = v.get('stage'); const b = s.getPageBox?.(1); return b ? { w: b.width, h: b.height } : null`);
      r.note('…and the turned page is drawn on its side (wider than tall)', !!box2 && box2.w > box2.h, box2);
    }
    if (name === 'picture-only.pdf' && got.ok) {
      const none = await V(`return (async () => { const s = v.get('search'); await s.search({ text: 'zzz' }); const n = s.getHitCount(); s.clear(); return n; })()`);
      await E.view('v.focus()');
      await wait(250);
      await h.page.keyboard.press('Control+a');
      await h.page.keyboard.press('Control+c');
      r.note('…Find and Ctrl+A on the page that is only a picture find nothing and break nothing', none === 0 && h.errors.length === 0, `hits ${none}`);
    }
    if (name === 'huge.pdf' && got.ok) {
      const mem = await h.app.evaluate(({ app }) => Math.round(app.getAppMetrics().reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024));
      r.note('…the 200-inch page did not take the memory of the computer (the whole app under 1.5 GB)', mem < 1500, `${mem} MB`);
    }
    await closeTab();
  }

  // No pages at all.
  await h.open('empty.pdf');
  await until(async () => !!(await problem()) || /age/.test(await status()), 12000);
  const said = (await problem()) || (await status());
  r.note('a PDF with no pages at all: the tab says so in plain words (never "Page 1 of 0"), and nothing breaks', /no pages/i.test(said) && (await L(() => 1 + 1)) === 2, said.slice(0, 140));
  await closeTab();

  // 300 contents entries.
  await h.open('outline.pdf');
  await E.ready();
  await until(async () => (await L(() => document.querySelectorAll('.side .outline-item, .sidebar .outline-item, .outline-row, .side [data-outline]').length)) >= 300 || (await L(() => (document.querySelector('.side, .sidebar')?.textContent.match(/Entry \d+/g) ?? []).length)) >= 300, 8000);
  const listed = await L(() => (document.querySelector('.side, .sidebar')?.textContent.match(/Entry \d+/g) ?? []).length);
  r.note('a PDF with 300 contents entries: all are in the Outline panel', listed === 300, listed);
  await h.page.click('.outline-row:has-text("Entry 298")');
  await until(async () => /^Page 28 /.test(await status()), 5000);
  r.note('…and a click on entry 298 goes to its page (28)', /^Page 28 of 30/.test(await status()), await status());
  await closeTab();

  // ================= unusual names
  const bad = [];
  for (const name of [...NAMES, 'dir#1/50% off/in folder.pdf']) {
    const got = await round(name, 3);
    if (!got.ok) bad.push(`${name}: ${got.why}`);
    else if ((await title()) !== path.basename(name)) bad.push(`${name}: the tab is called ${await title()}`);
    await closeTab();
  }
  r.note(`${NAMES.length + 1} PDFs with unusual names (#, %, &, +, an apostrophe, brackets, Telugu, an emoji, capitals in the ending, 180 letters, a folder with # and %): each opened, marked, saved and read again`, bad.length === 0, bad);
  const strays = fs.readdirSync(work).filter((f) => !Object.keys(files).some((k) => k.split('/')[0] === f) && !/^a folder with/.test(f) && !/ kept\.pdf$/.test(f));
  r.note('…and no file with a mangled name was made beside them', strays.length === 0, strays);
  if (deep) {
    const got = await round(deep, 3);
    r.note(`a PDF at a path of ${deep.length} letters (past the old limit of 260): opened, marked, saved and read again`, got.ok, got.why);
    await closeTab();
  }

  // ================= a read-only file
  fs.chmodSync(F('readonly.pdf'), 0o444);
  const ro = fs.readFileSync(F('readonly.pdf'));
  await h.open('readonly.pdf');
  await E.ready();
  await drawn();
  await mark();
  await until(E.dirty, 4000);
  await clearToasts();
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => (await toasts()).length > 0, 8000);
  r.note('a read-only PDF, marked, then Save: said plainly that nothing was written, and where to make a new PDF', (await toasts()).some((t) => /read-only/.test(t) && /clean copy/.test(t)), await toasts());
  r.note('…the file is untouched, and the mark is still on screen, still unsaved', fs.readFileSync(F('readonly.pdf')).equals(ro) && (await marks()) === 1 && (await E.dirty()));
  await h.app.evaluate((_e, f) => (globalThis.__pick = f), F('readonly copy.pdf'));
  await E.menu('Menu', 'Save a clean copy…');
  await until(() => L(() => [...document.querySelectorAll('.modal button')].some((b) => b.textContent.trim() === 'Make the copy')), 4000);
  await L(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Make the copy')?.click());
  await until(() => fs.existsSync(F('readonly copy.pdf')), 10000);
  const copy = fs.existsSync(F('readonly copy.pdf')) ? await pdfInfo(fs.readFileSync(F('readonly copy.pdf'))) : {};
  r.note('…"Save a clean copy" makes a new PDF with the mark in it', copy.pageCount === 3 && (copy.pages?.[0]?.annots ?? []).length === 1, copy.error ?? `${copy.pageCount} pages, marks ${JSON.stringify(copy.pages?.[0]?.annots)}`);
  await h.app.evaluate(() => (globalThis.__pick = null));
  await wait(800);
  fs.chmodSync(F('readonly.pdf'), 0o666);

  // ================= a file another program holds open
  await h.open('held.pdf');
  await E.ready();
  await drawn();
  await mark();
  await until(E.dirty, 4000);
  const heldBytes = fs.readFileSync(F('held.pdf'));
  // Another program opens it and lets nobody else write (as some viewers and backup tools do).
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f = [System.IO.File]::Open('${F('held.pdf').replace(/'/g, "''")}', 'Open', 'Read', 'Read'); Write-Output held; [Console]::In.ReadLine() | Out-Null; $f.Close()`], { stdio: ['pipe', 'pipe', 'pipe'] });
  let holderSaid = '';
  holder.stderr.on('data', (d) => (holderSaid += String(d)));
  const isHeld = await new Promise((ok) => {
    holder.stdout.on('data', (d) => /held/.test(String(d)) && ok(true));
    setTimeout(() => ok(false), 30000); // PowerShell can be slow to start on a busy machine
  });
  if (isHeld) {
    await clearToasts();
    await L(() => void window.__lampnote.run('file.save'));
    // (Windows can take seconds to refuse a held file when the machine is busy, after other checks
    // wrote many files and its malware scan is catching up: up to 30 s is waited.)
    await until(async () => (await toasts()).length > 0 || !(await E.dirty()), 30000);
    const told = await toasts();
    r.note('a PDF another program holds open, marked, then Save: said plainly, nothing lost (the mark stays, still unsaved)', told.some((t) => /in use by another program/i.test(t)) && (await E.dirty()) && (await marks()) === 1 && fs.readFileSync(F('held.pdf')).equals(heldBytes), told);
    r.note('…in words for a person (no code names of errors)', told.length > 0 && !told.some((t) => /EBUSY|EPERM|errno|resource busy/.test(t)), told);
    holder.stdin.write('\n');
    await new Promise((ok) => holder.on('exit', ok));
    await wait(400);
    await clearToasts();
    await L(() => void window.__lampnote.run('file.save'));
    const freed = await until(async () => !(await E.dirty()), 15000);
    r.note('…once the other program lets go, Save writes it', freed >= 0 && keeps(heldBytes, fs.readFileSync(F('held.pdf'))) && fs.readFileSync(F('held.pdf')).length > heldBytes.length, await toasts());
  } else {
    holder.kill();
    r.note('info: the file could not be held open by another program here; that check was skipped', null, holderSaid.trim().slice(0, 200) || 'PowerShell said nothing in 30 s');
  }

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(400);
  try {
    fs.chmodSync(F('readonly.pdf'), 0o666);
  } catch {
    /* gone already */
  }
  // (A folder Windows still holds a moment after the app quits is left for the system to clear:
  // a crash here hid the probe's own report.)
  for (const dir of [work, userData]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
    } catch {
      /* still held: left in the temp folder */
    }
  }
}
process.exit(r.done() ? 1 : 0);
