// Probe (sweep of 3 Dec 2026, two families). Lampnote's own commands and keys while a PDF is the
// tab in front: every command of the app run on it, one after another, and the keys of writing
// (bold, italic, a link, a heading) pressed inside the viewer. None may change the PDF, mark the
// tab as changed, or break the window. And tabs with readers: many PDFs open at once, moved
// between quickly, closed in the middle; a tab closed with marks that are not saved (asked: Cancel
// keeps it, Don't save leaves the file as it was, Save adds to its end); the same PDF opened twice.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('app commands on a PDF, and tabs of readers');
const files = {
  'note.md': '# Notes\n\nSome words.\n',
  'main.pdf': pdf({ pages: [['Main one', 'alpha beta gamma'], ['Main two'], ['Main three']] }),
};
for (let i = 1; i <= 6; i++) files[`t${i}.pdf`] = pdf({ pages: Array.from({ length: i + 1 }, (_, p) => [`Tab ${i} page ${p + 1}`]) });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-cmd-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-cmd-work-'));
const h = await launch({ files, open: 'main.pdf', scale: 1.25, userData, work, settings: { autosave: false, sidebar: false }, keep: true });
const E = epdf(h);
const { L, SR, V, until, status } = E;
const F = (name) => path.join(work, name);
const title = () => L(() => window.__lampnote.active()?.title ?? null);
const tabs = () => L(() => window.__lampnote.docs.map((d) => d.title));
const modalButtons = () => L(() => [...document.querySelectorAll('.modal button, .dialog button')].filter((b) => b.offsetParent).map((b) => b.textContent.trim()));
const pressModal = (name) =>
  L((name) => {
    const b = [...document.querySelectorAll('.modal button, .dialog button')].find((b) => b.offsetParent && b.textContent.trim() === name);
    b?.click();
    return !!b;
  }, name);
/** Whatever a command opened is closed again: palettes, menus, dialogs, panels of the app. */
async function tidy() {
  for (let i = 0; i < 3; i++) {
    await h.page.keyboard.press('Escape');
    await wait(40);
  }
  await L(() => {
    for (const b of document.querySelectorAll('.modal button, .dialog button')) if (/^(Cancel|Close|Not now|No)$/i.test(b.textContent.trim())) b.click();
  });
}
const settled = async () => {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(400);
};
/** Where an error in the window first showed (errors can come a moment after what caused them). */
const firstAt = [];
let seenErrors = 0;
const leftOpen = [];
const watch = async (where) => {
  if (h.errors.length > seenErrors) firstAt.push(`${where}: ${String(h.errors[seenErrors]).slice(0, 90)}`);
  seenErrors = h.errors.length;
  const up = await L(() => [...document.querySelectorAll('.palette, .overlay, .modal')].filter((e) => e.offsetParent).map((e) => e.className + ':' + e.textContent.slice(0, 50)).join(' || '));
  if (up && !leftOpen.length) leftOpen.push(`${where}: ${up.slice(0, 160)}`);
};
const mark = () => V(`return v.get('annotation').create(0, { subtype: 'square', box: { x: 300, y: 500, width: 80, height: 40 } }).then(() => true)`);

try {
  await settled();
  const original = fs.readFileSync(F('main.pdf'));

  // ================= every command of the app, on a PDF
  // Left out: the ones that leave the window (quit, close), open Explorer or speak aloud, and the
  // ones that take a file away or ask Windows for a place.
  const skip = /^(app\.quit|app\.requestClose|app\.pluginsFolder|file\.close|file\.delete|file\.rename|file\.reveal|file\.open|file\.openFolder|file\.newFolder|read\.aloud|plugin\.|share\.github|view\.fullscreen|file\.nextTab|file\.prevTab|file\.new|file\.newIn|file\.create|image\.insertPath|nav\.|view\.split$)/;
  const ids = (await L(() => [...window.__lampnote.commands.keys()])).filter((id) => !skip.test(id));
  const trouble = [];
  const moved = [];
  let ran = 0;
  let last = '(start)';
  for (const id of ids) {
    await watch(`by the time ${id} ran (after ${last})`);
    last = id;
    const errorsBefore = h.errors.length;
    await L((id) => {
      try {
        void window.__lampnote.run(id);
      } catch (err) {
        console.error('command threw', id, String(err));
      }
    }, id);
    await wait(90);
    await tidy();
    ran++;
    if (h.errors.length > errorsBefore) trouble.push(`${id}: ${h.errors.slice(errorsBefore).join(' / ').slice(0, 140)}`);
    if ((await title()) !== 'main.pdf') {
      moved.push(`${id} → ${await title()}`);
      await h.open('main.pdf');
    }
    if (await E.dirty()) {
      trouble.push(`${id}: the PDF tab is marked as changed`);
      break;
    }
  }
  await wait(600);
  await tidy();
  await watch('after the commands');
  r.note(`${ran} commands of the app run on a PDF tab: none breaks, none marks the PDF as changed`, trouble.length === 0, trouble.slice(0, 6));
  r.note('info: commands that went to another tab', null, moved);
  r.note('…the PDF is still open and still answers', (await title()) === 'main.pdf' && /^Page \d of 3/.test(await status()), await status());
  r.note('…and its file is as it was, byte for byte', fs.readFileSync(F('main.pdf')).equals(original));
  const left = fs.readdirSync(work).filter((f) => !(f in files));
  r.note('…and no other file was made beside it', left.length === 0, left);
  const open = await tabs();
  r.note('info: tabs open after it', null, open);

  // ================= side by side: the same PDF twice
  const viewers = () => L(() => document.querySelectorAll('embedpdf-viewer').length);
  /** In the second view (the one on the right). */
  const second = (body) =>
    L((body) => {
      const el = document.querySelector('.editor-host.active .split-pane embedpdf-viewer');
      return el?.shadowRoot ? new Function('sr', 'v', body)(el.shadowRoot, el.viewer) : null;
    }, body);
  const namesIn = `[...sr.querySelectorAll('button, [role="tab"]')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') || b.title || b.textContent.trim())`;
  const workersOne = h.page.workers().length;
  await L(() => void window.__lampnote.run('view.split'));
  await until(async () => (await viewers()) === 2 && (await second(`return !!sr.querySelector('img[src^="blob:"]')`)), 15000);
  await wait(500);
  const firstNames = await E.shown();
  const secondNames = (await second(`return ${namesIn}`)) ?? [];
  r.note('Side by side: the PDF is shown twice', (await viewers()) === 2 && secondNames.length > 3, `${secondNames.length} controls in the second view`);
  const xClear = await L(() => {
    const pane = document.querySelector('.editor-host.active .split-pane');
    const x = pane.querySelector('.split-close').getBoundingClientRect();
    const v = pane.querySelector('embedpdf-viewer').getBoundingClientRect();
    return { buttonBottom: Math.round(x.bottom), viewerTop: Math.round(v.top) };
  });
  r.note("…the second view's close button covers none of the viewer's own buttons", xClear.buttonBottom <= xClear.viewerTop, xClear);
  const tools = ['Annotate', 'Shapes', 'Insert', 'Form', 'Redact'];
  r.note('…the second view is for reading: it has none of the marking tools the first has', tools.every((t) => firstNames.includes(t)) && !tools.some((t) => secondNames.includes(t)), secondNames.filter((n) => tools.includes(n)));
  r.note('…and opening it does not mark the PDF as changed', !(await E.dirty()));
  // A mark made in the first view and saved is there in the second.
  await mark();
  await until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  const seen = await until(async () => (await second(`try { return v.get('annotation').list().length } catch { return -1 }`)) === 1, 10000);
  r.note('a mark made in the first view and saved is shown in the second (it reads the file again)', seen >= 0, await second(`try { return v.get('annotation').list().length } catch (e) { return String(e).slice(0, 80) }`));
  await L(() => void window.__lampnote.run('view.split'));
  await until(async () => (await viewers()) === 1, 4000);
  await until(() => h.page.workers().length <= workersOne, 5000);
  r.note('Side by side again: the second view is taken away, with the helpers it had started', (await viewers()) === 1 && h.page.workers().length <= workersOne, `${await viewers()} viewer, workers ${workersOne} → ${h.page.workers().length}`);
  await watch('side by side');
  const marked = fs.readFileSync(F('main.pdf'));
  await settled();

  // ================= the keys of writing, pressed inside the viewer
  await h.open('main.pdf');
  await E.view('v.focus()');
  await wait(300);
  const errorsBefore = h.errors.length;
  for (const key of ['Control+i', 'Control+k', 'Control+1', 'Control+Shift+k', 'Control+e', 'Control+d', 'Tab', 'Enter', 'Backspace', 'Delete', 'x', 'Control+v', 'Control+x', 'Control+Shift+v']) {
    await h.page.keyboard.press(key);
    await wait(120);
    await tidy();
  }
  r.note('the keys of writing (italic, a link, a heading, paste, cut, letters) do nothing to a PDF', !(await E.dirty()) && h.errors.length === errorsBefore && fs.readFileSync(F('main.pdf')).equals(marked), h.errors.slice(errorsBefore, errorsBefore + 3));
  const mtime = fs.statSync(F('main.pdf')).mtimeMs;
  await h.page.keyboard.press('Control+s');
  await wait(600);
  r.note('Ctrl+S with nothing changed writes nothing', fs.statSync(F('main.pdf')).mtimeMs === mtime && fs.readFileSync(F('main.pdf')).equals(marked));
  // Save As is not offered for a PDF (a copy is made from the viewer's own menu).
  const saveAs = await L(() => { const c = window.__lampnote.commands.get('file.saveAs'); return { there: !!c }; });
  await E.click('Menu');
  const menu = await E.shown();
  await h.page.keyboard.press('Escape');
  await h.app.evaluate(() => (globalThis.__asked.length = 0));
  await h.page.keyboard.press('Control+Shift+s');
  await wait(500);
  r.note("Ctrl+Shift+S (Save As) on a PDF opens no Save box; the viewer's own menu has \"Save a clean copy\"", saveAs.there && menu.some((n) => /Save a clean copy/.test(n)) && fs.readdirSync(work).filter((f) => !(f in files)).length === 0, menu.filter((n) => /Save|copy/i.test(n)));
  // The palettes open over a PDF, and Esc gives the keys back to it.
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Control+Shift+p');
  await wait(400);
  const palette = await L(() => !!document.querySelector('.palette input, .overlay input'));
  await h.page.keyboard.press('Escape');
  await wait(300);
  await h.page.keyboard.press('End');
  await until(async () => /^Page 3 /.test(await status()), 3000);
  r.note('the command palette opens over a PDF; after Esc the keys go to the PDF again (End → last page)', palette && /^Page 3 /.test(await status()), `palette ${palette}; ${await status()}`);
  await h.page.keyboard.press('Home');

  await watch('keys and palette');
  // ================= many tabs
  for (let i = 1; i <= 6; i++) {
    await h.open(`t${i}.pdf`);
    await E.ready();
  }
  await wait(600);
  const workersAll = h.page.workers().length;
  r.note('seven PDFs open: seven tabs, each with a viewer of its own', (await tabs()).filter((t) => /\.pdf$/.test(t)).length === 7 && (await viewers()) === 7, `${await viewers()} viewers, ${workersAll} workers`);
  // Quickly round all of them, three times.
  let wrong = [];
  for (let round = 0; round < 3; round++) {
    for (let i = 1; i <= 6; i++) {
      await L((t) => { const d = window.__lampnote.docs.find((d) => d.title === t); return window.__lampnote.openFile(d.path).then(() => true); }, `t${i}.pdf`);
      if (round === 2) {
        await until(async () => new RegExp(`of ${i + 1}\\b`).test(await status()), 3000);
        if (!new RegExp(`^Page 1 of ${i + 1}\\b`).test(await status())) wrong.push(`t${i}: ${await status()}`);
      }
    }
  }
  r.note('gone round quickly three times: each tab shows its own PDF (its own number of pages)', wrong.length === 0, wrong);
  const shownOnce = await L(() => [...document.querySelectorAll('.editor-host')].filter((e) => e.offsetParent !== null && e.querySelector('embedpdf-viewer')).length);
  r.note('only the tab in front is on screen', shownOnce === 1, shownOnce);
  // Ctrl+Tab from inside the viewer.
  await h.open('t3.pdf');
  await E.view('v.focus()');
  await wait(200);
  await h.page.keyboard.press('Control+Tab');
  await wait(500);
  const where = await L(() => { let a = document.activeElement; const chain = []; while (a) { chain.push(a.tagName + '.' + String(a.className).slice(0, 24)); a = a.shadowRoot?.activeElement; } return chain.join(' > ') + ' | up: ' + [...document.querySelectorAll('.modal, .overlay, .palette')].filter((e) => e.offsetParent).map((e) => e.className).join(','); });
  r.note('Ctrl+Tab pressed inside a PDF goes to the next tab', (await title()) === 't4.pdf', `${await title()}; ${where}`);
  await h.page.keyboard.press('Control+Shift+Tab');
  await wait(500);
  r.note('…and Ctrl+Shift+Tab back', (await title()) === 't3.pdf', await title());
  // Ctrl+W inside the viewer closes the tab in front (a middle one), and its viewer goes with it.
  await E.view('v.focus()');
  await h.page.keyboard.press('Control+w');
  await until(async () => !(await tabs()).includes('t3.pdf'), 3000);
  await wait(800);
  r.note('Ctrl+W pressed inside a PDF closes that tab', !(await tabs()).includes('t3.pdf') && /^t[24]\.pdf$/.test(await title()), `${await title()}; ${await tabs()}`);
  r.note('…and its viewer is taken away with it', (await viewers()) === 6, `${await viewers()} viewers`);
  const workersAfter = await (async () => {
    await until(() => h.page.workers().length < workersAll, 4000);
    return h.page.workers().length;
  })();
  r.note('…with the helpers it had started (no engine is left running for a closed tab)', workersAfter < workersAll, `${workersAll} → ${workersAfter} workers`);
  r.note('…the tab that takes its place is drawn and answers', /^Page 1 of \d/.test(await status()), await status());

  await watch('many tabs');
  // The same PDF opened again: its tab, not a second one.
  await h.open('t1.pdf');
  await h.open('t1.pdf');
  r.note('a PDF that is open, opened again: the same tab comes forward', (await tabs()).filter((t) => t === 't1.pdf').length === 1 && (await viewers()) === 6, await tabs());

  // ================= a tab closed with marks that are not saved
  await h.open('t2.pdf');
  await settled();
  const t2 = fs.readFileSync(F('t2.pdf'));
  await mark();
  await until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.close'));
  await until(async () => (await modalButtons()).length > 0, 3000);
  const offered = await modalButtons();
  r.note('closing a PDF tab with unsaved marks asks first: Save, Don\'t save, Cancel', ["Don't save", 'Cancel', 'Save'].every((b) => offered.includes(b)), offered);
  await pressModal('Cancel');
  await wait(400);
  r.note('Cancel: the tab stays, still unsaved, and the mark is still there', (await title()) === 't2.pdf' && (await E.dirty()) && (await V(`return v.get('annotation').list().length`)) === 1);
  await L(() => void window.__lampnote.run('file.close'));
  await until(async () => (await modalButtons()).length > 0, 3000);
  await pressModal("Don't save");
  await until(async () => !(await tabs()).includes('t2.pdf'), 3000);
  r.note("Don't save: the tab closes and the file is as it was, byte for byte", !(await tabs()).includes('t2.pdf') && fs.readFileSync(F('t2.pdf')).equals(t2));
  await h.open('t2.pdf');
  await settled();
  r.note('…opened again, it has no mark and is not unsaved', (await V(`return v.get('annotation').list().length`)) === 0 && !(await E.dirty()));
  await mark();
  await until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.close'));
  await until(async () => (await modalButtons()).length > 0, 3000);
  await pressModal('Save');
  await until(async () => !(await tabs()).includes('t2.pdf'), 8000);
  const t2now = fs.readFileSync(F('t2.pdf'));
  r.note('Save: the mark is written by adding to the end of the file, then the tab closes', !(await tabs()).includes('t2.pdf') && t2now.length > t2.length && keeps(t2, t2now), `${t2.length} → ${t2now.length} bytes`);

  await watch('closing a tab with marks');
  // ================= the window closed with unsaved marks in two tabs
  await h.open('t4.pdf');
  await settled();
  await mark();
  await until(E.dirty, 4000);
  await h.open('t5.pdf');
  await settled();
  await mark();
  await until(E.dirty, 4000);
  const t4 = fs.readFileSync(F('t4.pdf'));
  const t5 = fs.readFileSync(F('t5.pdf'));
  await L(() => void window.__lampnote.run('app.requestClose'));
  await until(async () => (await modalButtons()).length > 0, 4000);
  const first = await L(() => document.querySelector('.modal p, .dialog p')?.textContent ?? '');
  r.note('closing the window with unsaved marks in two PDFs asks about each, by name', /t[45]\.pdf/.test(first), first);
  r.note('…and writes nothing by itself (a PDF is never saved without being asked)', fs.readFileSync(F('t4.pdf')).equals(t4) && fs.readFileSync(F('t5.pdf')).equals(t5));
  await pressModal('Cancel');
  await wait(500);
  r.note('Cancel: the window stays, with both tabs and their marks', (await tabs()).includes('t4.pdf') && (await tabs()).includes('t5.pdf') && (await L(() => window.__lampnote.docs.filter((d) => d.dirty).length)) === 2);

  await watch('closing the window');
  r.note('no errors in the window', h.errors.length === 0, firstAt);
  r.note('nothing of the app (a palette, a box) was left open over the PDF along the way', leftOpen.length === 0, leftOpen);
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(400);
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
