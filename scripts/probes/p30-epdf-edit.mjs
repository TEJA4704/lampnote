// Probe: changing a PDF in the view drawn by EmbedPDF's viewer, as a person does, with a real
// mouse and keys. A highlight, a drawing, Undo and Redo, saving; a second save on top of the
// first; going back to an earlier save; a form filled in; blacking out words (in a new PDF, the
// words gone from it for good, the PDF open left as it was); a clean copy; a copy with a
// password and one without; a protected PDF saved without asking for its password again; the
// PDF changed on disk while changes are unsaved; closing with unsaved changes.
//
// The rule checked after every change written in place: the file still starts with every byte
// it had before (the change is only added to its end). Every saved file is read again by PDFium
// in Node, apart from the app, to see what is really in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('changing a PDF (EmbedPDF)');
const PASS = 'Lamp-Copy-Pass-77';
const files = {
  'mark.pdf': pdf({ pages: [['alpha beta gamma delta', 'The SECRET number is 4417 here.', 'last line on the page'], ['Page two words'], ['Page three words']] }),
  'form.pdf': pdf({ pages: [['Your name:']], fields: [{ page: 0, name: 'name', rect: [160, 728, 420, 752] }] }),
  'upright.pdf': pdf({ pages: [['Call PRIVATE on Monday', 'and the rest stays']] }),
  'disk.pdf': pdf({ pages: [['changed under our feet']] }),
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-epdfedit-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-epdfedit-work-'));
const h = await launch({ files, open: 'mark.pdf', scale: 1.25, userData, work, settings: { autosave: false, sidebar: false }, keep: true });
const E = epdf(h);
const { L, SR, V, view, status, until } = E;
const F = (name) => path.join(work, name);
const bytes = (name) => fs.readFileSync(F(name));
const modal = () => L(() => !!document.querySelector('.modal'));
const modalText = () => L(() => document.querySelector('.modal')?.textContent ?? '');
async function modalFill(...values) {
  const inputs = await h.page.$$('.modal-body input');
  for (const [i, v] of values.entries()) await inputs[i].fill(v);
  await wait(100);
}
async function modalOk(label = null) {
  await until(modal, 5000);
  if (label) await h.page.click(`.modal-foot button:has-text("${label}")`);
  else await h.page.click('.modal-foot .btn.primary');
  await wait(300);
}
const pick = (file) => h.app.evaluate((_e, f) => (globalThis.__pick = f), file);
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const title = () => L(() => window.__lampnote.active()?.title);
/** Lampnote's own Save (Ctrl+S anywhere in the window), until the tab is no longer unsaved. */
const save = async () => {
  await L(() => void window.__lampnote.run('file.save'));
  return until(async () => !(await E.dirty()), 15000);
};
const annots = () => V(`const an = v.get('annotation'); return (an.list?.() ?? an.listAll?.() ?? []).length`);
const settled = async () => {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(500);
};

try {
  await settled();
  const original = bytes('mark.pdf');

  // ================= a highlight
  await E.selectWord('beta');
  await wait(400);
  r.note('words selected: the viewer offers Highlight beside them', (await E.shown()).includes('Highlight'));
  await E.click('Highlight');
  await until(E.dirty, 4000);
  r.note('Highlight: the tab says it has unsaved changes', await E.dirty());
  const bar = () => E.L(() => document.querySelector('footer.status')?.textContent ?? '');
  r.note('…and so does the status bar', /Unsaved changes/.test(await bar()), await bar());
  r.note('…and nothing is written before Save', bytes('mark.pdf').equals(original));
  await view('v.reveal(1300)');
  await wait(500);
  const placeBefore = await E.here();
  const saved = await save();
  let now = bytes('mark.pdf');
  r.note('Save (Ctrl+S) writes it, and the tab is saved again', saved >= 0 && now.length > original.length, `${original.length} → ${now.length} bytes in ${saved} ms`);
  r.note('…by adding to the end of the file: every byte it had is still there', keeps(original, now));
  let info = await pdfInfo(now);
  r.note('…and the highlight is really in the file (read again by PDFium, apart from the app)', info.pageCount === 3 && info.pages?.[0]?.annots.includes(9), info.pages?.map((p) => p.annots));
  await settled();
  r.note('after the save the view is where it was (same page, same spot)', Math.abs((await E.here()) - placeBefore) <= 5, `${placeBefore} → ${await E.here()}`);
  r.note('…and the highlight is still shown', (await annots()) >= 1, await annots());

  // ================= a drawing, Undo, Redo, a second save on top of the first
  await view('v.reveal(0)');
  await wait(400);
  await E.click('Annotate');
  await E.click('Draw');
  const line = await E.onScreen(0, { x: 150, y: 300, width: 200, height: 60 });
  const n0 = await annots();
  await h.drag({ x: line.x, y: line.y }, { x: line.x + line.w, y: line.y + line.h }, 12);
  await until(async () => (await annots()) === n0 + 1, 4000);
  r.note('Draw: a line drawn with the mouse is on the page', (await annots()) === n0 + 1, `${n0} → ${await annots()}`);
  r.note('…and the tab is unsaved', await E.dirty());
  await h.page.keyboard.press('Control+z');
  await until(async () => (await annots()) === n0, 3000);
  r.note('Ctrl+Z takes it away', (await annots()) === n0, await annots());
  await h.page.keyboard.press('Control+y');
  await until(async () => (await annots()) === n0 + 1, 3000);
  r.note('Ctrl+Y brings it back', (await annots()) === n0 + 1, await annots());
  await E.click('View');
  const first = now;
  await save();
  now = bytes('mark.pdf');
  r.note('a second save adds to the first: the file as saved before is still its beginning', now.length > first.length && keeps(first, now) && keeps(original, now), `${first.length} → ${now.length}`);
  info = await pdfInfo(now);
  r.note('…and both marks are in the file', info.pages?.[0]?.annots.includes(9) && info.pages?.[0]?.annots.includes(15), info.pages?.[0]?.annots);
  await settled();

  // ================= earlier saves
  const beforeBack = bytes('mark.pdf');
  await E.menu('Menu', 'Earlier saves…');
  await until(() => L(() => !!document.querySelector('.palette')), 4000);
  const entries = await L(() => [...document.querySelectorAll('.palette-list > *')].map((e) => e.textContent.trim()));
  r.note('the document menu → Earlier saves lists each save, newest first', entries.length === 2 && entries.every((e) => /^Before: /.test(e)), entries.map((e) => e.slice(0, 44)));
  await h.page.click('.palette-list > *:nth-child(2)');
  await modalOk('Go back');
  await until(() => fs.statSync(F('mark.pdf')).size === original.length, 10000);
  now = bytes('mark.pdf');
  r.note('going back to before the first save gives exactly the PDF as it was (byte for byte)', now.equals(original), `${now.length} bytes`);
  await settled();
  r.note('…shown again without the marks', (await annots()) === 0, await annots());
  const kept = fs.existsSync(path.join(userData, 'pdf-earlier')) ? fs.readdirSync(path.join(userData, 'pdf-earlier')) : [];
  r.note('…with a copy of the PDF as it was a moment ago kept in the data folder', kept.length === 1 && fs.readFileSync(path.join(userData, 'pdf-earlier', kept[0])).equals(beforeBack), kept);

  // ================= a form
  await h.open('form.pdf');
  await settled();
  const formBefore = bytes('form.pdf');
  const field = await SR(`const i = [...sr.querySelectorAll('input, textarea')].filter((i) => i.offsetParent).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]; if (!i) return null; const q = i.getBoundingClientRect(); return { x: q.left + 20, y: q.top + q.height / 2, w: q.width };`);
  r.note('a form field of the PDF can be typed in', !!field && field.w > 100, field);
  await h.page.mouse.click(field.x, field.y);
  await wait(300);
  await h.page.keyboard.type('Ravi Teja');
  await h.page.keyboard.press('Tab');
  await until(E.dirty, 4000);
  r.note('typing into it makes the tab unsaved', await E.dirty());
  r.note("the field's own script never ran (no dialog was asked for)", (await h.asked()).length === 0);
  await save();
  now = bytes('form.pdf');
  info = await pdfInfo(now);
  r.note('saved: the value is in the file, added to its end', keeps(formBefore, now) && info.pages?.[0]?.fields?.name === 'Ravi Teja', info.pages?.[0]?.fields);

  // ================= blacking out: a new PDF, the words gone from it
  await h.open('upright.pdf');
  await settled();
  const upright = bytes('upright.pdf');
  await E.click('Redact');
  await E.click('Mark for Redaction');
  const priv = await E.word('PRIVATE');
  await h.drag({ x: priv.x + 1, y: priv.y + priv.h / 2 }, { x: priv.x + priv.w - 1, y: priv.y + priv.h / 2 }, 8);
  await until(async () => (await V(`return v.get('redaction').getPendingCount()`)) === 1, 4000);
  r.note('Redact → Mark for Redaction: words dragged over are marked', (await V(`return v.get('redaction').getPendingCount()`)) === 1);
  await E.click('Redactions');
  await E.click('Apply Redactions');
  await E.click('Apply');
  await until(async () => (await V(`return v.get('redaction').getPendingCount()`)) === 0, 6000);
  r.note('…and applied: the mark is gone, the tab unsaved, nothing written yet', (await V(`return v.get('redaction').getPendingCount()`)) === 0 && (await E.dirty()) && bytes('upright.pdf').equals(upright));
  await E.click('Close');
  await pick(F('upright blacked.pdf'));
  await L(() => void window.__lampnote.run('file.save'));
  await until(modal, 5000);
  r.note('Save says that blacking out makes a new PDF, and why', /new PDF/.test(await modalText()) && /stays as it is/.test(await modalText()), (await modalText()).slice(0, 120));
  await modalOk();
  await until(() => fs.existsSync(F('upright blacked.pdf')), 15000);
  await until(async () => (await title()) === 'upright blacked.pdf', 6000);
  const black = fs.existsSync(F('upright blacked.pdf')) ? bytes('upright blacked.pdf') : Buffer.alloc(0);
  info = await pdfInfo(black);
  r.note('the new PDF has the page without the word (read again by PDFium)', info.pageCount === 1 && !/PRIVATE/.test(info.pages?.[0]?.text ?? 'PRIVATE') && /Monday/.test(info.pages?.[0]?.text ?? ''), info.pages?.[0]?.text);
  r.note('…and the word is nowhere in the new file\'s bytes', black.length > 0 && !black.includes('PRIVATE'));
  r.note('upright.pdf itself is unchanged, byte for byte', bytes('upright.pdf').equals(upright));
  r.note('the new PDF is open in a tab of its own', (await title()) === 'upright blacked.pdf', await title());
  await h.open('upright.pdf');
  await settled();
  r.note('…and the tab of upright.pdf shows it as it is on disk, saved', !(await E.dirty()) && (await V(`return v.get('redaction').getPendingCount()`)) === 0);
  const still = await E.word('PRIVATE');
  r.note('…with its word still there', !!still);

  // ================= a clean copy
  await h.open('mark.pdf');
  await settled();
  await E.selectWord('gamma');
  await E.click('Highlight');
  await until(E.dirty, 4000);
  await save();
  await settled();
  const marked = bytes('mark.pdf');
  await pick(F('mark clean.pdf'));
  await E.menu('Menu', 'Save a clean copy…');
  await modalOk();
  await until(() => fs.existsSync(F('mark clean.pdf')), 15000);
  const clean = fs.existsSync(F('mark clean.pdf')) ? bytes('mark clean.pdf') : Buffer.alloc(0);
  info = await pdfInfo(clean);
  r.note('Save a clean copy: a new PDF with the pages and the mark, written afresh (not the old file with an addition)', info.pageCount === 3 && info.pages?.[0]?.annots.includes(9) && !keeps(original, clean), `${clean.length} bytes; ${info.pages?.[0]?.annots}`);
  r.note('…and mark.pdf is unchanged', bytes('mark.pdf').equals(marked));

  // ================= a password, and a copy without it
  await h.open('mark.pdf');
  await settled();
  await pick(F('locked.pdf'));
  await E.menu('Menu', 'Protect a copy with a password…');
  await until(modal, 5000);
  await modalFill(PASS, PASS);
  await modalOk();
  await until(() => fs.existsSync(F('locked.pdf')), 20000);
  const lockedNo = await pdfInfo(bytes('locked.pdf'));
  const lockedYes = await pdfInfo(bytes('locked.pdf'), PASS);
  r.note('Protect a copy: the new PDF does not open without the password', !!lockedNo.error && lockedYes.pageCount === 3, `${lockedNo.error ?? 'opened'} / ${lockedYes.pageCount} pages with it`);
  await until(async () => (await title()) === 'locked.pdf', 6000);
  await until(modal, 6000);
  await modalFill(PASS);
  await modalOk('Open');
  await settled();
  r.note('…opened in Lampnote, it asks for the password and opens with it', /of 3/.test(await status()), await status());
  // A change saved into the protected PDF: added to its end, and no second question.
  const lockedBefore = bytes('locked.pdf');
  await E.selectWord('alpha');
  await E.click('Highlight');
  await until(E.dirty, 4000);
  const lockedSaved = await save();
  await wait(1200);
  r.note('a change to the protected PDF is saved by adding to its end', lockedSaved >= 0 && keeps(lockedBefore, bytes('locked.pdf')) && bytes('locked.pdf').length > lockedBefore.length, `${lockedBefore.length} → ${bytes('locked.pdf').length}`);
  r.note('…and it is read again without asking for the password a second time', !(await modal()) && /of 3/.test(await status()), await status());
  r.note('…still protected on disk', !!(await pdfInfo(bytes('locked.pdf'))).error && (await pdfInfo(bytes('locked.pdf'), PASS)).pageCount === 3);
  await settled();
  await pick(F('unlocked.pdf'));
  await E.menu('Menu', 'A copy without the password…');
  await until(() => fs.existsSync(F('unlocked.pdf')), 20000);
  const unlocked = fs.existsSync(F('unlocked.pdf')) ? await pdfInfo(bytes('unlocked.pdf')) : {};
  r.note('A copy without the password: the new PDF opens without one', unlocked.pageCount === 3, unlocked.error ?? `${unlocked.pageCount} pages`);
  r.note('the password is written nowhere in the app data folder', !fs.readdirSync(userData).some((f) => { try { return fs.statSync(path.join(userData, f)).isFile() && fs.readFileSync(path.join(userData, f)).includes(PASS); } catch { return false; } }));

  // ================= changed on disk while changes are unsaved
  await h.open('disk.pdf');
  await settled();
  const diskOriginal = bytes('disk.pdf');
  await E.selectWord('changed');
  await E.click('Highlight');
  await until(E.dirty, 4000);
  await clearToasts();
  const other = pdf({ pages: [['another program wrote this']] });
  fs.writeFileSync(F('disk.pdf'), other);
  await until(async () => (await toasts()).some((t) => /changed on disk/.test(t)), 8000);
  r.note('the PDF changed on disk while a change is unsaved: it says so, and the change stays on screen', (await toasts()).some((t) => /unsaved changes are kept/.test(t)) && (await E.dirty()) && (await annots()) === 1, await toasts());
  await pick(F('disk mine.pdf'));
  await L(() => void window.__lampnote.run('file.save'));
  await until(modal, 6000);
  r.note('Save then offers a new PDF (it cannot be added to a file that is no longer the one it was made on)', /changed by another program/.test(await modalText()), (await modalText()).slice(0, 100));
  await modalOk();
  await until(() => fs.existsSync(F('disk mine.pdf')), 15000);
  const mine = fs.existsSync(F('disk mine.pdf')) ? bytes('disk mine.pdf') : Buffer.alloc(0);
  info = await pdfInfo(mine);
  r.note('the new PDF is the file as Lampnote read it, with the change', keeps(diskOriginal, mine) && info.pages?.[0]?.annots.includes(9), info.pages?.[0]?.annots);
  r.note('…and the other program\'s file is left exactly as it wrote it', bytes('disk.pdf').equals(other));

  // ================= closing with unsaved changes
  await h.open('form.pdf');
  await settled();
  const f2 = await SR(`const i = [...sr.querySelectorAll('input, textarea')].filter((i) => i.offsetParent).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]; const q = i.getBoundingClientRect(); return { x: q.left + 20, y: q.top + q.height / 2 };`);
  await h.page.mouse.click(f2.x, f2.y);
  await h.page.keyboard.type(' K');
  await h.page.keyboard.press('Tab');
  await until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.close'));
  await wait(700);
  r.note('closing a PDF with unsaved changes asks first', await modal(), (await modalText()).slice(0, 80));

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 5));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  // (Unsaved tabs would ask at closing: the test window is ended outright.)
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(500);
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
