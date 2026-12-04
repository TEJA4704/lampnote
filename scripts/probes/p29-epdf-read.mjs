// Probe: reading a PDF in the view drawn by EmbedPDF's viewer (Lampnote's fork of 3.5.0), as a
// person does, with a real mouse and keys. Opening, the page in the status bar, the contents,
// "you are here", places (pins and the trail land where they were made), Page Down, Page Up,
// Space, Home and End, Space on a button, find, selecting words, links (out of the PDF only
// with Ctrl+click), a PDF with scripts and a "launch" action, files that are empty, cut short
// or not PDFs, a PDF locked with a password, the theme's colours on the viewer and on the
// pages, full screen, a file changed on disk. Nothing may run, nothing may reach the network.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { lockedPdf, pdf } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('reading a PDF (EmbedPDF)');

// A listener on this computer that counts every request: nothing may ever arrive.
const hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.url);
  res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
  res.end('x');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const U = `http://127.0.0.1:${server.address().port}`;

const lines = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1} of the page, with some words to read`);
const book = pdf({
  pages: Array.from({ length: 12 }, (_, i) => [`Chapter page ${i + 1}`, ...lines(30, 'p' + (i + 1)), ...(i === 7 ? ['The word zebrafish is only here.'] : [])]),
  outline: [
    { title: 'One', page: 0 },
    { title: 'Two', page: 4 },
    { title: 'Three', page: 9 },
  ],
  pictures: [{ page: 0, rect: [380, 420, 120, 80], rgb: [200, 30, 30] }],
});
// Lines at y = 740, 718, 696, 674, 652 (PDF units, from the bottom).
const linkLine = (k) => [68, 740 - k * 22 - 5, 420, 740 - k * 22 + 15];
const hostilePdf = pdf({
  pages: [['Hostile PDF, page one', 'A link out of the PDF', 'A link that launches a program', 'A link that is a script', 'A link to page three'], ['Page two'], ['Page three']],
  outline: [{ title: 'One', page: 0 }, { title: 'Two', page: 1 }, { title: 'Three', page: 2 }],
  links: [
    { page: 0, rect: linkLine(1), uri: `${U}/pdf-uri` },
    { page: 0, rect: linkLine(2), launch: 'C:/Windows/System32/calc.exe' },
    { page: 0, rect: linkLine(3), js: `app.launchURL("${U}/pdf-js-link")` },
    { page: 0, rect: linkLine(4), goto: 2 },
  ],
  openJs: `app.launchURL("${U}/pdf-open-js"); this.submitForm("${U}/pdf-submit");`,
});
const smallPdf = pdf({ pages: [['Secret page one'], ['Page two'], ['Page three']] });
const noise = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 2654435761) % 251));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-epdf-made-'));
const PASS = 'Lamp-Test-Pass-42';
const locked = lockedPdf(smallPdf, PASS, temp);
const files = {
  'note.md': '# Notes\n',
  'book.pdf': book,
  'hostile.pdf': hostilePdf,
  'small.pdf': smallPdf,
  'empty.pdf': Buffer.alloc(0),
  'words.pdf': 'These are only words, not a PDF.\n',
  'cut.pdf': hostilePdf.subarray(0, Math.floor(hostilePdf.length / 2)),
  'noise.pdf': Buffer.concat([Buffer.from('%PDF-1.7\n'), noise(20000)]),
  ...(locked ? { 'locked.pdf': locked } : {}),
};
const h = await launch({ files, open: 'note.md', scale: 1.25, settings: { autosave: false, sidebar: false, appearance: 'light', lightTheme: 'paper' } });
const E = epdf(h);
const { L, SR, V, view, status, until } = E;
await h.app.evaluate(({ shell }) => {
  globalThis.__opened = [];
  shell.openExternal = async (u) => {
    globalThis.__opened.push(u);
  };
  shell.openPath = async (u) => {
    globalThis.__opened.push('path:' + u);
    return '';
  };
});
const opened = () => h.app.evaluate(() => globalThis.__opened.slice());
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const modal = () => L(() => { const m = document.querySelector('.overlay .modal'); return m ? { text: m.textContent } : null; });
const alive = async (ms = 15000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
const viewState = () =>
  L(() => {
    const d = window.__lampnote.active();
    const v = window.__lampnote.places.richViewOf(d);
    const host = document.querySelector('.editor-host.active');
    return { status: v?.status?.() ?? '', problem: host?.querySelector('.tree-problem:not([hidden])')?.textContent ?? null, dirty: !!d?.dirty };
  });
async function openAndSettle(name, limit = 20000) {
  const t0 = Date.now();
  await Promise.race([h.open(name), wait(limit)]);
  for (;;) {
    const s = await Promise.race([viewState(), wait(5000).then(() => null)]);
    const settled = s && (s.problem || (s.status && s.status !== 'Opening…'));
    if (settled || Date.now() - t0 > limit) return { ...(s ?? {}), ms: Date.now() - t0, settled: !!settled };
    await wait(150);
  }
}
const ctrlClick = async (p) => {
  await h.page.keyboard.down('Control');
  await h.page.mouse.click(p.x, p.y);
  await h.page.keyboard.up('Control');
};

try {
  // ================= opening
  const t0 = Date.now();
  await h.open('book.pdf');
  const ms = await E.ready();
  r.note('a PDF opens in the viewer and the status bar says its page', ms >= 0 && /^Page 1 of 12 · \d+%/.test(await status()), `${await status()} after ${Date.now() - t0} ms`);
  r.note('the viewer fetched the file from the shell (streamed from disk, not handed over in memory)', (await L(() => window.__lampnotePdfTiming?.source)) === 'url', await L(() => JSON.stringify(window.__lampnotePdfTiming)));
  r.note('the page is drawn (a picture of it is on screen)', (await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000)) >= 0);
  await wait(600);

  // ================= the viewer's own tools: all there, Lampnote's among them
  const names = await E.shown();
  // (The six kinds of tools are under More tools, on the main bar.)
  await wait(300);
  await E.click('More tools');
  await wait(300);
  const kinds = (await SR(`return [...sr.querySelectorAll('[role="menuitem"]')].filter((b) => b.offsetParent).map((b) => b.textContent.trim())`)) ?? [];
  await h.page.keyboard.press('Escape');
  await wait(200);
  await h.page.keyboard.press('Escape');
  await wait(200);
  const want = ['Menu', 'Thumbnails', 'Edit text', 'Highlight', 'More tools', 'Search', 'Comments'];
  const wantKinds = ['Annotate', 'Shapes', 'Insert', 'Form', 'Redact', 'Measure'];
  r.note('its tools are all on: marking, shapes, stamps and signatures, forms, blacking out, measuring (under Edit), comments', want.every((w) => names.includes(w)) && wantKinds.every((k) => kinds.includes(k)), { bar: want.filter((w) => !names.includes(w)), edit: wantKinds.filter((k) => !kinds.includes(k)) });
  r.note('its own "Open" and its own document tabs are off (files open in Lampnote, each in a tab of Lampnote\'s)', !names.includes('Open') && !names.some((n) => /^book(\.pdf)?$/.test(n)), names.filter((n) => /open|book/i.test(n)));
  await E.click('Menu');
  const menu = await E.shown();
  const rows = ['Save', 'Save a clean copy…', 'Earlier saves…', 'Protect a copy with a password…', 'Print', 'Full screen'];
  r.note('its document menu has Save, a clean copy, earlier saves, a password, Print and Full screen', rows.every((w) => menu.some((m) => m.startsWith(w))), rows.filter((w) => !menu.some((m) => m.startsWith(w))));
  r.note('…and no "A copy without the password" for a PDF that has none', !menu.some((m) => m.startsWith('A copy without')));
  r.note('…Save shows Ctrl+S; Print shows no Ctrl+P (that key is "Find a document" in Lampnote)', menu.some((m) => /^Save\s*Ctrl\+S$/.test(m)) && menu.includes('Print'), menu.filter((m) => /^(Save|Print)/.test(m)));
  await h.page.keyboard.press('Escape');
  await wait(250);

  // ================= contents, "you are here"
  await until(async () => ((await view('return v.outline()')) ?? []).length === 3, 5000);
  const outline = await view('return v.outline()');
  r.note('its contents are read for the Outline panel (One, Two, Three, each with its page)', JSON.stringify(outline) === JSON.stringify([{ label: 'One', level: 1, at: 0 }, { label: 'Two', level: 1, at: 4000 }, { label: 'Three', level: 1, at: 9000 }]), outline);
  r.note('"you are here" names the chapter being read', JSON.stringify(await view('return v.where()')) === JSON.stringify([{ label: 'One', at: 0 }]), await view('return v.where()'));
  const chip = await L(() => {
    const c = document.querySelector('.editor-host.active .way-here');
    if (!c || c.hidden) return null;
    const b = c.getBoundingClientRect();
    return { top: b.top, text: c.textContent };
  });
  const bars = await SR(`const host = sr.host.getBoundingClientRect(); let bottom = 0; for (const b of sr.querySelectorAll('[role="toolbar"]')) { const q = b.getBoundingClientRect(); if (q.width > host.width * 0.5 && q.top - host.top < 140) bottom = Math.max(bottom, q.bottom); } return bottom;`);
  r.note('…shown below the viewer\'s own bars, not over their buttons', !!chip && chip.top >= bars, { chipTop: chip?.top, barsBottom: bars, text: chip?.text });

  // ================= places
  await view('v.reveal(5400)');
  await wait(600);
  const at = await E.here();
  r.note('a place (a pin, a stop of the trail) lands on its page and its spot on the page', Math.abs(at - 5400) <= 3 && /^Page 6 of 12/.test(await status()), `${at}, ${await status()}`);
  r.note('…and "you are here" follows', JSON.stringify(await view('return v.where()')) === JSON.stringify([{ label: 'Two', at: 4000 }]));
  r.note('a place is named by its page and chapter', (await view('return v.placeLabel(5400)')) === 'Page 6 · Two', await view('return v.placeLabel(5400)'));
  // Lampnote's own Outline panel, beside the viewer.
  await L(() => { window.__lampnote.setSetting('sidebarTab', 'outline'); window.__lampnote.setSetting('sidebar', true); });
  await until(() => L(() => document.querySelectorAll('.outline-row').length === 3), 4000);
  const panel = await L(() => [...document.querySelectorAll('.outline-row')].map((e) => e.textContent.trim() + (e.classList.contains('active') ? '*' : '')));
  r.note('the Outline panel lists the contents, with the chapter being read marked', JSON.stringify(panel) === '["One","Two*","Three"]', panel);
  await h.page.click('.outline-row:has-text("Three")');
  await until(async () => /^Page 10 of 12/.test(await status()), 4000);
  r.note('…and a click on an entry goes to its page', /^Page 10 of 12/.test(await status()), await status());
  await L(() => window.__lampnote.setSetting('sidebar', false));
  await wait(500);

  // ================= the keys people read with
  await view('v.focus()');
  await wait(300);
  const step = async (key) => {
    const a = await E.here();
    await h.page.keyboard.press(key);
    await wait(450);
    return (await E.here()) - a;
  };
  const down = await step('PageDown');
  r.note('Page Down goes on by most of a screen', down > 250 && down < 1000, down);
  const up = await step('PageUp');
  r.note('Page Up goes back by the same', Math.abs(up + down) <= 3, up);
  const space = await step('Space');
  r.note('Space goes on by a screen', Math.abs(space - down) <= 3, space);
  const back = await step('Shift+Space');
  r.note('Shift+Space goes back', Math.abs(back + down) <= 3, back);
  await h.page.keyboard.press('End');
  await wait(500);
  r.note('End goes to the last page', /^Page 12 of 12/.test(await status()), await status());
  await h.page.keyboard.press('Home');
  await wait(500);
  r.note('Home goes to the first', /^Page 1 of 12/.test(await status()), await status());
  // Space on a button presses the button; it does not scroll the pages.
  const zoomIn = await E.control('Zoom In');
  const before = { here: await E.here(), status: await status() };
  await SR(`[...sr.querySelectorAll('button')].find((b) => b.offsetParent && b.getAttribute('aria-label') === 'Zoom In')?.focus()`);
  await h.page.keyboard.press('Space');
  await wait(500);
  const zoomed = await status();
  r.note('Space on a focused button presses the button (Zoom In), and the pages stay where they are', !!zoomIn && zoomed !== before.status && Math.floor((await E.here()) / 1000) === Math.floor(before.here / 1000), `${before.status} → ${zoomed}`);
  r.note('the status bar follows the zoom', /· 1[1-9]\d%|· [2-9]\d\d%/.test(zoomed), zoomed);
  await E.click('Zoom Out');
  await wait(300);
  // Ctrl + wheel is the pages' own zoom here, not the size of Lampnote's own text.
  const o = await E.origin();
  const appZoom = await L(() => window.__lampnote.settings?.zoom ?? getComputedStyle(document.documentElement).fontSize);
  const z0 = await status();
  await h.page.mouse.move(o.x + o.w / 2, o.y + o.h / 2);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, -240);
  await h.page.keyboard.up('Control');
  await wait(600);
  const z1 = await status();
  r.note('Ctrl + wheel over the pages makes them larger, and leaves the app\'s own size alone', z1 !== z0 && (await L(() => window.__lampnote.settings?.zoom ?? getComputedStyle(document.documentElement).fontSize)) === appZoom, `${z0} → ${z1}`);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, 240);
  await h.page.keyboard.up('Control');
  await wait(500);

  // ================= find
  await view('v.focus()');
  await h.page.keyboard.press('Control+f');
  await wait(600);
  const box = await SR(`const i = [...sr.querySelectorAll('input')].find((i) => i.offsetParent && /search/i.test(i.placeholder || i.getAttribute('aria-label') || '')); return i ? { focused: sr.activeElement === i } : null;`);
  r.note('Ctrl+F opens the viewer\'s find, ready to type in', !!box && box.focused, box);
  await h.page.keyboard.type('zebrafish');
  await h.page.keyboard.press('Enter');
  await until(async () => (await V(`return v.get('search').listHits().length`)) === 1, 6000);
  await wait(500);
  r.note(
    'a word that is on one page only is found there, and the view goes to it',
    (await V(`return v.get('search').listHits().length`)) === 1 && /^Page 8 of 12/.test(await status()),
    `${await V(`return v.get('search').listHits().length`)} hit(s), ${await status()}, find: ${JSON.stringify(await L(() => window.__lampnotePdfFind ?? null))}, typed into: ${await SR(`return [...sr.querySelectorAll('input')].filter((i) => i.offsetParent).map((i) => (i.placeholder || i.type) + '=' + i.value).join(' | ')`)}`,
  );
  await E.click('Close');
  await wait(200);

  // ================= selecting words
  await view('v.reveal(0)');
  await wait(500);
  const word = await E.selectWord('Chapter page 1');
  await wait(500);
  const picked = await view('return v.selectedText()');
  r.note('words dragged over with the mouse are selected, and Lampnote has them (for the AI helper)', picked === 'Chapter page 1', JSON.stringify(picked));
  const bar = await E.shown();
  r.note('…and the viewer offers Copy, Highlight, Underline and Strikeout beside them', ['Copy', 'Highlight', 'Underline', 'Strikeout'].every((w) => bar.includes(w)), bar.slice(-6));
  await h.page.keyboard.press('Control+c');
  await wait(300);
  const clip = await h.app.evaluate(({ clipboard }) => clipboard.readText());
  r.note('Ctrl+C copies them', clip === 'Chapter page 1', JSON.stringify(clip));
  await h.page.mouse.click(word.x + word.w + 200, word.y + 300);
  await wait(200);
  r.note('the passage is kept for the AI helper after the selection is let go', (await view('return v.selectedText()')) === 'Chapter page 1');

  // ================= the theme
  // The colour of the viewer's top bar, read off the screen (between two groups of its buttons).
  const barSpot = await SR(`const host = sr.host.getBoundingClientRect(); return { x: host.left + host.width * 0.3, y: host.top + 6 }`);
  const rgbOf = (css) => {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css);
    return m ? `${m[1]},${m[2]},${m[3]}` : '';
  };
  const near = (a, b) => a.split(',').every((v, i) => Math.abs(Number(v) - Number(b.split(',')[i])) <= 3);
  const themed = async () => ({
    bar: await E.pixel(barSpot.x, barSpot.y),
    app: rgbOf(await L(() => getComputedStyle(document.querySelector('.app')).backgroundColor)),
  });
  const light = await themed();
  await L(() => window.__lampnote.setSetting('appearance', 'dark'));
  await L(() => window.__lampnote.setSetting('darkTheme', 'midnight'));
  await wait(900);
  const dark = await themed();
  r.note('the viewer\'s bars are in the theme\'s colours, and follow a change of theme', near(light.bar, light.app) && near(dark.bar, dark.app) && light.bar !== dark.bar, { light, dark });
  // Page 1 has a picture of one colour (200, 30, 30) at 380..500 x 292..372 from its top-left.
  const PICTURE = '200,30,30';
  await view('v.reveal(260)');
  await wait(500);
  const spots = async () => {
    // (While the viewer is being made again there is no page to ask about: not yet, then.)
    try {
      const paper = await E.onScreen(0, { x: 545, y: 330, width: 2, height: 2 });
      const picture = await E.onScreen(0, { x: 440, y: 330, width: 2, height: 2 });
      if (!paper || !picture) return { paper: 'none', picture: 'none' };
      return { paper: await E.pixel(paper.x, paper.y), picture: await E.pixel(picture.x, picture.y) };
    } catch {
      return { paper: 'none', picture: 'none' };
    }
  };
  /** The page drawn again in other colours: until the paper has the colour wanted. */
  const pagesIn = async (want) => {
    let now = await spots();
    await until(async () => near((now = await spots()).paper, want), 12000, 250);
    return now;
  };
  // The pages take the theme's colours: one choice (the theme) for the bars and the pages.
  const bg = rgbOf(await L(() => getComputedStyle(document.querySelector('.app')).backgroundColor));
  let seen = await pagesIn(bg);
  r.note("the pages take the theme's colours by itself (the theme is the one choice for bars and pages)", near(seen.paper, bg), `${seen.paper} (theme ${bg})`);
  r.note('…and the picture on the page keeps its own colours', near(seen.picture, PICTURE), seen.picture);
  const placeThen = await E.here();
  // Original colours, from the button on the bar: the page as printed.
  await E.click('Original colours');
  seen = await pagesIn('255,255,255');
  r.note('"Original colours" (a button on the bar): the page as printed, white, its picture as it is', seen.paper === '255,255,255' && near(seen.picture, PICTURE), seen);
  r.note('…at the place being read', Math.abs((await E.here()) - placeThen) <= 5 && /^Page 1 of 12/.test(await status()), `${placeThen} → ${await E.here()}`);
  await E.click('Original colours');
  seen = await pagesIn(bg);
  r.note('the same button again: the theme\'s colours again', near(seen.paper, bg), seen.paper);
  // A change of theme: the pages follow it.
  await L(() => window.__lampnote.setSetting('appearance', 'light'));
  await wait(400);
  const lightBg = rgbOf(await L(() => getComputedStyle(document.querySelector('.app')).backgroundColor));
  seen = await pagesIn(lightBg);
  r.note('another theme: the pages follow it (no second choice to make)', near(seen.paper, lightBg) && near(seen.picture, PICTURE), `${seen.paper} (theme ${lightBg})`);
  r.note('the contents and the Outline are still there after the pages were drawn again', ((await view('return v.outline()')) ?? []).length === 3);

  // ================= full screen
  await view('v.focus()');
  await wait(300);
  await h.page.keyboard.press('F11');
  await wait(900);
  const full = await L(() => ({ cls: document.documentElement.classList.contains('reading-full'), tabs: !!document.querySelector('.tabs')?.offsetHeight, viewer: document.querySelector('.editor-host.active embedpdf-viewer').getBoundingClientRect().height, win: window.innerHeight }));
  r.note('F11: full screen, the pages take the whole window', full.cls && full.viewer > full.win * 0.9, full);
  r.note('…and the page is still drawn (not a blank window)', (await SR(`const im = sr.querySelector('img[src^="blob:"]'); return !!im && im.getBoundingClientRect().height > 100`)) === true);
  await h.page.keyboard.press('Escape');
  await wait(700);
  r.note('Esc leaves full screen', (await L(() => document.documentElement.classList.contains('reading-full'))) === false);

  // ================= two PDFs open, each in its tab
  await view('v.reveal(3250)');
  await wait(500);
  await h.open('small.pdf');
  await E.ready();
  r.note('a second PDF opens in a tab of its own', /^Page 1 of 3/.test(await status()), await status());
  await h.open('book.pdf');
  await wait(700);
  r.note('…and back in the first, it is where it was left', Math.abs((await E.here()) - 3250) <= 5 && /^Page 4 of 12/.test(await status()), `${await E.here()}, ${await status()}`);
  await view('v.focus()');
  await wait(300);
  const again = await step('PageDown');
  r.note('…and its keys still work', again > 250, again);

  // ================= print
  // Windows' print dialog cannot be answered from here: the hidden frame the viewer prints
  // from is watched, and its "print" is noted instead of opening the dialog.
  await L(() => {
    window.__printed = null;
    new MutationObserver((records) => {
      for (const rec of records)
        for (const node of rec.addedNodes) {
          if (node.tagName !== 'IFRAME') continue;
          node.addEventListener('load', () => {
            const w = node.contentWindow;
            w.print = () => {
              window.__printed = { sheets: w.document.querySelectorAll('.epdf-print-sheet img').length, title: w.document.title };
              w.dispatchEvent(new Event('afterprint'));
            };
          });
        }
    }).observe(document.body, { childList: true });
  });
  await E.menu('Menu', 'Print');
  await wait(600);
  // (Its own Print box, when it shows one: every page, as offered.)
  if (!(await L(() => window.__printed))) await E.click('Print');
  await until(() => L(() => !!window.__printed), 20000);
  const printed = await L(() => window.__printed);
  r.note('Print: every page is made ready as a sheet and handed to the print dialog', printed?.sheets === 12, printed ?? (await E.shown()).slice(-8));

  // ================= changed on disk
  await clearToasts();
  const more = pdf({ pages: Array.from({ length: 5 }, (_, i) => [`New page ${i + 1}`]) });
  fs.writeFileSync(path.join(h.work, 'book.pdf'), more);
  const reread = await until(async () => /of 5/.test(await status()), 12000);
  r.note('a PDF changed on disk by another program is read again', reread >= 0, `${await status()}; ${(await toasts()).join(' | ').slice(0, 90)}`);

  // ================= a hostile PDF
  let s = await openAndSettle('hostile.pdf');
  r.note('hostile.pdf opens', s.settled && !s.problem && /of 3/.test(s.status), s);
  await wait(1200);
  const linkAt = async (k) => {
    const [x0, y0, x1, y1] = linkLine(k);
    const b = await E.onScreen(0, { x: x0, y: 792 - y1, width: x1 - x0, height: y1 - y0 });
    return { x: b.x + 30, y: b.y + b.h / 2 };
  };
  const [uri, launchLink, js, go] = [await linkAt(1), await linkAt(2), await linkAt(3), await linkAt(4)];
  await clearToasts();
  await h.page.mouse.click(uri.x, uri.y);
  await wait(500);
  r.note('a plain click on a link out opens nothing (it says Ctrl+click)', (await opened()).length === 0 && (await toasts()).some((t) => /Ctrl\+click/.test(t)), { opened: await opened(), toasts: await toasts() });
  await ctrlClick(uri);
  await wait(500);
  r.note('…Ctrl+click hands it to the web browser', (await opened()).includes(`${U}/pdf-uri`), await opened());
  const n0 = (await opened()).length;
  await h.page.mouse.click(launchLink.x, launchLink.y);
  await ctrlClick(launchLink);
  await wait(500);
  r.note('a link that launches a program opens nothing, even with Ctrl+click', (await opened()).length === n0, (await opened()).slice(n0));
  await h.page.mouse.click(js.x, js.y);
  await ctrlClick(js);
  await wait(400);
  r.note('a link that is a script opens nothing', (await opened()).length === n0, (await opened()).slice(n0));
  await h.page.mouse.click(go.x, go.y);
  await until(async () => /Page 3 of 3/.test(await status()), 4000);
  r.note('a link inside the PDF goes to its page', /Page 3 of 3/.test(await status()), await status());
  await wait(800);
  r.note("the PDF's opening script never ran (nothing asked for)", !hits.some((u) => /pdf-open-js|pdf-submit|pdf-js-link/.test(u)), hits);
  r.note('nothing reached the network (a listener on this computer counted)', hits.length === 0, hits.slice(0, 20));
  r.note('the PDF did not make the tab "unsaved" by being read', !(await E.dirty()));

  // ================= broken files
  const broken = [
    ['empty.pdf', /is empty/i],
    ['words.pdf', /not a PDF/i],
    ['cut.pdf', null],
    ['noise.pdf', null],
  ];
  for (const [name, says] of broken) {
    s = await openAndSettle(name, 20000);
    const ok = (await alive()) && s.settled;
    const told = s.problem ?? s.status;
    r.note(`${name}: the window keeps answering and the view settles within 20 s`, ok, { ms: s.ms, told: (told ?? '').slice(0, 140) });
    if (says) r.note('…and it says what is wrong, plainly', says.test(told ?? '') && !/Exception|undefined|\[object/.test(told ?? ''), (told ?? '').slice(0, 160));
    else r.note(`info: ${name} → ${(told ?? '').slice(0, 140)}`, null);
    if (!(await alive())) throw new Error(`the window stopped answering on ${name}`);
  }
  s = await openAndSettle('small.pdf');
  r.note('small.pdf (after the broken ones) still opens', /Page 1 of 3/.test(s.status), s);

  // ================= a PDF locked with a password
  if (locked) {
    await h.open('locked.pdf');
    await until(async () => !!(await modal()), 6000);
    let m = await modal();
    r.note('a PDF locked with a password asks for it', !!m && /protected with a password/.test(m.text), m?.text?.slice(0, 120));
    r.note('…in a box that hides what is typed', await L(() => document.querySelector('.overlay .modal input')?.type === 'password'));
    await h.page.keyboard.type('wrong-one');
    await h.page.keyboard.press('Enter');
    await wait(1500);
    m = await modal();
    r.note('a wrong password asks again, and says it was wrong', !!m && /did not open/.test(m.text), m?.text?.slice(0, 120));
    await h.page.keyboard.type(PASS);
    await h.page.keyboard.press('Enter');
    await until(async () => /Page 1 of 3/.test(await status()), 8000);
    s = await viewState();
    r.note('the right password opens it', /Page 1 of 3/.test(s.status) && !(await modal()), s);
    await E.click('Menu');
    r.note('…and its menu now offers "A copy without the password"', (await E.shown()).some((n) => n.startsWith('A copy without the password')));
    await h.page.keyboard.press('Escape');
    await h.run('file.close');
    await wait(800);
    await h.open('locked.pdf');
    await until(async () => !!(await modal()), 6000);
    m = await modal();
    r.note('the password is not remembered: opened again, it asks again', !!m && /protected/.test(m?.text ?? ''));
    await h.page.keyboard.press('Escape');
    await wait(900);
    s = await viewState();
    r.note('"Cancel" leaves a plain sentence, not an error', !!s.problem && /password/i.test(s.problem) && !/Exception|undefined/.test(s.problem), s.problem);
    await wait(1500);
    const kept = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f);
        else {
          let bytes = null;
          try {
            bytes = fs.statSync(f).size < 20e6 ? fs.readFileSync(f) : null;
          } catch {
            continue;
          }
          if (bytes?.includes(PASS)) kept.push(path.relative(h.userData, f));
        }
      }
    };
    walk(h.userData);
    r.note('the password is written nowhere in the app data folder', kept.length === 0, kept);
  } else r.note('info: no Python with pypdf here to lock a PDF; the password checks were skipped', null);

  r.note('nothing reached the network in the whole run', hits.length === 0, hits.slice(0, 20));
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 5));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 400));
} finally {
  await h.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
