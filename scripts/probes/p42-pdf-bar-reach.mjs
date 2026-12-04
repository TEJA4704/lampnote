// Probe (3 Dec 2026, after the owner's report on 1.1.1): what a person can find on a PDF tab.
// Every control of 1.1.0's PDF view within two clicks of what is on screen; the calm bar;
// a tool put down by a second click and by Esc, for every everyday tool; every panel closed by
// Esc; the right-click menu; reading mode and full screen with only the pages and the bars at
// the top edge; the slide when turning pages; the map beside the pages; the things EmbedPDF has
// that its own bar never showed (the contents, attached files, the keys).
import fs from 'node:fs';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('what a person finds on a PDF tab');
const pages = Array.from({ length: 8 }, (_, i) => [`Chapter ${i + 1}`, 'alpha beta gamma delta epsilon', ...Array.from({ length: 12 }, (_, k) => `line ${k + 1} of page ${i + 1}`)]);
const files = { 'doc.pdf': pdf({ pages, outline: [{ title: 'One', page: 0 }, { title: 'Two', page: 3 }, { title: 'Three', page: 6 }] }) };
const h = await launch({ files, open: 'doc.pdf', scale: 1.25, settings: { autosave: false, sidebar: false } });
const E = epdf(h);
const { L, SR, V, until } = E;
const tool = () => V(`return v.get('interaction').getActiveToolId()`);
const surfaces = () => V(`return v.get('shell').listOpenSurfaces().map((s) => s.id).sort().join(',')`);
// The main bar's height as a person sees it: 0 while it is out of sight (since 4 Dec 2026 it
// floats over the pages in reading mode and full screen, and glides out rather than going).
const barH = () => SR(`const b = sr.querySelector('[data-bar="main"]'); if (!b) return 0; const r = b.getBoundingClientRect(); const top = sr.host.getBoundingClientRect().top; const cs = getComputedStyle(b); if (cs.display === 'none' || Number(cs.opacity) < 0.5 || r.bottom <= top + 2) return 0; return Math.round(r.height)`);
const menuRows = () => SR(`return [...sr.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]')].filter((b) => b.offsetParent).map((b) => (b.getAttribute('aria-label') || b.textContent.trim()))`);
const calm = async () => {
  for (let i = 0; i < 4; i++) {
    await E.view('v.focus()');
    await h.page.keyboard.press('Escape');
    await wait(80);
  }
  await wait(200);
};
/** One click on what is on screen, then (if given) one row of what opened. */
async function reach(first, second) {
  await calm();
  if (!(await E.click(first))) return `"${first}" is not on screen`;
  if (!second) return '';
  await wait(300);
  const rows = (await menuRows()) ?? [];
  const names = rows.concat((await E.shown()) ?? []);
  return names.some((n) => n === second || n.startsWith(second)) ? '' : `"${second}" not under "${first}" (${rows.slice(0, 8).join(', ')})`;
}

try {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(800);

  // ================= the bar
  const bar = await E.shown();
  const want = ['Menu', 'Thumbnails', 'Outline', 'Layout', 'Original colours', 'Edit text', 'Highlight', 'Draw', 'Text', 'Note', 'More tools', 'Search', 'Comments', 'Reading mode', 'Full screen'];
  r.note('the one bar across the top: the menu, pages, contents, Layout, Original colours, Edit text and the everyday tools, More tools, find, comments, reading mode, full screen (no Edit button)', want.every((n) => bar.includes(n)) && !bar.includes('Edit'), want.filter((n) => !bar.includes(n)));
  r.note('…and the six kinds of tools are not spread across it (they are under More tools)', !['Annotate', 'Shapes', 'Insert', 'Form', 'Redact', 'Measure'].some((n) => bar.includes(n)), bar.filter((n) => ['Annotate', 'Shapes', 'Insert', 'Form', 'Redact', 'Measure'].includes(n)));
  const labelled = await SR(`const b = [...sr.querySelectorAll('[data-bar="main"] button')].find((x) => x.getAttribute('aria-label') === 'Layout' || x.textContent.trim() === 'Layout'); return b ? b.textContent.trim() : null`);
  r.note('Layout, Edit text and More tools show their names, not only an icon', labelled === 'Layout' && (await SR(`return ['Edit text', 'More tools'].every((n) => [...sr.querySelectorAll('[data-bar="main"] button')].some((x) => x.textContent.trim() === n))`)), labelled);

  // ================= everything 1.1.0 had, within two clicks
  const paths = [
    ['Layout', 'Single Page', 'one page'],
    ['Layout', 'Two Page', 'two pages side by side'],
    ['Layout', 'Cover Page', 'two pages, the cover alone'],
    ['Layout', 'Page by page', 'page by page'],
    ['Layout', 'Vertical', 'pages one after another'],
    ['Layout', 'Rotate Clockwise', 'turn the pages'],
    ['Layout', 'Fit to Width', 'fit the width'],
    ['Layout', 'Fit to Page', 'fit the page'],
    ['Original colours', null, 'paper as printed, or the theme'],
    ['Reading mode', null, 'reading mode'],
    ['Full screen', null, 'full screen'],
    ['Outline', null, 'the contents'],
    ['Thumbnails', null, 'the pages, to turn, remove, move, add, copy'],
    ['Search', null, 'find'],
    ['Highlight', null, 'highlight'],
    ['Draw', null, 'draw'],
    ['Text', null, 'type on the page'],
    ['Note', null, 'a note'],
    ['Picture', null, 'a picture'],
    ['Signature', null, 'sign'],
    ['Black out', null, 'black out'],
    ['Menu', 'Save a clean copy', 'a clean copy'],
    ['Menu', 'Earlier saves', 'earlier saves'],
    ['Menu', 'Protect a copy', 'a copy with a password'],
    ['Menu', 'Print', 'print'],
    ['Menu', 'Attachments', 'files attached to the PDF (EmbedPDF had no button for them)'],
    ['Menu', 'Keyboard Shortcuts', 'the keys (EmbedPDF had no button for them)'],
  ];
  const missed = [];
  for (const [a, b, what] of paths) {
    const why = await reach(a, b);
    if (why) missed.push(`${what}: ${why}`);
  }
  r.note(`all ${paths.length} things of 1.1.0's PDF view (and three EmbedPDF never showed) are within two clicks of the bar`, missed.length === 0, missed);
  await calm();

  // ================= the everyday tools, on the bar itself: taken by their icon (no row needed),
  // Esc puts them down; Signature opens its panel; Black out opens its row (marks are applied there)
  const tools = [['Highlight', 'highlight'], ['Draw', 'ink'], ['Text', 'free-text'], ['Note', 'note'], ['Picture', 'image'], ['Signature', 'signature'], ['Black out', 'redact']];
  const bad = [];
  for (const [label, id] of tools) {
    await calm();
    await E.click(label);
    await wait(500);
    const inHand = await tool();
    const row = (await surfaces()).includes('mode:');
    // (Signature first opens its panel, where the signature is drawn or typed.)
    if (id === 'signature') {
      if (!(await surfaces()).includes('signatures')) bad.push(`Signature: panel ${await surfaces()}`);
      continue;
    }
    if (inHand !== id || (id === 'redact' && !row)) {
      bad.push(`${label}: in hand "${inHand}", row ${row}`);
      continue;
    }
    await E.view('v.focus()');
    await h.page.keyboard.press('Escape');
    await wait(300);
    if ((await tool()) !== 'pointer') bad.push(`${label}: Esc left it in hand`);
  }
  r.note('a tool on the bar: its icon takes it (Black out with its row, Signature its panel); Esc puts it down (all seven everyday tools)', bad.length === 0, bad);
  // A second click on the tool in its row.
  const again = [];
  for (const [kind, labels] of [['Annotate', ['Comment', 'Highlight', 'Strikeout', 'Underline', 'Squiggly', 'Draw', 'Ink Highlighter', 'Text', 'Callout']], ['Shapes', ['Rectangle', 'Circle', 'Line', 'Arrow', 'Polygon', 'Polyline']], ['Measure', ['Distance', 'Perimeter', 'Area']]]) {
    await calm();
    await E.click(kind);
    await wait(300);
    for (const label of labels) {
      await E.click(label);
      await wait(250);
      const t = await tool();
      await E.click(label);
      await wait(300);
      if (t === 'pointer' || (await tool()) !== 'pointer') again.push(`${kind} › ${label}: ${t} → ${await tool()}`);
    }
  }
  r.note('a second click on a tool in hand puts it down (18 tools in three rows)', again.length === 0, again);
  // Esc, one thing at a time: the tool, then the row (Done), all with the keyboard.
  await calm();
  await E.click('Annotate');
  await E.click('Draw');
  await wait(300);
  await E.view('v.focus()');
  await h.page.keyboard.press('Escape');
  await wait(250);
  const t1 = await tool();
  const s1 = await surfaces();
  await h.page.keyboard.press('Escape');
  await wait(250);
  r.note('Esc puts the tool down first, then a second Esc leaves the row of tools', t1 === 'pointer' && s1 === 'mode:annotate' && (await surfaces()) === '', `${t1} / ${s1} / ${await surfaces()}`);
  await E.click('Shapes');
  await wait(300);
  await E.click('Done');
  await wait(300);
  r.note('Done ends the row of tools', (await surfaces()) === '', await surfaces());

  // ================= every panel closes with Esc (and with its button again)
  const panels = [];
  for (const [label, id] of [['Comments', 'comments'], ['Thumbnails', 'thumbnails'], ['Outline', 'outline'], ['Search', 'search']]) {
    await calm();
    await E.click(label);
    await wait(400);
    const open = (await surfaces()).includes(id);
    await E.view('v.focus()');
    await h.page.keyboard.press('Escape');
    await wait(350);
    const escClosed = !(await surfaces()).includes(id);
    await E.click(label);
    await wait(350);
    await E.click(label);
    await wait(350);
    const clickClosed = !(await surfaces()).includes(id);
    if (!open || !escClosed || !clickClosed) panels.push(`${label}: opens ${open}, Esc closes ${escClosed}, its button again closes ${clickClosed}`);
  }
  r.note('Comments, Thumbnails, Contents and Find: each closes with Esc, and with its button clicked again', panels.length === 0, panels);
  await calm();

  // ================= right-click
  const o = await E.origin();
  await h.page.mouse.click(o.x + o.w / 2, o.y + o.h / 2, { button: 'right' });
  await wait(400);
  const plain = await L(() => [...document.querySelectorAll('.menu .menu-item, .menu button, .menu [role="menuitem"]')].map((x) => x.textContent.trim()));
  r.note('a right-click on the page opens a menu: find, layout, colours, reading mode, full screen, print', ['Find', 'One page', 'Two pages side by side', 'Original colours', 'Reading mode', 'Full screen', 'Print'].every((w) => plain.some((p) => p.startsWith(w))), plain);
  await h.page.keyboard.press('Escape');
  await wait(200);
  await E.selectWord('alpha', 0);
  await wait(300);
  const w = await E.word('alpha', 0);
  await h.page.mouse.click(w.x + w.w / 2, w.y + w.h / 2, { button: 'right' });
  await wait(400);
  const withWords = await L(() => [...document.querySelectorAll('.menu .menu-item, .menu button, .menu [role="menuitem"]')].map((x) => x.textContent.trim()));
  r.note('…on selected words it starts with Copy, Highlight, Underline, Strike out', ['Copy', 'Highlight', 'Underline', 'Strike out'].every((x) => withWords.some((p) => p.startsWith(x))), withWords.slice(0, 5));
  const hl = await L(() => { const b = [...document.querySelectorAll('.menu .menu-item, .menu button, .menu [role="menuitem"]')].find((x) => x.textContent.trim().startsWith('Highlight')); b?.click(); return !!b; });
  await until(() => E.dirty(), 3000);
  r.note('…and Highlight there highlights them', hl && (await V(`return v.get('annotation').list().length`)) === 1 && (await E.dirty()));
  await V(`return v.commands.execute('history:undo').then(() => true)`);
  await until(async () => !(await E.dirty()), 3000);
  await wait(900);
  const statusLine = () => L(() => document.querySelector('footer.status')?.textContent ?? '');
  r.note('…and Undo takes it back: nothing left unsaved (the tab and the status line both say so)', !(await E.dirty()) && !/Unsaved/.test(await statusLine()) && (await V(`return v.get('annotation').list().length`)) === 0, await E.status());
  await V(`return v.commands.execute('history:redo').then(() => true)`);
  await until(() => E.dirty(), 3000);
  r.note('…and Redo brings it back, unsaved again', (await E.dirty()) && /Unsaved/.test(await statusLine()), await statusLine());
  await V(`return v.commands.execute('history:undo').then(() => true)`);
  await until(async () => !(await E.dirty()), 3000);

  // ================= reading mode and full screen
  await calm();
  const before = await barH();
  await E.click('Reading mode');
  await wait(600);
  const hidden = await barH();
  const box = await L(() => document.querySelector('.editor-host.active .epdf-host').getBoundingClientRect().toJSON());
  await h.page.mouse.move(box.x + box.width / 2, box.y + 8);
  await wait(400);
  const atTop = await barH();
  await h.page.mouse.move(box.x + box.width / 2, box.y + 420);
  await wait(1200);
  const away = await barH();
  r.note('Reading mode: only the pages; the bar comes back at the top edge and goes again', before > 30 && hidden === 0 && atTop > 30 && away === 0, { before, hidden, atTop, away });
  r.note('…the map and "you are here" go too', !(await L(() => !!document.querySelector('.editor-host.active .map-strip')?.offsetParent)));
  await E.view('v.focus()');
  await h.page.keyboard.press('Escape');
  await wait(400);
  r.note('…Esc leaves it', (await barH()) > 30, await barH());
  await h.page.keyboard.press('Alt+r');
  await wait(400);
  const byKey = await barH();
  await h.page.keyboard.press('Alt+r');
  await wait(400);
  r.note('…Alt+R goes in and out of it', byKey === 0 && (await barH()) > 30, byKey);
  await h.page.keyboard.press('F11');
  await wait(1000);
  r.note('Full screen: no bar of the viewer and no row of tabs, only the pages', (await barH()) === 0 && !(await L(() => !!document.querySelector('.tabbar')?.offsetParent)) && !(await L(() => !!document.querySelector('.titlebar')?.offsetParent)));
  await h.page.mouse.move(box.x + box.width / 2, 6);
  await wait(400);
  r.note('…the bar comes back at the top edge', (await barH()) > 30, await barH());
  await h.page.mouse.move(box.x + box.width / 2, 500);
  await E.view('v.focus()');
  await h.page.keyboard.press('Escape');
  await wait(700);
  r.note('…Esc leaves full screen', !(await L(() => document.documentElement.classList.contains('reading-full'))));

  // ================= the slide when turning pages (off by itself)
  const slideOf = () => V(`return v.get('stage').getSettings().scrollBehavior`);
  const off = await slideOf();
  await E.click('Layout');
  await E.click('Slide when turning pages');
  await wait(300);
  const on = await slideOf();
  await E.click('Layout');
  await E.click('Slide when turning pages');
  await wait(300);
  r.note('"Slide when turning pages" (in Layout) is off by itself, and turns a gentle slide on and off', off === 'instant' && on === 'smooth' && (await slideOf()) === 'instant', { off, on });

  // ================= the map beside the pages
  const map = await L(() => { const m = document.querySelector('.editor-host.active .map-strip'); if (!m?.offsetParent) return null; const q = m.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top, h: q.height }; });
  r.note('the map is beside the pages again', !!map, map);
  if (map) {
    await h.page.mouse.click(map.x, map.y + map.h * 0.8);
    await until(async () => Number(/^Page (\d+)/.exec(await E.status())?.[1]) >= 6, 4000);
    r.note('…a click on it, low down, goes there (a page near the end)', Number(/^Page (\d+)/.exec(await E.status())?.[1]) >= 6, await E.status());
  }

  // ================= the document's properties (EmbedPDF reads and changes them; its bar had no place for them)
  await calm();
  const pdfBefore = fs.readFileSync(h.file('doc.pdf'));
  await E.menu('Menu', 'Document properties…');
  await until(() => L(() => !!document.querySelector('.modal .props-row')), 3000);
  const rows = await L(() => [...document.querySelectorAll('.modal .props-row')].map((r) => r.querySelector('.props-name').textContent));
  r.note('Menu → Document properties: title, author, subject, keywords, and what made it, dates, pages, size', ['Title', 'Author', 'Subject', 'Keywords', 'Made with', 'Created', 'Changed', 'Pages', 'Size'].every((n) => rows.includes(n)), rows);
  await L(() => {
    const set = (label, v) => { const i = [...document.querySelectorAll('.modal input')].find((x) => x.getAttribute('aria-label') === label); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    set('Title', 'Lampnote title test');
    set('Author', 'A. Writer');
    [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Change').click();
  });
  await until(() => E.dirty(), 4000);
  r.note('…changing the title and author makes the tab unsaved (nothing written yet)', (await E.dirty()) && fs.readFileSync(h.file('doc.pdf')).equals(pdfBefore));
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  const after = fs.readFileSync(h.file('doc.pdf'));
  const has = (t) => after.includes(Buffer.from(t, 'latin1')) || after.includes(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(t, 'utf16le').swap16()])) || after.toString('latin1').includes(Buffer.from(t, 'utf16le').swap16().toString('hex').toUpperCase());
  r.note('…Save writes them into the PDF, added to its end', after.length > pdfBefore.length && after.subarray(0, pdfBefore.length).equals(pdfBefore) && has('Lampnote title test') && has('A. Writer'), `${pdfBefore.length} → ${after.length}`);
  await E.ready();
  await wait(600);
  await E.menu('Menu', 'Document properties…');
  await until(() => L(() => !!document.querySelector('.modal .props-row')), 3000);
  const title = await L(() => [...document.querySelectorAll('.modal input')].find((x) => x.getAttribute('aria-label') === 'Title')?.value);
  r.note('…and read again, the PDF has the new title', title === 'Lampnote title test', title);
  await L(() => [...document.querySelectorAll('.modal button')].find((b) => /Cancel|Close/.test(b.textContent))?.click());

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
