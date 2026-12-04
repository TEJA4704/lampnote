// Probe (4 Dec 2026, the owner: "do the full sweep… how these icons and menu items are behaving…
// like a human and tester"). What the UI sweep found and fixed, each done as a person does it:
//
// The PDF: Edit opens a row of icons, not a menu; each everyday tool is taken by its icon, used,
// and put down by its icon again or by Esc, also when the keyboard was left on the window itself
// (Esc had reached nothing); marks made one after another all land (a new mark's small menu sat
// over the next lines and swallowed the next drag); Edit text keeps the row; Edit from one of the
// six kinds' rows goes back to the Edit row; Default size beside the zoom's minus and plus; the
// keyboard stays in the pages after Original colours; "Unsaved changes" said once; the window's
// zoom named as such; Edit › Undo of the app takes back a change to the text.
//
// The menus: Settings once (File), nothing twice; "Ctrl+," shown whole; Paragraph and Format
// only for Markdown; on a log, nothing made for Markdown (Add a comment wrote its marks into the
// log); a book's Jump to a section; a submenu that stays while the pointer crosses other rows on
// its way to it; the All commands button is not a magnifier (the PDF's find is one).
import { launch, report, wait } from '../lib/launch.mjs';
import { epub, pdf, prose } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('the UI sweep of 4 Dec 2026');
const pages = Array.from({ length: 3 }, (_, i) => [`Page ${i + 1} heading`, 'alpha beta gamma delta epsilon', 'second line of words to mark', 'third line of words to mark', 'fourth line of words', 'fifth line of words', ...Array.from({ length: 8 }, (_, k) => `line ${k + 1} of page ${i + 1}`)]);
const files = {
  'doc.pdf': pdf({ pages }),
  'note.md': '# A note\n\nSome words.\n',
  'app.log': '2026-12-04 09:00:01 INFO start\n2026-12-04 09:00:02 WARN slow\n',
  'data.csv': 'name,city\nAsha,Pune\nBen,Leeds\n',
  'data.json': '{ "name": "Lampnote", "list": [1, 2] }\n',
  'book.epub': epub({ chapters: [1, 2, 3].map((n) => ({ title: `Chapter ${n}`, body: prose(n, 4) })) }),
};
const h = await launch({ files, open: 'doc.pdf', scale: 1.25, settings: { autosave: false, sidebar: false } });
const E = epdf(h);
const { L, V, SR, until } = E;
const tool = () => V(`return v.get('interaction').getActiveToolId()`);
const rows = () => V(`return v.get('shell').listOpenSurfaces().filter((s) => s.open !== false && s.exclusive === 'mode').map((s) => s.id).join(',')`);
const marks = () => V(`try { return v.get('annotation').list().length } catch { return -1 }`);
const pressed = (name) => SR(`const b = [...sr.querySelectorAll('button')].find((b) => b.offsetParent && (b.getAttribute('aria-label') || b.title || b.textContent.trim()) === ${JSON.stringify(name)}); return b ? b.getAttribute('aria-pressed') : 'none'`);
const menusOpen = () => V(`return v.get('shell').listOpenMenus().length`);
const footer = () => L(() => document.querySelector('footer.status')?.textContent ?? '');
async function calm() {
  for (let i = 0; i < 6; i++) {
    await h.page.keyboard.press('Escape');
    await wait(70);
  }
  await wait(200);
}
/** The keyboard left on the window itself, as after a tool has been used. */
const toBody = () => L(() => { document.activeElement?.blur?.(); let a = document.activeElement; while (a?.shadowRoot?.activeElement) { a.shadowRoot.activeElement.blur?.(); a = a.shadowRoot.activeElement; } return document.activeElement === document.body; });
/** A drag across words, as a hand does it. */
async function across(word, width = 120) {
  const w = await E.word(word);
  const y = w.y + w.h / 2;
  await h.page.mouse.move(w.x + 1, y, { steps: 4 });
  await wait(120);
  await h.page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await h.page.mouse.move(w.x + 1 + (width * i) / 20, y);
    await wait(14);
  }
  await wait(100);
  await h.page.mouse.up();
  await wait(700);
}

try {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(600);

  // ================= the tools in the one bar (since 4 Dec 2026, no Edit button: the owner's
  // "keep all these items in the bar itself while removing the Edit icon")
  const bar = await E.shown();
  const want = ['Edit text', 'Highlight', 'Draw', 'Text', 'Note', 'Picture', 'Signature', 'Black out', 'Style', 'Undo', 'Redo', 'More tools'];
  r.note('the main bar holds Edit text, the everyday tools, Style, Undo, Redo and More tools, and no Edit button', want.every((n) => bar.includes(n)) && !bar.includes('Edit') && (await rows()) === '', { missing: want.filter((n) => !bar.includes(n)), rows: await rows() });

  // each everyday tool: its icon takes it, a second click puts it down
  for (const name of ['Highlight', 'Draw', 'Text', 'Note']) {
    await E.click(name);
    const inHand = await tool();
    const p1 = await pressed(name);
    await E.click(name);
    const after = await tool();
    r.note(`${name}: its icon takes it (pressed), a second click puts it down`, inHand !== 'pointer' && p1 === 'true' && after === 'pointer', { inHand, p1, after });
  }
  // marks one after another, each on the next line: all land
  await E.click('Highlight');
  const m0 = await marks();
  for (const word of ['second', 'third', 'fourth', 'fifth']) await across(word);
  const m1 = await marks();
  r.note('four lines marked one after another with Highlight: all four marks land', m1 - m0 === 4, `${m0} → ${m1}`);
  // the keyboard on the window itself: Esc still puts the tool down
  await toBody();
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('the keyboard left on the window (as after a mark): Esc puts the tool down', (await tool()) === 'pointer', await tool());

  // Edit text from the bar; Esc leaves it
  await E.click('Edit text');
  await until(() => L(() => !!document.querySelector('.pdf-text-bar')), 3000);
  const textOn = (await pressed('Edit text')) === 'true';
  await toBody();
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('Edit text from the bar: on (pressed); Esc leaves it', textOn && !(await L(() => !!document.querySelector('.pdf-text-bar'))));

  // a kind of tools from More tools: its row opens under the bar, the bar keeps its tools, Done closes the row
  await E.click('Shapes');
  await wait(300);
  const inShapes = await rows();
  const barStill = (await E.shown()).includes('Highlight');
  await E.click('Done');
  await wait(300);
  r.note('More tools → Shapes: its row opens under the bar (the bar keeps its tools); Done closes it', inShapes === 'mode:shapes' && barStill && (await rows()) === '', { inShapes, barStill, now: await rows() });

  // ================= Default size beside the zoom
  await calm();
  const z0 = await V(`return v.get('stage').getZoomLevel()`);
  await E.click('Zoom In');
  await E.click('Zoom In');
  const z1 = await V(`return v.get('stage').getZoomLevel()`);
  await E.click('Default size');
  await wait(400);
  const z2 = await V(`return v.get('stage').getZoomLevel()`);
  r.note('Default size beside the zoom: after zooming in twice, back to the size the PDF opened at', z1 > z0 && Math.abs(z2 - z0) < 0.01, { z0, z1, z2 });
  await E.click('Zoom In');
  await E.view('return v.focus?.()');
  await h.page.keyboard.press('Control+0');
  await wait(500);
  const z3 = await V(`return v.get('stage').getZoomLevel()`);
  r.note('…and Ctrl+0 does the same (the key is the PDF\'s on its tab, not Markdown\'s Plain paragraph)', Math.abs(z3 - z0) < 0.01, { z0, z3 });

  // ================= Original colours: the keyboard stays in the pages
  await E.click('Original colours');
  await wait(1500);
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(400);
  const pg0 = await E.status();
  await h.page.keyboard.press('PageDown');
  await h.page.keyboard.press('PageDown');
  await wait(700);
  r.note('after Original colours the keyboard is still in the pages (Page Down turns them)', (await E.status()) !== pg0, `${pg0} → ${await E.status()}`);
  await E.click('Original colours');
  await wait(1200);

  // ================= Reading mode and Full screen: turned off again by their own icon, reached
  // as a person does (the pointer up to the top, where the hidden bar comes back, then the icon)
  for (const [name, isOn] of [
    ['Reading mode', () => L(() => !!document.querySelector('.editor-host.active .epdf-view.reading'))],
    ['Full screen', () => L(() => document.documentElement.classList.contains('reading-full'))],
  ]) {
    await calm();
    await E.click(name);
    await wait(700);
    const on = await isOn();
    const hostTop = await L(() => document.querySelector('.editor-host.active .epdf-host')?.getBoundingClientRect().top ?? 0);
    await h.page.mouse.move(700, hostTop + 200, { steps: 4 });
    await h.page.mouse.move(700, hostTop + 8, { steps: 8 });
    await wait(600);
    const clicked = await E.click(name);
    await wait(700);
    r.note(`${name}: on by its icon; with the pointer at the top the bar comes back, and its icon turns it off`, on && clicked && !(await isOn()), { on, clicked, still: await isOn() });
  }
  // The bar floats over the pages and glides in: quick, and the pages' area keeps its size (a
  // change of size had every page laid out and drawn again: "stuck and slow").
  {
    await calm();
    await E.click('Reading mode');
    await wait(800);
    const hostTop = await L(() => document.querySelector('.editor-host.active .epdf-host')?.getBoundingClientRect().top ?? 0);
    await h.page.mouse.move(700, hostTop + 300, { steps: 3 });
    await wait(500);
    const area0 = JSON.stringify(await V(`return v.get('stage').getViewportSize()`));
    const mainOpacity = () => SR(`return getComputedStyle(sr.querySelector('[data-bar="main"]')).opacity`);
    await h.page.mouse.move(700, hostTop + 20, { steps: 6 });
    const t0 = Date.now();
    await until(async () => (await mainOpacity()) === '1', 2000, 10);
    const inMs = Date.now() - t0;
    const area1 = JSON.stringify(await V(`return v.get('stage').getViewportSize()`));
    await h.page.mouse.move(700, hostTop + 500, { steps: 6 });
    await until(async () => (await mainOpacity()) === '0', 3000, 20);
    const area2 = JSON.stringify(await V(`return v.get('stage').getViewportSize()`));
    r.note('reading mode: the bar glides in within 300 ms and out again, and the pages\' area never changes size', inMs < 300 && area0 === area1 && area1 === area2, { inMs, area0, area1, area2 });
    await E.click('Reading mode').catch(() => {});
    await calm();
    await L(() => document.querySelector('.editor-host.active .epdf-view')?.classList.contains('reading')) && (await E.view('return v.readingMode?.()'));
  }

  // ================= the status bar
  await E.click('Note');
  const spot = await E.onScreen(0, { x: 420, y: 520, width: 1, height: 1 });
  await h.page.mouse.click(spot.x, spot.y);
  await until(() => E.dirty(), 4000);
  await calm();
  const line = await footer();
  r.note('the status bar says "Unsaved changes" once, and names the window\'s zoom as the window\'s', (line.match(/Unsaved changes/g) ?? []).length === 1 && /Window \d+%/.test(line), line);

  // ================= Edit › Undo (the app's) takes back a change to the text
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  await E.ready();
  await wait(600);
  await E.click('Edit text');
  await until(() => L(() => !!document.querySelector('.pdf-text-bar')), 3000);
  const w = await E.word('alpha');
  await h.page.mouse.click(w.x + 5, w.y + w.h / 2);
  await until(() => L(() => !!document.querySelector('.pdf-text-editor')), 3000);
  await h.page.keyboard.press('Control+A');
  await h.page.keyboard.type('changed words here');
  await h.page.keyboard.press('Enter');
  await until(async () => !!(await E.word('changed').catch(() => null)), 10000, 200);
  await h.page.keyboard.press('Escape');
  await wait(300);
  await L(() => void window.__lampnote.run('edit.undo'));
  await until(async () => !!(await E.word('alpha').catch(() => null)), 10000, 200);
  r.note("Edit › Undo of the app takes back a change made with Edit text", !!(await E.word('alpha').catch(() => null)) && !(await E.word('changed').catch(() => null)));
  await calm();

  // ================= the menus
  const menuRows = async (top) => {
    await calm();
    await L((t) => [...document.querySelectorAll('.menubar .menubar-btn')].find((b) => b.textContent.trim() === t)?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), top);
    await wait(250);
    const out = await L(() => [...([...document.querySelectorAll('.menubar-drop')][0]?.querySelectorAll('.menu-item') ?? [])].map((r) => ({ label: r.children[1]?.textContent ?? '', hint: r.querySelector('.hint')?.textContent ?? '' })));
    await h.page.keyboard.press('Escape');
    return out;
  };
  const tops = () => L(() => [...document.querySelectorAll('.menubar .menubar-btn')].filter((b) => !b.hidden).map((b) => b.textContent.trim()));
  r.note('on a PDF tab the menu bar has no Paragraph or Format menu', !(await tops()).some((t) => /Paragraph|Format/.test(t)), await tops());
  await h.open('note.md');
  r.note('…on a Markdown tab it has them', (await tops()).includes('Paragraph') && (await tops()).includes('Format'), await tops());
  const all = [];
  for (const t of await tops()) for (const row of await menuRows(t)) all.push({ top: t, ...row });
  const settingsRows = all.filter((x) => /^Settings/.test(x.label));
  r.note('Settings is in the menus once (File), with its key shown whole: Ctrl+,', settingsRows.length === 1 && settingsRows[0].top === 'File' && settingsRows[0].hint === 'Ctrl+,', settingsRows);
  const labels = all.map((x) => x.label);
  const twice = [...new Set(labels.filter((l, i) => labels.indexOf(l) !== i))];
  r.note('no other item is in two top menus', twice.length === 0, twice);

  // a log: nothing made for Markdown
  await h.open('app.log');
  const before = await L(() => window.__lampnote.active().view.state.doc.toString());
  await L(() => void window.__lampnote.run('review.comment'));
  await h.page.keyboard.press('Control+Alt+M');
  await wait(500);
  const logRows = [];
  for (const t of await tops()) for (const row of await menuRows(t)) logRows.push(row.label);
  r.note('on a log, Add a comment (Markdown\'s marks) is not offered, and its key changes nothing', !logRows.some((l) => /Add a comment|Suggest|Section numbers|Fold all|Mind map/.test(l)) && (await L(() => window.__lampnote.active().view.state.doc.toString())) === before && !(await L(() => window.__lampnote.active().dirty)), logRows.filter((l) => /comment|Suggest|Fold|Mind/.test(l)));

  // a book: Jump to a section
  await h.open('book.epub');
  await wait(1500);
  const errs = h.errors.length;
  await L(() => void window.__lampnote.run('palette.headings'));
  await wait(500);
  const offered = await L(() => [...document.querySelectorAll('.palette-item .label')].map((e) => e.textContent.trim()));
  r.note("a book's Jump to a section lists its chapters, with no error", h.errors.length === errs && offered.some((t) => /Chapter 2/.test(t)), offered.slice(0, 4));
  await calm();

  // a submenu that stays while the pointer crosses other rows on its way to it
  await h.open('note.md');
  await calm();
  await L(() => [...document.querySelectorAll('.menubar .menubar-btn')].find((b) => b.textContent.trim() === 'View')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await wait(250);
  const geo = await L(() => {
    const drop = [...document.querySelectorAll('.menubar-drop')][0];
    const items = [...drop.querySelectorAll('.menu-item')];
    const from = items.find((r) => r.children[1]?.textContent === 'Finding your way');
    const q = from.getBoundingClientRect();
    return { x: q.left + 40, y: q.top + q.height / 2, right: q.right };
  });
  await h.page.mouse.move(geo.x, geo.y, { steps: 3 });
  await wait(300);
  const sub = await L(() => { const d = [...document.querySelectorAll('.menubar-drop')][1]; const rows = [...d.querySelectorAll('.menu-item')]; const last = rows[rows.length - 1].getBoundingClientRect(); return { x: last.left + 30, y: last.top + last.height / 2, label: rows[rows.length - 1].children[1].textContent }; });
  // at a slant, down across the rows below "Finding your way", into the submenu's last row
  await h.page.mouse.move(sub.x, sub.y, { steps: 10 });
  await wait(120);
  const stillThere = await L(() => { const d = [...document.querySelectorAll('.menubar-drop')][1]; return d ? [...d.querySelectorAll('.menu-item')].map((r) => r.children[1].textContent) : []; });
  r.note('a submenu stays while the pointer crosses other rows at a slant on its way to it', stillThere.includes(sub.label), { aimedAt: sub.label, open: stillThere.slice(0, 4) });
  await calm();

  // a table's cell through the Edit menu: Copy, then Paste into another cell
  await h.open('data.csv');
  await wait(1200);
  const cell = (text) => L((t) => { const c = [...document.querySelectorAll('.editor-host.active .tv-c')].find((x) => x.textContent.trim() === t); if (!c) return null; const q = c.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; }, text);
  const pune = await cell('Pune');
  await h.page.mouse.click(pune.x, pune.y);
  await wait(300);
  await h.app.evaluate(({ clipboard }) => clipboard.writeText('-'));
  await L(() => void window.__lampnote.run('edit.copy'));
  await wait(400);
  const copied = await h.app.evaluate(({ clipboard }) => clipboard.readText());
  const leeds = await cell('Leeds');
  await h.page.mouse.click(leeds.x, leeds.y);
  await wait(300);
  await L(() => void window.__lampnote.run('edit.paste'));
  await until(async () => !!(await cell('Pune')) && !(await cell('Leeds')), 4000);
  r.note('a table: Edit › Copy copies the cell in hand, Edit › Paste puts it in another', copied === 'Pune' && !(await cell('Leeds')), { copied, leedsLeft: !!(await cell('Leeds')) });
  await L(() => { const d = window.__lampnote.active(); d.dirty = false; });
  await h.open('data.json');
  await wait(1200);
  const editRows = (await menuRows('Edit')).map((x) => x.label);
  r.note('a JSON tree: Copy is offered, Paste is not (the tree has none)', editRows.includes('Copy') && !editRows.includes('Paste'), editRows.slice(0, 8));

  // the title bar: All commands is not a magnifier
  // (A magnifier is drawn as a circle with a handle; the command sign has no circle.)
  const cmdIcon = await L(() => { const b = [...document.querySelectorAll('.titlebar button')].find((x) => /All commands/.test(x.title || x.getAttribute('aria-label') || '')); return b?.querySelector('svg')?.innerHTML ?? ''; });
  r.note('the title bar\'s All commands button is not drawn as a magnifier (that is find)', !!cmdIcon && !/<circle/.test(cmdIcon), cmdIcon.slice(0, 120));

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
