// Probe (3 Dec 2026, the owner's word "add the basic text editing"): Edit text changes the
// PDF's own words, as a person does it with the mouse and the keyboard. A piece's words changed,
// a piece emptied (gone), a new line added where the page is clicked, letters of other
// alphabets that the PDF's font cannot draw (refused in plain words, nothing changed), Undo
// with Ctrl+Z and the bar's button, Esc, the right-click way in. Then Save: the file as it was,
// with the changes added to its end, and a mark and a changed title made before the text kept
// too. A turned page (the new line where it was clicked) and a PDF locked with a password (it
// stays locked).
//
// 4 Dec 2026, after the owner's report on his own book ("edit is not working"): with the
// Thumbnails panel open Edit text did nothing at all, and a book that places every letter apart
// (a hand-written look) gave single letters to edit. Now: a line written letter by letter, each
// leaning a little, is changed as one line, with the panel open; a page with no words of its own
// (a scan) says so; a refusal says what Edit text can do and what a full PDF editor is for.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { lockedPdf, pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report("editing a PDF's own text");
const PASS = 'open sesame 42';
const original = pdf({
  pages: [
    ['Hello world', 'Second line here', 'Third line to remove', 'alpha beta gamma', 'keep this line'],
    ['Turned page words', 'more words on it'],
  ],
  rotate: [0, 90],
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-textedit-'));
/** A PDF written object by object (latin1), for what the fixtures do not make. */
function rawPdf(objects) {
  let out = '%PDF-1.7\n';
  const offsets = {};
  const size = Math.max(...Object.keys(objects).map(Number)) + 1;
  for (const [n, body] of Object.entries(objects)) {
    offsets[n] = Buffer.byteLength(out, 'latin1');
    out += `${n} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) out += `${String(offsets[n] ?? 0).padStart(10, '0')} 00000 ${offsets[n] !== undefined ? 'n' : 'f'} \n`;
  out += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const stream = (dict, body) => `<< ${dict} /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`;
// "Hello world" written letter by letter, each letter leaning up to 3 degrees and a little up or
// down (as a hand-written book is made), then a plain line; a second page that is only a picture.
// (Each letter where Helvetica's own widths put it, in thousandths of the size.)
const WIDTHS = { H: 722, e: 556, l: 222, o: 556, ' ': 278, w: 722, r: 333, d: 556 };
let along = 72;
const leaning = [...'Hello world']
  .map((ch, i) => {
    const x = along;
    along += (WIDTHS[ch] * 18) / 1000;
    if (ch === ' ') return '';
    const a = (((i % 3) - 1) * 3 * Math.PI) / 180;
    const [c, sn] = [Math.cos(a), Math.sin(a)].map((v) => Number(v.toFixed(4)));
    return `BT /F1 18 Tf ${c} ${sn} ${-sn} ${c} ${x.toFixed(2)} ${700 + (i % 2 ? 0.8 : -0.6)} Tm (${ch}) Tj ET`;
  })
  .filter(Boolean)
  .join('\n');
const letters = rawPdf({
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  4: stream('', `${leaning}\nBT /F1 14 Tf 72 650 Td (A plain line below) Tj ET`),
  5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  6: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im 8 0 R >> >> /Contents 7 0 R >>',
  7: stream('', 'q 400 0 0 500 100 150 cm /Im Do Q'),
  8: stream('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8', '\x40\x80\xc0\x60'),
});
const lockedBytes = lockedPdf(pdf({ pages: [['Locked words here', 'second locked line']] }), PASS, tmp);
const files = { 'doc.pdf': original, 'letters.pdf': letters, 'marks.pdf': pdf({ pages: [['Marked page text', 'another line']] }), ...(lockedBytes ? { 'locked.pdf': lockedBytes } : {}) };
const h = await launch({ files, open: 'doc.pdf', scale: 1.25, settings: { autosave: false, sidebar: false } });
const E = epdf(h);
const { L, V, until } = E;
const bar = () => L(() => !!document.querySelector('.editor-host.active .pdf-text-bar'));
const editor = () => L(() => document.querySelector('.editor-host.active .pdf-text-editor')?.value ?? null);
const hover = () => L(() => { const b = document.querySelector('.editor-host.active .pdf-text-hover'); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height }; });
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const fileNow = (name = 'doc.pdf') => fs.readFileSync(h.file(name));
const settled = async () => {
  await E.ready();
  await until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(500);
};
const centre = (b) => ({ x: b.x + Math.min(b.w / 2, 30), y: b.y + b.h / 2 });
/** Click a word with the real mouse; the box to type in opens. */
async function clickWord(word, pageIndex = null) {
  const b = await E.word(word, pageIndex);
  if (!b) return `"${word}" is not on the page`;
  const c = centre(b);
  await h.page.mouse.move(c.x - 20, c.y - 8, { steps: 3 });
  await h.page.mouse.move(c.x, c.y, { steps: 3 });
  await wait(250);
  await h.page.mouse.click(c.x, c.y);
  await until(async () => (await editor()) !== null, 3000);
  return '';
}
/** Type into the open box (all its words replaced) and press Enter. */
async function typeIn(text) {
  await h.page.keyboard.press('Control+A');
  if (text) await h.page.keyboard.type(text, { delay: 12 });
  else await h.page.keyboard.press('Backspace');
  await h.page.keyboard.press('Enter');
}
// (While the PDF is read again after a change, its words cannot be looked up: not known yet.)
const has = (word, pageIndex = null) => E.word(word, pageIndex).then((b) => !!b, () => undefined);
const shows = (word, yes = true, limit = 8000) => until(async () => (await has(word)) === yes, limit, 200).then((t) => t >= 0);

try {
  await settled();

  // ================= in: Edit → Edit text
  const rows = await (async () => {
    await E.click('Edit');
    await wait(300);
    return E.shown();
  })();
  r.note('Edit → "Edit text" is the first thing under Edit', rows.includes('Edit text'), rows.slice(0, 12));
  await E.click('Edit text');
  await until(bar, 3000);
  r.note('…it shows a bar that says what a click does, with Undo and Done', await bar(), await L(() => document.querySelector('.pdf-text-bar')?.textContent));

  // ================= the piece under the mouse
  const hello = await E.word('Hello');
  await h.page.mouse.move(hello.x + 5, hello.y + hello.h / 2, { steps: 4 });
  await until(async () => !!(await hover()), 3000);
  const hb = await hover();
  r.note('the mouse over words: a thin box around that line of the PDF', !!hb && hb.x <= hello.x + 2 && hb.x + hb.w >= hello.x + hello.w - 2 && Math.abs(hb.y + hb.h / 2 - (hello.y + hello.h / 2)) < hello.h, { hb, hello });

  // ================= change a piece's words
  r.note('a click on words opens a box with those words in it', (await clickWord('Hello')) === '' && (await editor()) === 'Hello world', await editor());
  await typeIn('Hello Lampnote');
  const changedShown = await shows('Lampnote');
  r.note('…typed and Enter: the page shows the new words at once', changedShown && !(await has('world')));
  r.note('…the tab is unsaved, and the file is not touched yet', (await E.dirty()) && fileNow().equals(original));
  r.note('…and Edit text is still on (for the next change)', await bar());

  // ================= a piece emptied: gone
  await clickWord('Third');
  await typeIn('');
  r.note('a piece emptied and Enter: it is gone from the page', await shows('Third', false));

  // ================= a new line where the page is clicked
  let spot = null;
  await until(async () => !!(spot = await E.onScreen(0, { x: 300, y: 230, width: 1, height: 1 })), 5000);
  await h.page.mouse.click(spot.x, spot.y);
  await until(async () => (await editor()) !== null, 3000);
  r.note('a click where there are no words opens an empty box (a new line)', (await editor()) === '');
  await typeIn('A brand new line');
  const added = (await shows('brand')) ? await E.word('A brand') : null;
  r.note('…typed and Enter: the new line is on the page where it was clicked', !!added && Math.abs(added.x - spot.x) < 12 && Math.abs(added.y + added.h / 2 - spot.y) < 14, { added, spot });

  // ================= accents
  await clickWord('alpha');
  await typeIn('café crème Übung');
  r.note('words with accents (é, è, Ü): changed in the PDF\'s own font', await shows('crème'));

  // ================= letters the font cannot draw
  await clearToasts();
  await clickWord('Second');
  await typeIn('తెలుగు అక్షరాలు');
  await until(async () => (await toasts()).some((t) => /not changed/.test(t)), 8000);
  const refusal = (await toasts()).find((t) => /not changed/.test(t)) ?? '';
  r.note('letters of another alphabet the font cannot draw: refused, in plain words, naming them', /not changed/.test(refusal) && /letters/.test(refusal) && /త|అ/.test(refusal), refusal.slice(0, 220));
  r.note('…and it says what Edit text can do, and that a full PDF editor is for more', /only where it can do so exactly/.test(refusal) && /full PDF editor/.test(refusal));
  r.note('…and the words stay as they were', (await has('Second')) && (await E.dirty()));

  // ================= Undo: Ctrl+Z (the keyboard is not in a box) and the bar's button
  await h.page.keyboard.press('Control+Z');
  r.note('Ctrl+Z undoes the last change (the accents)', (await shows('alpha')) && !(await has('crème')));
  await L(() => [...document.querySelectorAll('.pdf-text-bar button')].find((b) => b.textContent.trim() === 'Undo')?.click());
  r.note("the bar's Undo undoes the one before (the new line)", await shows('brand', false));
  r.note('…two changes are left: still unsaved', (await E.dirty()) && (await has('Lampnote')) && !(await has('Third')));

  // ================= Esc in the box: nothing changed; Esc after: Edit text ends
  await clickWord('keep');
  await h.page.keyboard.type('xyz');
  await h.page.keyboard.press('Escape');
  await wait(400);
  r.note('Esc in the box: it closes and nothing is changed', (await editor()) === null && (await has('keep this line')) && (await bar()));
  await h.page.keyboard.press('Escape');
  await until(async () => !(await bar()), 3000);
  r.note('Esc again: Edit text ends (the bar is gone)', !(await bar()));
  const k = await E.word('keep');
  await h.page.mouse.click(k.x + 5, k.y + k.h / 2);
  await wait(500);
  r.note('…and a click on words opens nothing now', (await editor()) === null);

  // ================= the right-click way in
  await h.page.mouse.click(k.x + 5, k.y + k.h / 2, { button: 'right' });
  await until(() => L(() => !!document.querySelector('.menu[role="menu"]')), 3000);
  const menuHas = await L(() => [...document.querySelectorAll('.menu [role="menuitem"], .menu button, .menu .menu-item')].map((b) => b.textContent.trim()));
  await L(() => [...document.querySelectorAll('.menu *')].find((b) => b.children.length === 0 && /^Edit the text here/.test(b.textContent.trim()))?.click());
  await until(async () => (await editor()) !== null, 3000);
  r.note('right-click on words → "Edit the text here…": the box opens with those words', (await editor()) === 'keep this line', { menu: menuHas.slice(0, 6), box: await editor() });
  await h.page.keyboard.press('Escape');
  await wait(300);
  await h.page.keyboard.press('Escape');
  await until(async () => !(await bar()), 3000);

  // ================= a turned page: the new line where it was clicked
  await V(`v.get('stage').goToPage(1, { behavior: 'instant' }); return true`);
  await wait(900);
  await E.click('Edit');
  await E.click('Edit text');
  await until(bar, 3000);
  const turned = await E.word('Turned', 1);
  const spot2 = turned && { x: turned.x + turned.w / 2 + 60, y: turned.y + 140 };
  if (spot2) {
    await h.page.mouse.click(spot2.x, spot2.y);
    await until(async () => (await editor()) !== null, 3000);
    await typeIn('Sideways');
  }
  const side = (await shows('Sideways')) ? await E.word('Sideways') : null;
  r.note('a page turned a quarter: the new line starts where it was clicked', !!side && Math.hypot(side.x + side.w / 2 - spot2.x, side.y - spot2.y) < Math.max(side.w, side.h) + 14, { side, spot2 });
  await h.page.keyboard.press('Escape');
  await until(async () => !(await bar()), 3000);

  // ================= Save: added to the end
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  const saved = fileNow();
  const info = await pdfInfo(saved);
  const text0 = info.pages?.[0]?.text ?? '';
  r.note('Save: the file as it was, with the changes added to its end', keeps(original, saved) && saved.length > original.length, `${original.length} → ${saved.length}`);
  r.note('…read by a fresh PDFium: the new words, the emptied line gone, the rest as it was', /Hello Lampnote/.test(text0) && !/Third line/.test(text0) && /alpha beta gamma/.test(text0) && /keep this line/.test(text0) && /Sideways/.test(info.pages?.[1]?.text ?? ''), text0);
  await settled();
  await E.click('Edit');
  await E.click('Edit text');
  await until(bar, 3000);
  await clearToasts();
  await h.page.keyboard.press('Control+Z');
  await wait(400);
  r.note('after Save, Ctrl+Z in Edit text: "No change to the text to undo", the file as saved', (await toasts()).some((t) => /No change to the text to undo/.test(t)) && fileNow().equals(saved) && !(await E.dirty()));
  await h.page.keyboard.press('Escape');

  // ================= a mark and a changed title first, then the text: all of it saved
  await h.open('marks.pdf');
  await settled();
  const marksBefore = fileNow('marks.pdf');
  await V(`return v.get('annotation').create(0, { subtype: 'square', box: { x: 300, y: 500, width: 80, height: 40 } }).then(() => true)`);
  await until(() => E.dirty(), 4000);
  await E.menu('Menu', 'Document properties…');
  await until(() => L(() => !!document.querySelector('.modal .props-row')), 3000);
  await L(() => {
    const i = [...document.querySelectorAll('.modal input')].find((x) => x.getAttribute('aria-label') === 'Title');
    i.value = 'Marks and words';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Change').click();
  });
  await wait(500);
  await E.click('Edit');
  await E.click('Edit text');
  await until(bar, 3000);
  await clickWord('Marked');
  await typeIn('Marked and edited');
  await shows('edited');
  await h.page.keyboard.press('Escape');
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  const mSaved = fileNow('marks.pdf');
  const mInfo = await pdfInfo(mSaved);
  const titled = mSaved.includes(Buffer.from('Marks and words', 'latin1')) || mSaved.includes(Buffer.from('Marks and words', 'utf16le').swap16());
  r.note('a mark and a new title made before the text change: all three saved, added to the end', keeps(marksBefore, mSaved) && /Marked and edited/.test(mInfo.pages?.[0]?.text ?? '') && (mInfo.pages?.[0]?.annots ?? []).length > 0 && titled, { text: mInfo.pages?.[0]?.text, annots: mInfo.pages?.[0]?.annots, titled });

  // ================= a PDF locked with a password stays locked
  if (!lockedBytes) {
    r.note('a PDF locked with a password (not checked: pypdf is not here to lock one)', null);
  } else {
    await h.open('locked.pdf');
    await until(() => L(() => !!document.querySelector('.modal-body input')), 8000);
    const pw = await h.page.$('.modal-body input');
    await pw.fill(PASS);
    await L(() => document.querySelector('.modal button.primary')?.click());
    await settled();
    await E.click('Edit');
    await E.click('Edit text');
    await until(bar, 3000);
    await clickWord('Locked');
    await typeIn('Locked but changed');
    await shows('changed');
    await h.page.keyboard.press('Escape');
    await L(() => void window.__lampnote.run('file.save'));
    await until(async () => !(await E.dirty()), 15000);
    const lSaved = fileNow('locked.pdf');
    const open = await pdfInfo(lSaved);
    const withPw = await pdfInfo(lSaved, PASS);
    r.note('a PDF locked with a password: the words changed, added to its end, and it is still locked', keeps(lockedBytes, lSaved) && !!open.error && /Locked but changed/.test(withPw.pages?.[0]?.text ?? ''), { open: open.error ? 'locked' : 'OPEN', text: withPw.pages?.[0]?.text ?? withPw.error });
  }

  // ================= letters placed one by one, with the Thumbnails panel open; a page of no words
  await h.open('letters.pdf');
  await settled();
  const lettersBefore = fileNow('letters.pdf');
  await E.click('Thumbnails');
  await wait(900);
  await E.click('Edit');
  await E.click('Edit text');
  await until(bar, 3000);
  const opened = await clickWord('Hello');
  r.note('with the Thumbnails panel open, a click on a line written letter by letter opens the whole line', opened === '' && (await editor()) === 'Hello world', opened || (await editor()));
  await typeIn('Hello Lampnote');
  r.note('…changed as one line: the new words on the page', await shows('Lampnote'));
  await clearToasts();
  // (After a change the PDF is read again and the view goes back to its place a moment later:
  // page 2 is asked for until it is the page shown.)
  await until(async () => {
    await V(`v.get('stage').goToPage(1, { behavior: 'instant' }); return true`);
    await wait(400);
    return /^Page 2 /.test(await E.status());
  }, 8000, 300);
  let blank = null;
  await until(async () => !!(blank = await E.onScreen(1, { x: 300, y: 300, width: 1, height: 1 })), 5000);
  await h.page.mouse.click(blank.x, blank.y);
  await until(async () => (await toasts()).some((t) => /no words Lampnote can change/.test(t)), 5000);
  r.note('a click on a page with no words of its own (a picture of text): it says so, in plain words', (await toasts()).some((t) => /no words Lampnote can change/.test(t) && /scanned/.test(t)), (await toasts()).slice(-1)[0]?.slice(0, 160));
  r.note('…and a new line can still be added there', (await editor()) === '');
  await h.page.keyboard.press('Escape');
  await wait(300);
  await h.page.keyboard.press('Escape');
  await until(async () => !(await bar()), 3000);
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  const lSaved2 = fileNow('letters.pdf');
  const lInfo = await pdfInfo(lSaved2);
  r.note('…saved: the line as one, the rest as it was, added to the end', keeps(lettersBefore, lSaved2) && /Hello Lampnote/.test(lInfo.pages?.[0]?.text ?? '') && !/Hello world/.test(lInfo.pages?.[0]?.text ?? '') && /A plain line below/.test(lInfo.pages?.[0]?.text ?? ''), lInfo.pages?.[0]?.text);

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
