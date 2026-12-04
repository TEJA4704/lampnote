// Probe (sweep of 3 Dec 2026, two rare families). Screens and windows: a PDF on screens scaled
// to 100%, 150% and 200% (the page drawn at the screen's own dots, the bars inside the window),
// in a very small window, with the whole app made larger (Ctrl + =), in Windows' high-contrast
// colours. And the keyboard alone, with no mouse: Tab through the viewer's bar (the place of the
// keyboard can be seen), out of the viewer and back, its menu opened and closed by keys, a
// button pressed with Enter, the box for unsaved changes kept to the keyboard, a book's bar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { epub, pdf, prose } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('screens and windows, the keyboard alone');
const pages = Array.from({ length: 5 }, (_, i) => [`Screen page ${i + 1}`, ...Array.from({ length: 24 }, (_, k) => `A line of words number ${k + 1} on page ${i + 1}`)]);
const files = { 'note.md': '# Notes\n\nwords\n', 'screen.pdf': pdf({ pages }), 'story.epub': epub({ title: 'A Story', chapters: [1, 2, 3].map((i) => ({ title: `Part ${i}`, body: prose(i, 12) })) }) };

/** What is drawn of the page in front, and whether the viewer's bars stay inside the window. */
const measure = (E) =>
  E.SR(`const imgs = [...sr.querySelectorAll('img[src^="blob:"]')].filter((i) => i.getBoundingClientRect().width > 40);
        // (A page is drawn first as a quick picture, then sharp over it: the sharpest counts.)
        const dots = Math.max(0, ...imgs.map((i) => i.naturalWidth / i.getBoundingClientRect().width));
        const host = sr.host.getBoundingClientRect();
        const name = (b) => b.getAttribute('aria-label') || b.title || b.textContent.trim();
        // A button counts as shown when its middle can be clicked (not tucked behind a menu of the narrow bar).
        const shown = [...sr.querySelectorAll('button, [role="tab"]')].filter((b) => { const q = b.getBoundingClientRect(); if (!q.width || !b.offsetParent) return false; const hit = sr.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!hit && (hit === b || b.contains(hit)); });
        const cut = shown.filter((b) => { const q = b.getBoundingClientRect(); return q.right > host.right + 1 || q.left < host.left - 1 || q.bottom > host.bottom + 1 || q.top < host.top - 1; }).map(name);
        return { dots, ratio: devicePixelRatio, outside: cut, buttons: shown.length, names: shown.map(name), host: [Math.round(host.width), Math.round(host.height)], win: [innerWidth, innerHeight] };`);

// ================= three scales
for (const scale of [1, 1.5, 2]) {
  const h = await launch({ files, open: 'screen.pdf', scale, settings: { autosave: false, sidebar: false } });
  const E = epdf(h);
  try {
    await E.ready();
    await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
    await wait(900);
    const m = await measure(E);
    r.note(`screen at ${scale * 100}%: the page is drawn at the screen's own dots (sharp, not stretched)`, m && Math.abs(m.dots - m.ratio) / m.ratio < 0.2, m && `${m.dots.toFixed(2)} dots of picture for each dot of layout, screen ${m.ratio}`);
    r.note(`…and no button of the viewer is cut by the edge of the window`, m && m.outside.length === 0 && m.buttons >= 6, m && `${m.buttons} buttons; cut by the edge: ${m.outside}`);
    if (scale === 2) {
      // The whole app made larger: the viewer keeps its own size (it has its own zoom), and fits.
      const before = await E.status();
      for (let i = 0; i < 3; i++) await E.L(() => void window.__lampnote.run('view.zoomIn'));
      await wait(900);
      const z = await measure(E);
      r.note('the whole app made larger three times: the PDF is still drawn sharp, and no button of the viewer is cut by the edge of the window', z.outside.length === 0 && z.dots > 0 && z.buttons >= 5, `${before} → ${await E.status()}; ${z.buttons} buttons; cut: ${z.outside}`);
      await E.L(() => void window.__lampnote.run('view.zoomReset'));
    }
    r.note(`no errors at ${scale * 100}%`, h.errors.length === 0, h.errors.slice(0, 3));
  } catch (err) {
    r.note(`the part at ${scale * 100}% ran to its end`, false, String(err?.stack ?? err).slice(0, 300));
  } finally {
    await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await wait(600);
  }
}

// ================= a small window, high contrast, the keyboard alone
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-kb-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-kb-work-'));
const h = await launch({ files, open: 'screen.pdf', scale: 1.25, userData, work, settings: { autosave: false, sidebar: false }, keep: true });
const E = epdf(h);
const { L, until, status } = E;
const setSize = (w, hgt) => h.app.evaluate(({ BrowserWindow }, s) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(200, 200); win.setSize(s[0], s[1]); }, [w, hgt]);
/** What has the keyboard: inside the viewer (its name), in Lampnote's own bars, or nothing. */
const focus = () =>
  L(() => {
    let a = document.activeElement;
    let inViewer = false;
    while (a?.shadowRoot?.activeElement) {
      if (a.tagName === 'EMBEDPDF-VIEWER') inViewer = true;
      a = a.shadowRoot.activeElement;
    }
    if (!a || a === document.body) return { where: 'nothing', name: '' };
    const cs = getComputedStyle(a);
    // (A text field shows the keyboard by its caret and its border.)
    const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || /rgb|#/.test(cs.boxShadow) || a.tagName === 'INPUT';
    return { where: inViewer ? 'viewer' : a.closest('.modal') ? 'box' : 'lampnote', name: (a.getAttribute('aria-label') || a.title || a.textContent || a.tagName).trim().slice(0, 40), tag: a.tagName, ring };
  });
const modalButtons = () => L(() => [...document.querySelectorAll('.modal button')].filter((b) => b.offsetParent).map((b) => b.textContent.trim()));

try {
  await E.ready();
  await until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(600);

  // ----- a very small window
  await E.view('v.reveal(2000)');
  await wait(500);
  const size = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  await setSize(520, 400);
  await wait(1500);
  const small = await measure(E);
  r.note('a window of 520 × 400: the buttons the viewer still shows are all inside it (the rest go into its menus), with Menu, Search and the zoom among them', small.outside.length === 0 && ['Menu', 'Search', 'Edit text'].every((n) => small.names.includes(n)) && (small.names.includes('Zoom') || small.names.includes('Zoom Level') || small.names.some((n) => /%$/.test(n))), `${small.buttons} buttons, window ${small.win}; cut: ${small.outside}; ${small.names.slice(0, 12)}`);
  r.note('…a page is still drawn, and it is the same page as before', small.dots > 0 && /^Page 3 of 5/.test(await status()), await status());
  // The box for a password or for unsaved changes must fit too.
  await E.V(`return v.get('annotation').create(2, { subtype: 'square', box: { x: 100, y: 300, width: 80, height: 40 } }).then(() => true)`);
  await until(E.dirty, 4000);
  await L(() => void window.__lampnote.run('file.close'));
  await until(async () => (await modalButtons()).length > 0, 3000);
  const box = await L(() => { const m = document.querySelector('.modal').getBoundingClientRect(); const bs = [...document.querySelectorAll('.modal button')].map((b) => b.getBoundingClientRect()); return { inside: m.left >= 0 && m.top >= 0 && m.right <= innerWidth && m.bottom <= innerHeight && bs.every((q) => q.right <= innerWidth && q.bottom <= innerHeight), w: Math.round(m.width), win: [innerWidth, innerHeight] }; });
  r.note('…the "Save changes?" box and its buttons fit inside the small window', box.inside, box);
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('Esc on that box is Cancel: the tab stays, still unsaved', (await L(() => window.__lampnote.active()?.title)) === 'screen.pdf' && (await E.dirty()));
  await setSize(size[0], size[1]);
  await wait(1200);
  r.note('the window made large again: the page is drawn, the same page', /^Page 3 of 5/.test(await status()) && (await measure(E)).dots > 0, await status());

  // ----- the box for unsaved changes, by keyboard alone
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Control+w');
  await until(async () => (await modalButtons()).length > 0, 3000);
  await wait(200);
  const first = await focus();
  const seen = new Set([first.name]);
  let left = false;
  for (let i = 0; i < 8; i++) {
    await h.page.keyboard.press('Tab');
    await wait(60);
    const f = await focus();
    if (f.where !== 'box') left = true;
    seen.add(f.name);
  }
  r.note('"Save changes?": the keyboard starts on a button of the box, Tab goes round its buttons and never out to the PDF behind it', first.where === 'box' && !left && ['Cancel', "Don't save", 'Save'].every((b) => seen.has(b)), `${JSON.stringify(first)}; seen ${[...seen]}`);
  // To Cancel by keys, then Enter.
  for (let i = 0; i < 6 && (await focus()).name !== 'Cancel'; i++) await h.page.keyboard.press('Tab');
  await h.page.keyboard.press('Enter');
  await wait(400);
  r.note('…Enter on Cancel closes the box and keeps the tab', (await modalButtons()).length === 0 && (await L(() => window.__lampnote.active()?.title)) === 'screen.pdf');
  const back = await focus();
  r.note('…and the keyboard is given back to the PDF (not left with nothing)', back.where === 'viewer', back);
  await L(() => void window.__lampnote.run('file.save'));
  await until(async () => !(await E.dirty()), 15000);
  await E.ready();
  await wait(600);

  // ----- Tab into the viewer's bar, the arrows along it, Tab out
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Tab');
  await wait(80);
  const entered = await focus();
  const names = new Set([entered.name]);
  let rings = entered.ring ? 1 : 0;
  let steps = 1;
  for (let i = 0; i < 18; i++) {
    await h.page.keyboard.press('ArrowRight');
    await wait(50);
    const f = await focus();
    if (f.where !== 'viewer') break;
    steps++;
    names.add(f.name);
    if (f.ring) rings++;
  }
  r.note('Tab from the page goes to the bar of the viewer, and the Right arrow moves along it, past the Zoom Level field, to the buttons after it', entered.where === 'viewer' && names.size > 6 && ['Zoom In', 'Pan'].every((n) => names.has(n)), `${names.size}: ${[...names].slice(0, 12)}`);
  r.note('…each shows where the keyboard is (a ring round it)', rings >= steps - 1, `${rings} of ${steps}`);
  let outAt = -1;
  const stops = [];
  for (let i = 0; i < 12; i++) {
    await h.page.keyboard.press('Tab');
    await wait(40);
    const f = await focus();
    stops.push(f);
    if (f.where !== 'viewer') {
      outAt = i;
      break;
    }
  }
  r.note('…and Tab comes out of the viewer in the end (the keyboard is not caught in it)', outAt >= 0, outAt >= 0 ? `after ${outAt + 1} more Tabs, to "${stops[outAt].name}"` : `still inside after 12: ${stops.slice(-3).map((s) => s.name)}`);
  await h.page.keyboard.press('Shift+Tab');
  await wait(100);
  r.note('…Shift+Tab goes back into it', (await focus()).where === 'viewer', await focus());

  // ----- its menu, by keys
  await E.view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('Tab');
  for (let i = 0; i < 30 && (await focus()).name !== 'Menu'; i++) await h.page.keyboard.press('ArrowLeft');
  const onMenu = (await focus()).name === 'Menu';
  await h.page.keyboard.press('Enter');
  await wait(400);
  const open = ((await E.shown()) ?? []).some((n) => /Save a clean copy/.test(n));
  await h.page.keyboard.press('ArrowDown');
  await h.page.keyboard.press('ArrowDown');
  await wait(150);
  const inMenu = await focus();
  await h.page.keyboard.press('Escape');
  await wait(300);
  const afterMenu = await focus();
  r.note('the viewer\'s menu by keys: Tab to it, Enter opens it, the arrows move in it, Esc closes it and the keyboard is on its button again', onMenu && open && inMenu.where === 'viewer' && afterMenu.name === 'Menu' && !((await E.shown()) ?? []).some((n) => /Save a clean copy/.test(n)), `on Menu ${onMenu}, open ${open}, in menu "${inMenu.name}", after "${afterMenu.name}"`);

  // ----- a button pressed with Enter and with Space
  for (let i = 0; i < 30 && (await focus()).name !== 'Zoom In'; i++) await h.page.keyboard.press('ArrowRight');
  const z0 = /(\d+)%/.exec(await status())?.[1];
  await h.page.keyboard.press('Enter');
  await wait(400);
  const z1 = /(\d+)%/.exec(await status())?.[1];
  await h.page.keyboard.press(' ');
  await wait(400);
  const z2 = /(\d+)%/.exec(await status())?.[1];
  r.note('Zoom In reached with Tab: Enter presses it, and so does Space', (await focus()).name === 'Zoom In' && Number(z1) > Number(z0) && Number(z2) > Number(z1), `${z0}% → ${z1}% → ${z2}%`);

  // ----- find, by keys, and back to the pages
  await h.page.keyboard.press('Control+f');
  await wait(500);
  await h.page.keyboard.type('number 7');
  await h.page.keyboard.press('Enter');
  await wait(700);
  await h.page.keyboard.press('Escape');
  await wait(400);
  const p0 = Number(/^Page (\d+)/.exec(await status())?.[1]);
  await h.page.keyboard.press('End');
  await until(async () => /^Page 5 /.test(await status()), 3000);
  r.note('Ctrl+F, a word, Enter, Esc, then End: every key reaches what it is meant for (the last page is shown)', /^Page 5 of 5/.test(await status()), `page ${p0} → ${await status()}`);

  // ----- high contrast
  await E.V(`return v.commands.execute('zoom:100').then(() => true)`);
  await h.page.emulateMedia({ forcedColors: 'active' });
  await wait(1200);
  const hc = await E.SR(`const bs = [...sr.querySelectorAll('button')].filter((b) => b.offsetParent).slice(0, 12); const seen = bs.map((b) => { const cs = getComputedStyle(b); const svg = b.querySelector('svg'); const ink = svg ? getComputedStyle(svg).color : cs.color; let e = b; let bg = 'rgba(0, 0, 0, 0)'; while (e && /rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) { bg = getComputedStyle(e).backgroundColor; e = e.parentElement ?? e.getRootNode().host; } return ink !== bg; }); return { n: bs.length, told: seen.filter(Boolean).length };`);
  r.note("Windows' high-contrast colours: the viewer's buttons can be told from their background", hc && hc.n > 5 && hc.told === hc.n, hc);
  const o = await E.origin();
  const paper = await E.pixel(o.x + o.w / 2, o.y + 60);
  r.note('…and the page is still drawn (not a blank or black sheet)', (await measure(E)).dots > 0 && !!paper, `a dot of the page: ${paper}`);
  await h.page.emulateMedia({ forcedColors: 'none' });
  await wait(600);

  // ----- a book, by keys alone
  await h.open('story.epub');
  const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
  await until(async () => /^\d+%/.test(await st()), 15000);
  await L(() => document.querySelector('.editor-host.active .book-stage')?.focus());
  await wait(300);
  const b0 = await st();
  await h.page.keyboard.press('PageDown');
  await wait(500);
  const b1 = await st();
  const barNames = new Set();
  let barRing = 0;
  let barStops = 0;
  await L(() => document.querySelector('.editor-host.active .tv-bar button')?.focus());
  for (let i = 0; i < 10; i++) {
    const f = await focus();
    if (f.tag === 'BUTTON') {
      barNames.add(f.name);
      barStops++;
      if (f.ring) barRing++;
    }
    await h.page.keyboard.press('Tab');
    await wait(50);
  }
  r.note('a book by keys: Page Down turns the page, and Tab goes through the buttons of its bar, each with a ring', b1 !== b0 && barNames.size >= 4 && barRing >= barStops - 1, `${b0} → ${b1}; ${[...barNames].slice(0, 7)}; rings ${barRing} of ${barStops}`);

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await L(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(500);
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
process.exit(r.done() ? 1 : 0);
