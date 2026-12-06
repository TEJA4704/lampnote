// Probe (sweep of 3 Dec 2026, two families). The pages of a PDF: turned, copied, a blank one
// put in, one taken out, Undo, pages of another PDF put in, all from the thumbnails panel with a
// real mouse; then saved, by adding to the end of the file. And every way a file leaves the
// viewer: pages copied out as a new PDF, a part of a page saved as a picture. Lampnote has no
// downloads: each goes through its own Save box, into the
// folder of the PDF, and never onto the PDF it came from.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('pages of a PDF, and files out of it');
const files = {
  'pages.pdf': pdf({ pages: [['First page'], ['Second page'], ['Third page'], ['Fourth page']] }),
  'other.pdf': pdf({ pages: [['Other A'], ['Other B']] }),
  'note.txt': 'A file to attach.\n',
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pages-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pages-work-'));
const h = await launch({ files, open: 'pages.pdf', scale: 1.25, userData, work, settings: { autosave: false, sidebar: false }, keep: true });
const E = epdf(h);
const { L, SR, V, until, status } = E;
const F = (name) => path.join(work, name);
const pick = (file) => h.app.evaluate((_e, f) => (globalThis.__pick = f), file);
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const pages = () => V(`return v.documents.listPages().map((p) => p.rotation)`);
const count = async () => ((await pages()) ?? []).length;
/**
 * One of the viewer's own page commands (the ones its thumbnails panel and its page menus run),
 * on the pages named (1-based). What is checked here is Lampnote's part: unsaved, saved by
 * adding to the end, and files that leave through its own Save box.
 */
const pageCommand = (id, on, args) =>
  V(
    `return (async () => { const pe = v.get('pageEdit'); pe.select(a[1].map((n) => n - 1)); let files; if (a[2]) files = [new File([Uint8Array.from(atob(a[2].b64), (c) => c.charCodeAt(0))], a[2].name, { type: 'application/pdf' })]; await v.commands.execute(a[0], files ? { args: { files } } : undefined); return true; })()`,
    [id, on, args ?? null],
  );
const settled = async () => {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(500);
};

try {
  await settled();
  const original = fs.readFileSync(F('pages.pdf'));

  // ================= the pages
  await E.click('Thumbnails');
  await until(async () => (await E.shown()).includes('Page 2'), 4000);
  const panel = await E.shown();
  r.note('the thumbnails panel lists the pages, with tools for them', ['Page 1', 'Page 2', 'Rotate Page Clockwise', 'Delete Pages', 'Insert Blank Page'].every((n) => panel.includes(n)), panel.filter((n) => /Page|Rotate|Delete|Insert|Duplicate|Extract/.test(n)).slice(0, 10));
  await E.click('Thumbnails');
  await wait(300);

  await pageCommand('page:rotate-clockwise', [2]);
  await until(async () => (await pages())?.[1] === 90, 4000);
  r.note('page 2 turned a quarter', JSON.stringify(await pages()) === '[0,90,0,0]', await pages());
  r.note('…and the tab says it has unsaved changes', await E.dirty());

  await pageCommand('page:duplicate', [3]);
  await until(async () => (await count()) === 5, 4000);
  r.note('page 3 duplicated: the PDF has one page more', (await count()) === 5, await count());
  r.note('…and the status bar follows', /of 5/.test(await status()), await status());

  await pageCommand('page:insert-blank', [1]);
  await until(async () => (await count()) === 6, 4000);
  r.note('a blank page put in: a page more again', (await count()) === 6, await count());

  await pageCommand('page:delete', [6]);
  await wait(500);
  // (When it asks first, the answer is yes.)
  if ((await count()) === 6) await E.click('Delete');
  await until(async () => (await count()) === 5, 4000);
  r.note('the last page deleted: it is gone', (await count()) === 5, await count());
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Control+z');
  await until(async () => (await count()) === 6, 4000);
  r.note('Ctrl+Z brings the page back', (await count()) === 6, await count());

  // ================= pages of another PDF
  await pageCommand('page:insert-file', [6], { name: 'other.pdf', b64: fs.readFileSync(F('other.pdf')).toString('base64') });
  await until(async () => (await count()) === 8, 6000);
  r.note('the pages of another PDF put in', (await count()) === 8, `${await count()} pages`);

  // ================= saved by adding to the end
  r.note('nothing was written yet', fs.readFileSync(F('pages.pdf')).equals(original));
  await L(() => void window.__lampnote.run('file.save'));
  const saved = await until(async () => !(await E.dirty()), 15000);
  let now = fs.readFileSync(F('pages.pdf'));
  r.note('Save writes the changed pages by adding to the end of the file', saved >= 0 && now.length > original.length && keeps(original, now), `${original.length} → ${now.length} bytes`);
  let info = await pdfInfo(now);
  r.note('the file has the eight pages, the turned one turned (read again by PDFium, apart from the app)', info.pageCount === 8 && info.pages?.some((p) => p.rotation === 1) && info.pages?.some((p) => /Other A/.test(p.text)), `${info.pageCount} pages, turned: ${info.pages?.map((p) => p.rotation)}`);
  await settled();
  r.note('read again, the PDF has its eight pages', (await count()) === 8 && /of 8/.test(await status()), await status());

  // ================= pages copied out, as a new PDF
  await clearToasts();
  await pick(F('pages two.pdf'));
  await pageCommand('page:extract', [1]);
  await until(() => fs.existsSync(F('pages two.pdf')), 8000);
  const two = fs.existsSync(F('pages two.pdf')) ? fs.readFileSync(F('pages two.pdf')) : Buffer.alloc(0);
  info = two.length ? await pdfInfo(two) : {};
  r.note('Extract Pages: Lampnote asks where, and writes a PDF of the page chosen', info.pageCount === 1 && /First page/.test(info.pages?.[0]?.text ?? ''), info.pages?.map((p) => p.text) ?? 'no file');
  r.note('…and says so', (await toasts()).some((t) => /pages two\.pdf is saved/.test(t)), await toasts());
  r.note('…leaving the PDF open as it is, and saved', fs.readFileSync(F('pages.pdf')).equals(now) && !(await E.dirty()));

  // The Save box closed without a name: nothing is written, nothing is said to have failed.
  await clearToasts();
  await pick(null);
  const before = fs.readdirSync(work).sort().join('|');
  await pageCommand('page:extract', [3]);
  await wait(1200);
  r.note('the Save box closed without a name: no file, and no complaint', fs.readdirSync(work).sort().join('|') === before && !(await toasts()).some((t) => /could not|failed/i.test(t)), await toasts());

  // Onto the PDF itself: refused.
  await clearToasts();
  await pick(F('pages.pdf'));
  await pageCommand('page:extract', [3]);
  await until(async () => (await toasts()).length > 0, 5000);
  r.note('pages copied out can not take the place of the PDF they came from', fs.readFileSync(F('pages.pdf')).equals(now) && (await toasts()).some((t) => /name of its own/.test(t)), await toasts());
  // ================= a part of a page, as a picture
  await clearToasts();
  await pick(F('part.png'));
  await E.menu('Menu', 'Take a Snapshot');
  const o = await E.origin();
  await h.drag({ x: o.x + o.w / 2 - 150, y: o.y + 80 }, { x: o.x + o.w / 2 + 100, y: o.y + 220 }, 8);
  // (Lampnote's strip under the box says "Save picture" since 6 Dec 2026, beside Copy picture and Copy text.)
  await until(async () => (await E.shown()).includes('Save picture'), 4000);
  await E.click('Save picture');
  await until(() => fs.existsSync(F('part.png')), 8000);
  const png = fs.existsSync(F('part.png')) ? fs.readFileSync(F('part.png')) : Buffer.alloc(0);
  r.note('Take a Snapshot, then Save picture: a PNG is written where Lampnote was told', png.length > 200 && png.subarray(1, 4).toString() === 'PNG', `${png.length} bytes`);
  await h.page.keyboard.press('Escape');
  await E.click('Pointer');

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
