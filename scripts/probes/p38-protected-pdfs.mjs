// Probe (sweep of 3 Dec 2026, rare family: PDFs protected with a password, in the rest of the
// app). A password with spaces and letters of other alphabets; the wrong one many times, then
// Cancel; the same protected PDF side by side; its colours changed; renamed while open; going
// back to an earlier save; and every PDF that is MADE from a protected one (a clean copy, pages
// copied out, a blacked-out copy): it keeps the password, or the person is told that it does
// not, never an open copy made in silence. Then Lampnote closed and started again with a
// protected PDF among the tabs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('PDFs protected with a password');
const PASS = 'open sesame 42';
const ODD = 'pässwörd తెలుగు 🔑 x';
const lines = (tag) => [[`${tag} one`, 'alpha beta gamma delta', 'secret words here'], [`${tag} two`], [`${tag} three`], [`${tag} four`]];
const files = { 'note.md': '# Notes\n', 'plain.pdf': pdf({ pages: lines('Plain') }), 'other.pdf': pdf({ pages: lines('Other') }) };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pw-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pw-work-'));
const settings = { autosave: false, sidebar: false };
let h = await launch({ files, open: 'plain.pdf', scale: 1.25, userData, work, settings, keep: true });
let E = epdf(h);
const F = (name) => path.join(work, name);
const bytes = (name) => fs.readFileSync(F(name));
const L = (fn, a) => E.L(fn, a);
const title = () => L(() => window.__lampnote.active()?.title ?? null);
const tabs = () => L(() => window.__lampnote.docs.map((d) => d.title));
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const modal = () => L(() => !!document.querySelector('.modal'));
const modalText = () => L(() => document.querySelector('.modal')?.textContent ?? '');
const problem = () => L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])')?.textContent ?? '');
const pick = (file) => h.app.evaluate((_e, f) => (globalThis.__pick = f), file);
async function modalFill(...values) {
  const inputs = await h.page.$$('.modal-body input');
  for (const [i, v] of values.entries()) await inputs[i].fill(v);
  await wait(100);
}
const press = (name) =>
  L((name) => {
    const b = [...document.querySelectorAll('.modal button')].find((b) => b.offsetParent && b.textContent.trim() === name);
    b?.click();
    return !!b;
  }, name);
const primary = () => L(() => { const b = document.querySelector('.modal button.primary'); b?.click(); return b?.textContent.trim() ?? null; });
const settled = async () => {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(400);
};
const mark = (page = 0) => E.V(`return v.get('annotation').create(a, { subtype: 'square', box: { x: 300, y: 500, width: 80, height: 40 } }).then(() => true)`, page);
const marks = () => E.V(`try { return v.get('annotation').list().length } catch { return -1 }`);
const locked = async (name, pass) => {
  if (!fs.existsSync(F(name))) return 'no file';
  const without = await pdfInfo(bytes(name));
  const withIt = await pdfInfo(bytes(name), pass);
  return without.error && withIt.pageCount ? `locked, ${withIt.pageCount} pages` : without.pageCount ? `OPEN TO ANYONE, ${without.pageCount} pages` : `unreadable: ${withIt.error}`;
};
/** Open a protected PDF and type its password. */
async function unlock(name, pass) {
  await h.open(name);
  await E.until(modal, 8000);
  await modalFill(pass);
  await primary();
  await settled();
}

try {
  await settled();

  // ================= making one: the box for a new password
  await pick(F('locked.pdf'));
  await E.menu('Menu', 'Protect a copy with a password…');
  await E.until(modal, 5000);
  await modalFill('one', 'two');
  await primary();
  await wait(500);
  r.note('two different passwords typed: refused, and nothing is made', (await modal()) && !fs.existsSync(F('locked.pdf')), (await modalText()).slice(0, 160));
  await modalFill('', '');
  await primary();
  await wait(500);
  r.note('no password typed: refused, and nothing is made', (await modal()) && !fs.existsSync(F('locked.pdf')));
  await modalFill(PASS, PASS);
  await primary();
  await E.until(() => fs.existsSync(F('locked.pdf')), 20000);
  r.note('a password typed twice the same: the protected copy is made', (await locked('locked.pdf', PASS)).startsWith('locked'), await locked('locked.pdf', PASS));
  await E.until(async () => (await title()) === 'locked.pdf', 6000);
  await E.until(modal, 6000);

  // ================= the wrong password, many times, then Cancel
  let asked = 0;
  for (const wrong of ['x', 'open sesame', 'OPEN SESAME 42', ' open sesame 42', 'open sesame 42 ']) {
    await modalFill(wrong);
    await primary();
    await wait(700);
    if ((await modal()) && /wrong|not the password|did not open/i.test(await modalText())) asked++;
  }
  r.note('five wrong passwords (also with other capitals, or a space before or after): each time it says so and asks again', asked === 5, `${asked} of 5; ${(await modalText()).slice(0, 100)}`);
  await press('Cancel');
  await wait(700);
  r.note('Cancel: the tab says in plain words that the PDF is protected, and how to try again', /protected with a password/.test(await problem()), await problem());
  await h.open('plain.pdf');
  await settled();
  r.note('…and the other tabs work as before', /^Page 1 of 4/.test(await E.status()), await E.status());
  // Opened again from its tab closed: asks again.
  await h.open('locked.pdf');
  await L(() => void window.__lampnote.run('file.close'));
  await wait(500);
  await unlock('locked.pdf', PASS);
  r.note('closed and opened again: it asks again, and the right password opens it', /^Page 1 of 4/.test(await E.status()), await E.status());

  // ================= a password of other alphabets
  await h.open('plain.pdf');
  await settled();
  await pick(F('odd.pdf'));
  await E.menu('Menu', 'Protect a copy with a password…');
  await E.until(modal, 5000);
  await modalFill(ODD, ODD);
  await primary();
  await E.until(() => fs.existsSync(F('odd.pdf')), 20000);
  await E.until(async () => (await title()) === 'odd.pdf', 6000);
  await E.until(modal, 6000);
  await modalFill(ODD);
  await primary();
  await settled();
  r.note('a password with spaces, an umlaut, Telugu letters and an emoji: the copy opens with it in Lampnote', /^Page 1 of 4/.test(await E.status()), `${await E.status()} ${await problem()}`);
  r.note('…and only with it (read apart from the app)', (await locked('odd.pdf', ODD)).startsWith('locked'), await locked('odd.pdf', ODD));
  await L(() => void window.__lampnote.run('file.close'));
  await wait(400);

  // ================= side by side, and other colours
  await h.open('locked.pdf');
  await settled();
  await L(() => void window.__lampnote.run('view.split'));
  const viewers = () => L(() => document.querySelectorAll('.editor-host.active embedpdf-viewer').length);
  await E.until(async () => (await viewers()) === 2, 8000);
  const secondDrawn = await E.until(() => L(() => !!document.querySelector('.editor-host.active .split-pane embedpdf-viewer')?.shadowRoot?.querySelector('img[src^="blob:"]')), 10000);
  r.note('the protected PDF side by side: the second view opens without asking for the password again', secondDrawn >= 0 && !(await modal()), `${await modalText()}`.slice(0, 80));
  if (await modal()) {
    await modalFill(PASS);
    await primary();
    await wait(800);
  }
  await L(() => void window.__lampnote.run('view.split'));
  await E.until(async () => (await viewers()) === 1, 4000);
  await E.view('v.reveal(2000)');
  await wait(600);
  await L(() => window.__lampnote.setSetting('pdfOriginalColours', true));
  await wait(2500);
  r.note('other page colours (the PDF is read again for them): no second question, and the same page', !(await modal()) && /^Page 3 of 4/.test(await E.status()), `${await E.status()} ${(await modalText()).slice(0, 60)}`);
  await L(() => window.__lampnote.setSetting('pdfOriginalColours', false));
  await wait(2500);
  if (await modal()) {
    await modalFill(PASS);
    await primary();
    await wait(800);
  }

  // ================= renamed while open, then a mark saved, then back
  await L(() => void window.__lampnote.run('file.rename'));
  await E.until(() => L(() => !!document.querySelector('.modal input.field')), 3000);
  await L(() => { const i = document.querySelector('.modal input.field'); i.value = 'vault.pdf'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await h.page.keyboard.press('Enter');
  await E.until(async () => /Rename to/.test(await modalText()), 3000);
  await press('Rename');
  await wait(900);
  const vault = bytes('vault.pdf');
  await mark(2);
  await E.until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.save'));
  const saved = await E.until(async () => !(await E.dirty()), 15000);
  await wait(1200);
  r.note('renamed while open, then a mark saved: added to the end of the renamed file, with no question', saved >= 0 && keeps(vault, bytes('vault.pdf')) && bytes('vault.pdf').length > vault.length && !(await modal()), `${vault.length} → ${bytes('vault.pdf').length}; ${(await modalText()).slice(0, 60)}`);
  r.note('…still protected on disk', (await locked('vault.pdf', PASS)).startsWith('locked'), await locked('vault.pdf', PASS));
  await settled();
  await E.menu('Menu', 'Earlier saves…');
  await E.until(() => L(() => !!document.querySelector('.palette')), 4000);
  await h.page.click('.palette-list > *:nth-child(1)');
  await E.until(modal, 3000);
  await primary();
  await E.until(() => bytes('vault.pdf').length === vault.length, 10000);
  await wait(1500);
  r.note('going back to before that save: the protected PDF is exactly as it was, and is read again without a question', bytes('vault.pdf').equals(vault) && !(await modal()) && (await marks()) === 0, `${bytes('vault.pdf').length} bytes; marks ${await marks()}`);

  // ================= PDFs made from a protected one
  await settled();
  await clearToasts();
  await pick(F('vault clean.pdf'));
  await E.menu('Menu', 'Save a clean copy…');
  await E.until(modal, 4000);
  const cleanSays = await modalText();
  await primary();
  await E.until(() => fs.existsSync(F('vault clean.pdf')), 15000);
  await wait(1200);
  const cleanState = await locked('vault clean.pdf', PASS);
  r.note('a clean copy of a protected PDF keeps the password (it is not an open copy made in silence)', cleanState.startsWith('locked'), `${cleanState}; the box said: ${cleanSays.slice(0, 200)}`);
  // The copy opened in a tab of its own: whatever it asks is answered, then back to the vault.
  if (await modal()) {
    await modalFill(PASS);
    await primary();
    await wait(900);
  }
  await h.open('vault.pdf');
  await settled();

  await clearToasts();
  await pick(F('vault page.pdf'));
  await E.V(`return (async () => { const pe = v.get('pageEdit'); pe.select([1]); await v.commands.execute('page:extract'); return true; })()`);
  await E.until(() => fs.existsSync(F('vault page.pdf')), 15000);
  await wait(800);
  const pageState = await locked('vault page.pdf', PASS);
  const pageSaid = await toasts();
  r.note('pages copied out of a protected PDF: the new PDF has the same password, and Lampnote says so', pageState.startsWith('locked') && pageSaid.some((t) => /protected with the same password/.test(t)), `${pageState}; said: ${JSON.stringify(pageSaid)}`);

  // Blacked out: a new PDF, which keeps the password.
  await h.open('vault.pdf');
  await settled();
  await E.view('v.reveal(0)');
  await wait(500);
  await E.click('Redact');
  await E.click('Mark for Redaction');
  const w = await E.word('secret', 0);
  if (w) await h.drag({ x: w.x + 1, y: w.y + w.h / 2 }, { x: w.x + w.w - 1, y: w.y + w.h / 2 }, 8);
  await E.until(async () => (await E.V(`return v.get('redaction').getPendingCount()`)) === 1, 4000);
  await E.click('Redactions');
  await E.click('Apply Redactions');
  await E.click('Apply');
  const applied = (await E.until(async () => (await E.V(`return v.get('redaction').getPendingCount()`)) === 0, 6000)) >= 0;
  await E.click('Close');
  await E.until(E.dirty, 5000);
  await pick(F('vault blacked.pdf'));
  await L(() => void window.__lampnote.run('file.save'));
  await E.until(modal, 5000);
  await primary();
  await E.until(() => fs.existsSync(F('vault blacked.pdf')), 15000);
  await wait(1200);
  const blackState = await locked('vault blacked.pdf', PASS);
  r.note('a blacked-out copy of a protected PDF keeps the password', blackState.startsWith('locked'), `${blackState} (applied: ${applied})`);
  if (fs.existsSync(F('vault blacked.pdf'))) {
    const info = await pdfInfo(bytes('vault blacked.pdf'), blackState.startsWith('locked') ? PASS : undefined);
    r.note('…and the blacked-out word is not in it', !!info.pages && !/secret/.test(info.pages[0].text), info.pages?.[0]?.text.slice(0, 80) ?? info.error);
  }
  if (await modal()) {
    await modalFill(PASS);
    await primary();
    await wait(900);
  }
  r.note('vault.pdf itself is as it was, byte for byte', bytes('vault.pdf').equals(vault));
  const leaked = [];
  for (const f of fs.readdirSync(userData, { recursive: true })) {
    const full = path.join(userData, String(f));
    try {
      if (fs.statSync(full).isFile() && fs.statSync(full).size < 20e6) {
        const b = fs.readFileSync(full);
        if (b.includes(PASS) || b.includes(ODD)) leaked.push(String(f));
      }
    } catch {
      /* in use */
    }
  }
  r.note('neither password is written anywhere in the app data folder', leaked.length === 0, leaked);
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the first part ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  // Closed as a person closes it (tabs are remembered), with nothing unsaved.
  await L(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}

// ================= closed and started again, with a protected PDF among the tabs
h = await launch({ files: {}, open: 'other.pdf', scale: 1.25, userData, work, settings, keep: true });
E = epdf(h);
try {
  await wait(1500);
  const open = await tabs();
  r.note('info: tabs after starting again', null, open);
  await h.open('other.pdf');
  await settled();
  await wait(2500); // (the protected tabs have been read by now, and found locked)
  r.note('started again with three protected PDFs among the tabs: the PDF without a password is shown, and no password box is put over it', /^Page 1 of 4/.test(await E.status()) && !(await modal()), `${await E.status()}; box: ${(await modalText()).slice(0, 60)}`);
  await h.open('vault.pdf');
  const askedAgain = await E.until(modal, 8000);
  r.note('coming to a protected tab: it asks for its own password (it was not kept)', askedAgain >= 0 && /vault\.pdf is protected/.test(await modalText()), (await modalText()).slice(0, 80));
  await press('Cancel');
  await wait(600);
  r.note('Cancel: the tab says it is protected, and that a click or coming back asks again', /Click here, or come back/.test(await problem()), await problem());
  await h.open('vault clean.pdf');
  await E.until(modal, 8000);
  r.note('the next protected tab asks for its own file', /vault clean\.pdf is protected/.test(await modalText()), (await modalText()).slice(0, 80));
  await modalFill(PASS);
  await primary();
  await settled();
  r.note('…and opens with the password', /of 4/.test(await E.status()), await E.status());
  await h.open('vault.pdf');
  const again = await E.until(modal, 8000);
  r.note('back on the tab that was cancelled: it asks again', again >= 0 && /vault\.pdf/.test(await modalText()), (await modalText()).slice(0, 60));
  await modalFill('not it');
  await primary();
  await wait(700);
  await modalFill(PASS);
  await primary();
  await settled();
  r.note('…a wrong password, then the right one: it opens', /^Page \d of 4/.test(await E.status()) && !(await problem()), `${await E.status()} ${await problem()}`);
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
