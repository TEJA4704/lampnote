// Probe (sweep of 3 Dec 2026, two rare families). Archives made to hurt: a comic whose pages
// unpack to hundreds of megabytes each, names that climb out of the archive, 6,000 pages, pages
// said to be locked, a page that fails its check, names of 3,000 letters and names with marks of
// HTML, an archive inside an archive; a book whose text defines itself a billion times over, a
// book with contents nested 1,500 deep, a book that lists a chapter it does not have; a tar that
// lies about its size. Each must leave the window answering, say what is wrong in plain words
// or show what is good, and write nothing outside. And printing: the sheets are in the PDF's own
// colours whatever colours the pages are read in, turned and odd-sized pages each get a sheet of
// their own shape, a protected PDF prints once opened, printing twice and closing while it
// prints break nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { launch, report, wait } from '../lib/launch.mjs';
import { cbt, epub, pdf, png, prose } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('archives made to hurt, and printing');
const zip = (entries, level = 0) => Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : new Uint8Array(v)])), { level }));
const page = (k) => png(200 + k, 300);

// ---- comics
const bomb = (() => {
  const zeros = new Uint8Array(180 * 1024 * 1024);
  return Buffer.from(zipSync({ 'page-001.png': [new Uint8Array(page(1)), { level: 0 }], 'page-002.png': [zeros, { level: 9 }], 'page-003.png': [zeros, { level: 9 }], 'page-004.png': [new Uint8Array(page(4)), { level: 0 }] }));
})();
const traversal = zip({ '../../evil-one.png': page(1), '..\\..\\evil-two.png': page(2), '/evil-three.png': page(3), 'C:/evil-four.png': page(4), 'fine.png': page(5) });
const many = (() => {
  const dot = new Uint8Array(png(1, 1));
  const e = {};
  for (let i = 0; i < 6000; i++) e[`p${String(i).padStart(5, '0')}.png`] = dot;
  return Buffer.from(zipSync(e, { level: 0 }));
})();
/** The same archive with every entry marked as locked with a password (the flag only). */
function markLocked(buf) {
  const b = Buffer.from(buf);
  for (let i = 0; i + 4 <= b.length; i++) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 3 && b[i + 3] === 4) b[i + 6] |= 1;
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 1 && b[i + 3] === 2) b[i + 8] |= 1;
  }
  return b;
}
const lockedZip = markLocked(zip({ 'page-001.png': page(1), 'page-002.png': page(2) }));
const badCheck = (() => {
  const b = zip({ 'page-001.png': page(1), 'page-002.png': page(2), 'page-003.png': page(3) });
  const at = b.indexOf(Buffer.from('page-002.png')) + 12 + 60; // inside the second page's own bytes
  b[at] ^= 0xff;
  b[at + 1] ^= 0xff;
  return b;
})();
const longNames = zip({ [`${'a very long name '.repeat(180)}.png`]: page(1), 'emoji 📄 and \u202Egnp.exe': 'not a page', 'right\u202Eto left.png': page(2), 'line\nbreak.png': page(3) });
const htmlNames = zip({ '<img src=x onerror="window.__pwned=1">.png': page(1), '"><script>window.__pwned=2</script>.png': page(2), 'plain.png': page(3) });
const nested = zip({ 'inner.cbz': zip({ 'page-001.png': page(1) }), 'readme.txt': 'pages are in the other archive' });

// ---- books
const laughs = (() => {
  let dtd = '<!ENTITY a0 "ha ha ha ha ha ha ha ha ha ha ">';
  for (let i = 1; i <= 9; i++) dtd += `<!ENTITY a${i} "${`&a${i - 1};`.repeat(10)}">`;
  const body = `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html [${dtd}]><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Laughs</title></head><body><p>Before.</p><p>&a9;</p><p>After.</p></body></html>`;
  return epub({ title: 'A billion laughs', chapters: [{ title: 'One', body: '<p>placeholder</p>' }, { title: 'Two', body: prose(2, 6) }], extra: { 'OEBPS/c0.xhtml': body } });
})();
const deepToc = (() => {
  let open = '';
  let close = '';
  for (let i = 0; i < 1500; i++) {
    open += `<li><a href="c0.xhtml">Level ${i}</a><ol>`;
    close = '</ol></li>' + close;
  }
  const nav = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${open}<li><a href="c0.xhtml">Bottom</a></li>${close}</ol></nav></body></html>`;
  return epub({ title: 'Deep contents', chapters: [{ title: 'One', body: prose(1, 8) }], extra: { 'OEBPS/nav.xhtml': nav } });
})();
// The list of chapters names one that is not in the book (its file was left out).
const missing = (() => {
  const z = unzipSync(new Uint8Array(epub({ title: 'A chapter short', chapters: [1, 2, 3].map((i) => ({ title: `Chapter ${i}`, body: prose(i, 8) })) })));
  delete z['OEBPS/c1.xhtml'];
  return Buffer.from(zipSync(z, { level: 0 }));
})();
// A tar whose first page says it is 8 GB long.
const lyingTar = (() => {
  const t = Buffer.from(cbt([page(1), page(2)]));
  t.write('77777777777\0', 124, 'latin1');
  // (its checksum is made right again)
  t.write('        ', 148, 'latin1');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += t[i];
  t.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
  return t;
})();

// ---- PDFs to print
const printPages = Array.from({ length: 4 }, (_, i) => [`Print page ${i + 1}`, 'words to print here']);
const files = {
  'note.md': '# Notes\n',
  'bomb.cbz': bomb,
  'traversal.cbz': traversal,
  'many.cbz': many,
  'locked.cbz': lockedZip,
  'badcheck.cbz': badCheck,
  'longnames.cbz': longNames,
  'htmlnames.cbz': htmlNames,
  'nested.cbz': nested,
  'laughs.epub': laughs,
  'deep.epub': deepToc,
  'short.epub': missing,
  'lying.cbt': lyingTar,
  'fine.cbz': zip({ 'page-001.png': page(1), 'page-002.png': page(2) }),
  'print.pdf': pdf({ pages: printPages }),
  'shapes.pdf': pdf({ pages: printPages.slice(0, 3), sizes: [[612, 792], [792, 612], [300, 900]], rotate: [0, 0, 90] }),
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-hurt-data-'));
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-hurt-top-'));
const work = path.join(top, 'one', 'two');
fs.mkdirSync(work, { recursive: true });
const h = await launch({ files, open: 'note.md', scale: 1.25, userData, work, settings: { autosave: false, sidebar: true, sidebarTab: 'outline' }, keep: true });
const E = epdf(h);
const L = (fn, a) => h.page.evaluate(fn, a);
const F = (name) => path.join(work, name);
const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
const problem = () => L(() => document.querySelector('.editor-host.active .tree-problem:not([hidden])')?.textContent ?? '');
const alive = (ms = 12000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
const mem = () => h.app.evaluate(({ app }) => Math.round(app.getAppMetrics().reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024));
async function until(fn, limit) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return Date.now() - t0;
    if (Date.now() - t0 > limit) return -1;
    await wait(100);
  }
}
/** Open it and wait until it shows something or says something; how long that took. */
async function openIt(name, limit = 25000) {
  const t0 = Date.now();
  L((p) => { void window.__lampnote.openFile(p); }, h.file(name)).catch(() => {});
  await until(async () => (await L((t) => window.__lampnote.active()?.title === t, name).catch(() => false)) && (!!(await problem()) || (!!(await st()) && (await st()) !== 'Opening…')), limit);
  await wait(400);
  return { ms: Date.now() - t0, status: await st(), problem: await problem(), alive: await alive() };
}
const widths = () => L(() => { const v = document.querySelector('.editor-host.active foliate-view'); return (v?.renderer?.getContents?.() ?? []).flatMap(({ doc }) => [...doc.querySelectorAll('img')].map((i) => i.naturalWidth)).filter(Boolean); });
const key = async (k, n = 1, pause = 350) => {
  for (let i = 0; i < n; i++) {
    await h.page.keyboard.press(k);
    await wait(pause);
  }
};
const focusStage = () => L(() => document.querySelector('.editor-host.active .book-stage')?.focus());
const closeTab = async () => {
  await L(() => void window.__lampnote.run('file.close'));
  await wait(300);
};
const pwned = () => L(() => window.__pwned ?? null);

try {
  // ================= comics
  const m0 = await mem();
  let o = await openIt('bomb.cbz');
  await focusStage();
  const first = (await widths())[0];
  await key('ArrowRight', 3, 1500);
  const last = (await widths())[0];
  const m1 = await mem();
  r.note('a comic with two pages that unpack to 180 MB of nothing each: it opens, its good first and last pages are shown, the window keeps answering', o.alive && /of 4/.test(o.status) && first === 201 && last === 204 && (await alive()), `${o.ms} ms, ${o.status} ${o.problem}; pages ${first}, ${last}`);
  r.note('…and the app does not swell with them (under 900 MB more)', m1 - m0 < 900, `${m0} MB → ${m1} MB`);
  await closeTab();
  await wait(1500);

  o = await openIt('traversal.cbz');
  r.note('a comic whose pages are named to climb out of the archive (../.., C:/, /): it is not opened, and the tab says why in plain words', o.alive && /outside the archive/.test(o.problem) && !/Unsafe filename/.test(o.problem), `${o.status} ${o.problem}`);
  const escaped = [];
  for (const dir of [top, path.join(top, 'one'), work, 'C:/', path.parse(work).root]) {
    for (const n of ['evil-one.png', 'evil-two.png', 'evil-three.png', 'evil-four.png']) if (fs.existsSync(path.join(dir, n))) escaped.push(path.join(dir, n));
  }
  r.note('…and nothing was written anywhere (not beside the comic, not above it, not at the top of the disk)', escaped.length === 0, escaped);
  await closeTab();

  o = await openIt('many.cbz', 40000);
  await focusStage();
  const t0 = Date.now();
  await key('End', 1, 200);
  const atEnd = await until(async () => /^Page 6,?000 of 6,?000/.test(await st()), 15000);
  r.note('a comic of 6,000 pages opens in under 20 s and knows them all', o.alive && /of 6,?000/.test(o.status) && o.ms < 20000, `${o.ms} ms, ${o.status} ${o.problem}`);
  r.note('…End goes to the last page in under 8 s', atEnd >= 0 && Date.now() - t0 < 8000, `${Date.now() - t0} ms, ${await st()}`);
  await closeTab();

  o = await openIt('locked.cbz');
  r.note('a comic whose pages are marked as locked with a password: said as that (not as a book with copy protection), the window answers', o.alive && /locked with a password/.test(o.problem) && !/DRM|shop/.test(o.problem), `${o.ms} ms: ${o.problem || o.status}`);
  await closeTab();

  o = await openIt('badcheck.cbz');
  await focusStage();
  const seen = [];
  for (let i = 0; i < 3; i++) {
    seen.push((await widths())[0] ?? 0);
    await key('ArrowRight', 1, 500);
  }
  r.note('a comic with one page that fails its check: the pages before and after it are shown', o.alive && seen[0] === 201 && seen[2] === 203 && (await alive()), `${o.status} ${o.problem}; ${seen}`);
  await closeTab();

  o = await openIt('longnames.cbz');
  const lay = await L(() => ({ wide: document.documentElement.scrollWidth > innerWidth + 4, side: document.querySelector('.side, .sidebar')?.scrollWidth ?? 0, sideW: document.querySelector('.side, .sidebar')?.clientWidth ?? 0 }));
  r.note('a comic with a page name of 3,000 letters, names that turn the writing round, and a line break in a name: it opens and the window is not pushed wide', o.alive && /of 3/.test(o.status) && !lay.wide, `${o.status} ${o.problem}; ${JSON.stringify(lay)}`);
  await closeTab();

  o = await openIt('htmlnames.cbz');
  await focusStage();
  await key('ArrowRight', 2);
  r.note('a comic with page names written as HTML that would run something: they are only names, nothing ran', o.alive && /of 3/.test(await st()) && (await pwned()) === null && !(await L(() => !!document.querySelector('img[src="x"]'))), `${await st()}; ran: ${await pwned()}`);
  await closeTab();

  o = await openIt('nested.cbz');
  r.note('an archive that only holds another archive: said plainly that it has no pictures to show', o.alive && /no pictures/i.test(o.problem), o.problem || o.status);
  await closeTab();

  o = await openIt('lying.cbt');
  r.note('a tar whose first page says it is 8 GB long: the window answers at once, and it says what it can', o.alive && o.ms < 8000 && (!!o.problem || /^Page/.test(o.status)), `${o.ms} ms: ${o.problem || o.status}`);
  await closeTab();

  // ================= books
  const mb = await mem();
  o = await openIt('laughs.epub', 30000);
  await focusStage();
  await key('PageDown', 2);
  const ma = await mem();
  r.note('a book whose first chapter defines its text a billion times over: the window keeps answering (under 15 s)', o.alive && o.ms < 15000 && (await alive()), `${o.ms} ms: ${o.status} ${o.problem}`);
  r.note('…and the app does not swell (under 700 MB more)', ma - mb < 700, `${mb} MB → ${ma} MB`);
  await closeTab();

  o = await openIt('deep.epub', 30000);
  const entries = await L(() => document.querySelectorAll('.outline-row').length);
  r.note('a book with contents nested 1,500 deep: it opens, the window answers, the Outline panel does not break', o.alive && /^\d+%/.test(o.status) && (await alive()), `${o.ms} ms: ${o.status} ${o.problem}; ${entries} entries listed`);
  await closeTab();

  o = await openIt('short.epub', 30000);
  await focusStage();
  const chapters = new Set();
  for (let i = 0; i < 12; i++) {
    for (const t of await L(() => { const v = document.querySelector('.editor-host.active foliate-view'); return (v?.renderer?.getContents?.() ?? []).map(({ doc }) => doc.body?.textContent ?? ''); })) for (const m of t.matchAll(/Chapter (\d+), paragraph/g)) chapters.add(m[1]);
    await key('PageDown', 1, 300);
  }
  r.note('a book that lists a chapter it does not have: the chapters it has (1 and 3) are read, the window answers', o.alive && chapters.has('1') && chapters.has('3') && (await alive()), `${o.status} ${o.problem}; chapters seen ${[...chapters]}`);
  await closeTab();

  o = await openIt('fine.cbz');
  r.note('after all of them a good comic opens as it should', /^Page 1 of 2/.test(o.status), o.status);
  await closeTab();
  r.note('nothing in any of them ran', (await pwned()) === null);
  r.note('no errors in the window from the archives', h.errors.length === 0, h.errors.slice(0, 4));
  h.errors.length = 0;

  // ================= printing
  // Windows' print dialog cannot be answered from here: the frame the viewer prints from is
  // watched, and its "print" is noted (with what its sheets look like) instead of the dialog.
  await L(() => {
    window.__prints = [];
    new MutationObserver((records) => {
      for (const rec of records)
        for (const node of rec.addedNodes) {
          if (node.tagName !== 'IFRAME') continue;
          node.addEventListener('load', () => {
            const w = node.contentWindow;
            w.print = () => {
              const imgs = [...w.document.querySelectorAll('.epdf-print-sheet img')];
              const sheets = imgs.map((img) => {
                const c = document.createElement('canvas');
                c.width = 40;
                c.height = 40;
                const g = c.getContext('2d');
                let corner = null;
                try {
                  g.drawImage(img, 0, 0, Math.min(40, img.naturalWidth), Math.min(40, img.naturalHeight), 0, 0, 40, 40);
                  corner = [...g.getImageData(4, 4, 1, 1).data].slice(0, 3).join(',');
                } catch (err) {
                  corner = 'unreadable: ' + err;
                }
                return { w: img.naturalWidth, h: img.naturalHeight, corner };
              });
              window.__prints.push({ sheets, title: w.document.title });
              w.dispatchEvent(new Event('afterprint'));
            };
          });
        }
    }).observe(document.body, { childList: true });
  });
  const print = async (limit = 30000) => {
    const n = await L(() => window.__prints.length);
    await E.menu('Menu', 'Print');
    await wait(600);
    if ((await L(() => window.__prints.length)) === n && (await E.control('Print'))) await E.click('Print');
    await until(() => L((n) => window.__prints.length > n, n), limit);
    return L(() => window.__prints[window.__prints.length - 1] ?? null);
  };
  await h.open('print.pdf');
  await E.ready();
  await wait(800);
  await L(() => { window.__lampnote.setSetting('appearance', 'dark'); window.__lampnote.setSetting('darkTheme', 'ink'); });
  await wait(2500);
  const o2 = await E.origin();
  const onScreen = await E.pixel(o2.x + o2.w / 2 - 100, o2.y + 40);
  const dark = await print();
  r.note('with the pages read in dark colours, the paper on screen is dark', onScreen.split(',').every((v) => Number(v) < 90), onScreen);
  r.note('…and the sheets handed to the printer are in the PDF\'s own colours (white paper), one for each page', dark?.sheets.length === 4 && dark.sheets.every((s) => s.corner === '255,255,255'), dark?.sheets.map((s) => s.corner));
  const again = await print();
  r.note('Print a second time: the same sheets again', again?.sheets.length === 4 && (await L(() => window.__prints.length)) === 2, again?.sheets.length);
  await L(() => window.__lampnote.setSetting('appearance', 'light'));
  await wait(2500);

  await h.open('shapes.pdf');
  await E.ready();
  await wait(800);
  const shaped = await print();
  const ratio = (s) => (s.w / s.h).toFixed(2);
  r.note('pages of different shapes (upright, on its side, a tall strip turned a quarter): a sheet for each, each in the shape of its page as it is seen', shaped?.sheets.length === 3 && shaped.sheets[0].w < shaped.sheets[0].h && shaped.sheets[1].w > shaped.sheets[1].h && shaped.sheets[2].w > shaped.sheets[2].h * 2, shaped?.sheets.map(ratio));

  // Print, and the tab closed in the same moment.
  const e0 = h.errors.length;
  await h.open('print.pdf');
  await E.ready();
  await wait(500);
  await E.menu('Menu', 'Print');
  await L(() => void window.__lampnote.run('file.close'));
  await wait(2500);
  r.note('Print, and the tab closed in the same moment: nothing breaks, and the window answers', (await alive()) && h.errors.length === e0, h.errors.slice(e0, e0 + 2));
  r.note('no errors in the window from printing', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(500);
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
process.exit(r.done() ? 1 : 0);
