// Probe (sweep of 3 Dec 2026, family: an open PDF, book or picture and its file). The file renamed
// in Lampnote while it is open (clean, and with marks not saved yet): the tab follows, Save writes
// to the new name and never brings the old one back, and what Lampnote keeps about the file (its
// earlier saves, how it was looked at) goes with it. Its folder renamed. The file changed, or
// deleted, by another program while marks are not saved: nothing is lost, saving offers a new PDF.
// The file deleted from Lampnote. A book and a picture renamed while open.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { epub, pdf, png, prose } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('an open reader and its file');
const pages = (tag, n) => Array.from({ length: n }, (_, i) => [`${tag} page ${i + 1}`, ...Array.from({ length: 20 }, (_, k) => `${tag} line ${k + 1}`)]);
const files = {
  'note.md': '# Notes\n\nSee [the report](report.pdf).\n',
  'report.pdf': pdf({ pages: pages('Report', 5) }),
  'marked.pdf': pdf({ pages: pages('Marked', 3) }),
  'outside.pdf': pdf({ pages: pages('Outside', 3) }),
  'gone.pdf': pdf({ pages: pages('Gone', 2) }),
  'bin.pdf': pdf({ pages: pages('Bin', 2) }),
  'box/inside.pdf': pdf({ pages: pages('Inside', 2) }),
  'box/readme.md': '# In the box\n',
  'story.epub': epub({ title: 'A Story', chapters: [1, 2, 3].map((i) => ({ title: `Part ${i}`, body: prose(i, 10) })) }),
  'pics/a.png': png(300, 200, [200, 60, 60], 1),
  'pics/b.png': png(200, 300, [60, 200, 60], 2),
  'pics/c.png': png(320, 320, [60, 60, 200], 3),
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-rf-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-rf-work-'));
const h = await launch({ files, open: 'report.pdf', args: [], scale: 1.25, userData, work, settings: { autosave: false, sidebar: false }, keep: true });
const E = epdf(h);
const { L, SR, V, until, status } = E;
const F = (name) => path.join(work, name);
const title = () => L(() => window.__lampnote.active()?.title ?? null);
const tabs = () => L(() => window.__lampnote.docs.map((d) => d.title));
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const modalText = () => L(() => [...document.querySelectorAll('.modal')].filter((m) => m.offsetParent).map((m) => m.textContent).join(' | '));
const pressModal = (name) =>
  L((name) => {
    const b = [...document.querySelectorAll('.modal button')].find((b) => b.offsetParent && b.textContent.trim() === name);
    b?.click();
    return !!b;
  }, name);
const settled = async () => {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(400);
};
const mark = (page = 0) => V(`return v.get('annotation').create(a, { subtype: 'square', box: { x: 300, y: 500, width: 80, height: 40 } }).then(() => true)`, page);
const marks = () => V(`try { return v.get('annotation').list().length } catch { return -1 }`);
const save = async () => {
  await L(() => void window.__lampnote.run('file.save'));
};
/** Rename through Lampnote's own Rename (its box, then its preview of what follows). */
async function rename(to, from) {
  await L((from) => void window.__lampnote.run('file.rename', from ?? undefined), from ?? null);
  await until(() => L(() => !!document.querySelector('.modal input.field')), 3000);
  await L((to) => {
    const i = document.querySelector('.modal input.field');
    i.value = to;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }, to);
  await h.page.keyboard.press('Enter');
  await until(async () => /Rename to/.test(await modalText()), 3000);
  await pressModal('Rename');
  await wait(900);
}
// Nothing of this run goes to the Recycle Bin of this computer: "move to the bin" removes the file.
await h.app.evaluate(({ shell }) => {
  shell.trashItem = async (p) => process.getBuiltinModule('node:fs').rmSync(p, { force: true });
});

try {
  await settled();

  // ================= a clean PDF renamed while open
  await V(`return v.commands.execute('zoom:150').then(() => true)`);
  await E.view('v.reveal(2300)');
  await wait(1300);
  await mark(0);
  await until(E.dirty, 4000);
  await save();
  await until(async () => !(await E.dirty()), 15000);
  await settled();
  const beforeRename = fs.readFileSync(F('report.pdf'));
  await rename('annual report.pdf');
  r.note('a PDF renamed in Lampnote while open: the tab has the new name', (await title()) === 'annual report.pdf', await title());
  r.note('…the file is at the new name, and gone from the old one', fs.existsSync(F('annual report.pdf')) && !fs.existsSync(F('report.pdf')));
  r.note('…and it is still shown, where it was (page 3, 150%)', /^Page 3 of 5 · 150%/.test(await status()), await status());
  await mark(1);
  await until(E.dirty, 4000);
  await save();
  const savedIn = await until(async () => !(await E.dirty()), 15000);
  const afterSave = fs.existsSync(F('annual report.pdf')) ? fs.readFileSync(F('annual report.pdf')) : Buffer.alloc(0);
  r.note('a mark made after the rename is saved into the new name, by adding to its end', savedIn >= 0 && afterSave.length > beforeRename.length && keeps(beforeRename, afterSave), `${beforeRename.length} → ${afterSave.length} bytes`);
  r.note('…and the old name is not brought back', !fs.existsSync(F('report.pdf')), fs.readdirSync(work).filter((f) => /report/.test(f)));
  await settled();
  r.note('…read again from the new name, with both marks', (await marks()) === 2 && /of 5/.test(await status()), `${await marks()} marks; ${await status()}`);
  // Earlier saves follow the file.
  await E.menu('Menu', 'Earlier saves…');
  await until(() => L(() => !!document.querySelector('.palette')), 4000);
  const earlier = await L(() => [...document.querySelectorAll('.palette-list > *')].map((e) => e.textContent.trim()));
  r.note('its earlier saves went with it to the new name (both saves are listed)', earlier.length === 2, earlier.map((e) => e.slice(0, 40)));
  await h.page.keyboard.press('Escape');
  await wait(300);
  // How it was looked at follows too.
  await wait(1200);
  await L(() => void window.__lampnote.run('file.close'));
  await until(async () => !(await tabs()).includes('annual report.pdf'), 3000);
  await h.open('annual report.pdf');
  await settled();
  r.note('closed and opened again under the new name: at the same size and page', /^Page 3 of 5 · 150%/.test(await status()), await status());

  // ================= renamed with marks that are not saved
  await h.open('marked.pdf');
  await settled();
  const markedOriginal = fs.readFileSync(F('marked.pdf'));
  await mark(0);
  await until(E.dirty, 4000);
  await rename('marked later.pdf');
  r.note('a PDF renamed with unsaved marks: the marks are still there, still unsaved', (await title()) === 'marked later.pdf' && (await marks()) === 1 && (await E.dirty()), `${await title()}, ${await marks()} marks`);
  r.note('…the file only moved (byte for byte the same)', fs.existsSync(F('marked later.pdf')) && fs.readFileSync(F('marked later.pdf')).equals(markedOriginal) && !fs.existsSync(F('marked.pdf')));
  await save();
  await until(async () => !(await E.dirty()), 15000);
  const later = fs.readFileSync(F('marked later.pdf'));
  r.note('…Save writes them into the new name', later.length > markedOriginal.length && keeps(markedOriginal, later) && !fs.existsSync(F('marked.pdf')), `${markedOriginal.length} → ${later.length}`);

  // ================= its folder renamed
  await h.open('box/inside.pdf');
  await settled();
  const inside = fs.readFileSync(F('box/inside.pdf'));
  fs.renameSync(F('box'), F('crate')); // (as Explorer does it; then Lampnote is told the same way)
  fs.renameSync(F('crate'), F('box'));
  await rename('crate', h.file('box'));
  const where = await L(() => window.__lampnote.active()?.path ?? '');
  r.note('the folder of an open PDF renamed in Lampnote: the tab follows into it', /\/crate\/inside\.pdf$/.test(where) && fs.existsSync(F('crate/inside.pdf')), where);
  await mark(0);
  await until(E.dirty, 4000);
  await save();
  await until(async () => !(await E.dirty()), 15000);
  r.note('…and Save writes there (the old folder is not made again)', fs.existsSync(F('crate/inside.pdf')) && fs.readFileSync(F('crate/inside.pdf')).length > inside.length && !fs.existsSync(F('box')), fs.readdirSync(work).filter((f) => /box|crate/.test(f)));

  // ================= changed by another program while marks are not saved
  await h.open('outside.pdf');
  await settled();
  await mark(0);
  await until(E.dirty, 4000);
  await clearToasts();
  const other = pdf({ pages: pages('Rewritten', 4) });
  await wait(1100); // (so that its time on disk differs)
  fs.writeFileSync(F('outside.pdf'), other);
  await until(async () => (await toasts()).some((t) => /changed on disk/.test(t)), 6000);
  r.note('the PDF written again by another program while a mark is unsaved: said, and the mark stays on screen', (await toasts()).some((t) => /unsaved changes are kept/.test(t)) && (await marks()) === 1 && (await E.dirty()), await toasts());
  await h.app.evaluate((_e, f) => (globalThis.__pick = f), F('outside with marks.pdf'));
  await save();
  await until(async () => /changed on disk/i.test(await modalText()), 5000);
  const offer = await modalText();
  r.note('Save does not add to a file that is no longer the one the mark was made on: it offers a new PDF', /new PDF/i.test(offer), offer.slice(0, 160));
  await pressModal('Save as a new PDF…');
  await until(() => fs.existsSync(F('outside with marks.pdf')), 8000);
  r.note('…the other program\'s file is left exactly as it wrote it', fs.readFileSync(F('outside.pdf')).equals(other));
  const withMarks = fs.existsSync(F('outside with marks.pdf')) ? await pdfInfo(fs.readFileSync(F('outside with marks.pdf'))) : {};
  r.note('…and the new PDF has the pages as they were marked, with the mark', withMarks.pageCount === 3 && (withMarks.pages?.[0]?.annots ?? []).length === 1, `${withMarks.pageCount} pages, marks ${JSON.stringify(withMarks.pages?.[0]?.annots)}`);
  await wait(800);
  await h.app.evaluate(() => (globalThis.__pick = null));

  // ================= deleted by another program
  await h.open('gone.pdf');
  await settled();
  await mark(0);
  await until(E.dirty, 4000);
  await clearToasts();
  fs.rmSync(F('gone.pdf'));
  await until(async () => (await toasts()).some((t) => /deleted or moved/.test(t)), 6000);
  r.note('the PDF deleted by another program: said, and what is on screen stays (with its unsaved mark)', (await toasts()).some((t) => /deleted or moved/.test(t)) && (await marks()) === 1 && /^Page 1 of 2/.test(await status()), await toasts());
  await clearToasts();
  await h.app.evaluate((_e, f) => (globalThis.__pick = f), F('gone kept.pdf'));
  await save();
  await until(async () => fs.existsSync(F('gone kept.pdf')) || (await toasts()).length > 0 || !!(await modalText()), 6000);
  const goneOffer = await modalText();
  if (/new PDF/i.test(goneOffer)) await pressModal('Save as a new PDF…');
  await until(() => fs.existsSync(F('gone kept.pdf')), 8000);
  const kept = fs.existsSync(F('gone kept.pdf')) ? await pdfInfo(fs.readFileSync(F('gone kept.pdf'))) : {};
  r.note('…Save then offers a new PDF, so the mark is not lost', /deleted or moved/.test(goneOffer) && kept.pageCount === 2 && (kept.pages?.[0]?.annots ?? []).length === 1, `${JSON.stringify(await toasts())}; new file: ${kept.pageCount ?? 'none'} pages`);
  r.note('…and the deleted file is not made again under its old name', !fs.existsSync(F('gone.pdf')));
  await h.app.evaluate(() => (globalThis.__pick = null));
  await wait(600);

  // ================= deleted from Lampnote
  await h.open('bin.pdf');
  await settled();
  await L((p) => void window.__lampnote.run('file.delete', p), h.file('bin.pdf'));
  await until(async () => /Recycle Bin/.test(await modalText()), 3000);
  r.note('deleting an open PDF from Lampnote asks first, and names the Recycle Bin', /bin\.pdf will be moved to the Recycle Bin/.test(await modalText()), (await modalText()).slice(0, 120));
  await pressModal('Move to Recycle Bin');
  await until(async () => !(await tabs()).includes('bin.pdf'), 4000);
  r.note('…then its tab closes and the file is gone', !(await tabs()).includes('bin.pdf') && !fs.existsSync(F('bin.pdf')), await tabs());
  r.note('…and the tab that comes forward is drawn and answers', (await L(() => !!window.__lampnote.active())) && (await L(() => 1 + 1)) === 2, await title());

  // ================= a book renamed while open
  const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
  await h.open('story.epub');
  await until(async () => { const s = await st(); return !!s && s !== 'Opening…'; }, 15000);
  await rename('tale.epub');
  r.note('a book renamed while open: the tab follows', (await title()) === 'tale.epub' && fs.existsSync(F('tale.epub')), await title());
  await clearToasts();
  await wait(1100);
  fs.writeFileSync(F('tale.epub'), epub({ title: 'A Story, second printing', chapters: [1, 2, 3, 4].map((i) => ({ title: `Part ${i}`, body: prose(i, 10) })) }));
  await until(async () => (await toasts()).some((t) => /read again/.test(t)), 8000);
  await wait(1500);
  const problem = await L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])')?.textContent ?? '');
  r.note('…written again under its new name, it is read again from there (no "cannot be opened")', (await toasts()).some((t) => /tale\.epub was changed on disk and has been read again/.test(t)) && !problem && !!(await st()), `${JSON.stringify(await toasts())} ${problem}`);

  // ================= a picture renamed while open
  await h.open('pics/b.png');
  const picCount = () => L(() => document.querySelector('.editor-host.active .pic-count')?.textContent ?? '');
  await until(async () => (await picCount()) === '2 of 3', 6000);
  await rename('zz.png');
  await until(async () => (await picCount()) === '3 of 3', 4000);
  r.note('a picture renamed while open: it knows its new place among the pictures of its folder', (await title()) === 'zz.png' && (await picCount()) === '3 of 3', `${await title()}: ${await picCount()}`);
  await L(() => document.querySelector('.editor-host.active .pic-scroller, .editor-host.active .tv')?.focus());
  await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.focus?.());
  await wait(300);
  await h.page.keyboard.press('ArrowRight');
  await until(async () => (await title()) === 'a.png', 4000);
  r.note('…and Right arrow goes on from there (round to the first)', (await title()) === 'a.png', await title());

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
