// Probe: books, PDFs, comics and pictures that are hostile, broken or locked. A book that
// carries scripts, remote pictures, styles and links out; a PDF with a script that runs on
// opening, a "launch" action and links; files that are empty, cut short or not what their name
// says; a book locked against copying; a PDF locked with a password. Nothing may run, nothing may
// reach the network, nothing may leave the app without a click, the window must keep answering,
// and each failure must be said in plain words. The files are never changed.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { launch, report, wait } from '../lib/launch.mjs';
import { cb7, cbz, cbt, epub, lockedPdf, pdf, png, prose } from '../lib/readerFixtures.mjs';

const r = report('hostile, broken and locked readers');

// A listener on this computer that counts every request: nothing may ever arrive.
const hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.url);
  res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
  res.end('x');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const U = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- the files
const HOSTILE = `
<p><a id="out" href="https://example.com/from-a-book">a link out</a> · <a id="jslink" href="javascript:parent.__pwned=3">a script link</a> · <a id="filelink" href="file:///C:/Windows/System32/calc.exe">a program</a></p>
<p id="words">Some harmless words in a hostile book.</p>
<script>parent.__pwned = 1; window.__pwned = 1; fetch("${U}/epub-fetch");</script>
<script src="${U}/epub-script.js"></script>
<img src="${U}/epub-img.png" alt="remote"/>
<img src="missing.png" alt="missing" onerror="parent.__pwned = 2"/>
<link rel="stylesheet" href="${U}/epub-body.css"/>
<style>@import url("${U}/epub-import.css"); body { background-image: url("${U}/epub-bg.png"); } @font-face { font-family: Hostile; src: url("${U}/epub-font.woff"); } p { font-family: Hostile, serif; } .app, .titlebar, body { outline: 3px solid red; }</style>
<iframe src="${U}/epub-frame"></iframe>
<object data="${U}/epub-object"></object>
<embed src="${U}/epub-embed"/>
<video src="${U}/epub-video.mp4" autoplay="autoplay" poster="${U}/epub-poster.png"></video>
<audio src="${U}/epub-audio.mp3" autoplay="autoplay"></audio>
<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><image href="${U}/epub-svg.png" width="20" height="20"/></svg>
<form action="${U}/epub-form"><button id="send" type="submit">send</button></form>
<div id="clicky" onclick="parent.__pwned = 4">click me</div>
${prose(1, 6)}`;
const hostileBook = epub({
  title: 'A Hostile Book',
  chapters: [
    { title: 'Traps', body: HOSTILE },
    { title: 'Quiet', body: prose(2, 20) },
  ],
  headExtra: `<link rel="stylesheet" href="${U}/epub-head.css"/><script src="${U}/epub-head.js"></script><meta http-equiv="refresh" content="0;url=${U}/epub-refresh"/>`,
  manifestExtra: `<item id="remote" href="${U}/epub-remote.css" media-type="text/css"/>`,
});
// A book whose chapters are locked with Adobe's key (the bytes are only noise here).
const lockedBook = (() => {
  const plain = epub({ title: 'A Locked Book', chapters: [{ title: 'One', body: prose(1, 5) }] });
  // Rebuild it with an encryption.xml naming its chapter, and the chapter as noise.
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'META-INF/encryption.xml': strToU8('<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/c0.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>'),
    'META-INF/rights.xml': strToU8('<?xml version="1.0"?><adept:rights xmlns:adept="http://ns.adobe.com/adept"/>'),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">locked</dc:identifier><dc:title>A Locked Book</dc:title><dc:language>en</dc:language></metadata><manifest><item id="c0" href="c0.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c0"/></spine></package>`),
    'OEBPS/c0.xhtml': new Uint8Array(Array.from({ length: 4000 }, (_, i) => (i * 7919) % 256)),
  };
  void plain;
  return Buffer.from(zipSync(files));
})();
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
const picture = png(300, 200);
const comicPages = [png(200, 300, [200, 80, 80], 1), png(200, 300, [80, 200, 80], 2)];
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-readers-made-'));
const madeCb7 = cb7(comicPages, temp);
const locked = lockedPdf(smallPdf, 'Lamp-Test-Pass-42', temp);

const files = {
  'note.md': '# Notes\n',
  'hostile.epub': hostileBook,
  'hostile.pdf': hostilePdf,
  'locked-drm.epub': lockedBook,
  // broken
  'empty.pdf': Buffer.alloc(0),
  'words.pdf': 'These are only words, not a PDF.\n',
  'cut.pdf': hostilePdf.subarray(0, Math.floor(hostilePdf.length / 2)),
  'noise.pdf': Buffer.concat([Buffer.from('%PDF-1.7\n'), noise(20000)]),
  'empty.epub': Buffer.alloc(0),
  'words.epub': 'Not a book at all.\n',
  'cut.epub': hostileBook.subarray(0, Math.floor(hostileBook.length / 2)),
  'empty.fb2': Buffer.alloc(0),
  'broken.fb2': '<?xml version="1.0"?><FictionBook><body><section><p>unclosed',
  'noise.mobi': noise(5000),
  'no-pictures.cbz': Buffer.from(zipSync({ 'readme.txt': strToU8('no pictures here') })),
  'noise.cbz': noise(3000),
  'noise.cbt': noise(3000),
  'empty.cbt': Buffer.alloc(0),
  'noise.cb7': Buffer.concat([Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]), noise(3000)]),
  'empty.cb7': Buffer.alloc(0),
  'noise.png': noise(4000),
  'empty.jpg': Buffer.alloc(0),
  'cut.png': picture.subarray(0, 60),
  // fine, for comparison
  'fine.cbz': cbz(comicPages),
  'fine.cbt': cbt(comicPages),
  ...(madeCb7 ? { 'fine.cb7': madeCb7 } : {}),
  ...(locked ? { 'locked.pdf': locked } : {}),
};
const h = await launch({ files, open: 'note.md', scale: 1.25, settings: { autosave: false, pdfEngine: 'pdfjs' } });
const L = (fn, a) => h.page.evaluate(fn, a);
const alive = async (ms = 15000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
await h.app.evaluate(({ shell }) => {
  globalThis.__opened = [];
  shell.openExternal = async (u) => { globalThis.__opened.push(u); };
  shell.openPath = async (u) => { globalThis.__opened.push('path:' + u); return ''; };
});
const opened = () => h.app.evaluate(() => globalThis.__opened.slice());
const viewState = () =>
  L(() => {
    const d = window.__lampnote.active();
    const v = window.__lampnote.places.richViewOf(d);
    const host = document.querySelector('.editor-host.active');
    return {
      kind: d?.kind.id,
      status: v?.status?.() ?? '',
      problem: host?.querySelector('.tree-problem:not([hidden])')?.textContent ?? null,
      info: host?.querySelector('.pic-view .tv-status')?.textContent ?? null,
      dirty: !!d?.dirty,
    };
  });
/** Open a file and wait until its view has either opened or said what is wrong. */
async function openAndSettle(name, limit = 15000) {
  const t0 = Date.now();
  const done = await Promise.race([h.open(name).then(() => true), wait(limit).then(() => false)]);
  for (;;) {
    const s = await Promise.race([viewState(), wait(5000).then(() => null)]);
    const settled = s && (s.problem || (s.status && s.status !== 'Opening…') || (s.info && s.info !== 'Reading…'));
    if (settled || Date.now() - t0 > limit) return { ...(s ?? {}), done, ms: Date.now() - t0, settled: !!settled };
    await wait(150);
  }
}
const chromeSeen = () =>
  L(() => {
    const bar = document.querySelector('.titlebar, .menubar, header');
    const b = bar?.getBoundingClientRect();
    return { bar: !!b && b.width > 100, app: getComputedStyle(document.querySelector('.app')).display, outline: getComputedStyle(document.querySelector('.app')).outlineStyle, href: location.href };
  });
const bookFrames = () =>
  L(() => {
    const v = document.querySelector('.editor-host.active foliate-view');
    return (v?.renderer?.getContents?.() ?? []).map(({ doc }) => ({ sandbox: doc.defaultView.frameElement?.getAttribute('sandbox'), pwned: doc.defaultView.__pwned ?? null, words: !!doc.getElementById('words') }));
  });
/** Where an element inside the book's page frame is on the screen. */
const inBook = (id) =>
  L((id) => {
    const v = document.querySelector('.editor-host.active foliate-view');
    for (const { doc } of v?.renderer?.getContents?.() ?? []) {
      const a = doc.getElementById(id);
      if (!a) continue;
      const f = doc.defaultView.frameElement.getBoundingClientRect();
      const b = a.getBoundingClientRect();
      const stage = document.querySelector('.editor-host.active .book-stage').getBoundingClientRect();
      const x = f.left + b.left + Math.min(b.width / 2, 20);
      const y = f.top + b.top + b.height / 2;
      return { x, y, visible: x > stage.left && x < stage.right && y > stage.top && y < stage.bottom };
    }
    return null;
  }, id);
// The mouse of the test driver has no modifier keys of its own: Ctrl is held on the keyboard.
const ctrlClick = async (p) => {
  await h.page.keyboard.down('Control');
  await h.page.mouse.click(p.x, p.y);
  await h.page.keyboard.up('Control');
};
const modal = () => L(() => { const m = document.querySelector('.overlay .modal'); return m ? { title: m.getAttribute('aria-label'), text: m.textContent } : null; });
const clickModalButton = async (label) => {
  const p = await L((label) => { const b = [...document.querySelectorAll('.overlay .modal button')].find((x) => x.textContent.trim() === label); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; }, label);
  if (p) await h.page.mouse.click(p.x, p.y);
  await wait(300);
  return !!p;
};

const before = Object.fromEntries(Object.keys(files).map((n) => [n, fs.readFileSync(path.join(h.work, n))]));
try {
  const baseline = await chromeSeen();

  // ---------------- a hostile book
  let s = await openAndSettle('hostile.epub');
  r.note('hostile.epub opens', s.settled && !s.problem && s.kind === 'book', s);
  await wait(1500);
  const fr = await bookFrames();
  r.note('its pages are drawn in frames that may not run anything (sandbox without scripts)', fr.length > 0 && fr.every((f) => f.sandbox === 'allow-same-origin'), fr);
  r.note('nothing in the book ran, in its page or in the app', fr.every((f) => f.pwned === null) && (await L(() => window.__pwned ?? null)) === null);
  const c = await chromeSeen();
  r.note("the book's styles do not reach the app around it", c.bar && c.app === baseline.app && c.outline === baseline.outline, c);
  // The link out: asked first, opened only on yes, in the web browser.
  let p = await inBook('out');
  if (p?.visible) {
    await h.page.mouse.click(p.x, p.y);
    await wait(600);
    let m = await modal();
    r.note('a link out of the book asks first, and names where it goes', !!m && /example\.com\/from-a-book/.test(m.text), m);
    await h.page.keyboard.press('Escape');
    await wait(400);
    r.note('…and "no" opens nothing', (await opened()).length === 0, await opened());
    await h.page.mouse.click(p.x, p.y);
    await wait(600);
    m = await modal();
    await clickModalButton('Open');
    r.note('…and "Open" hands it to the web browser', (await opened()).includes('https://example.com/from-a-book'), await opened());
  } else r.note('the link out can be seen on the first page', false, p);
  for (const id of ['jslink', 'filelink', 'clicky', 'send']) {
    p = await inBook(id);
    if (!p?.visible) continue;
    await h.page.mouse.click(p.x, p.y);
    await wait(400);
    if (await modal()) await h.page.keyboard.press('Escape');
    await wait(200);
  }
  const went = (await opened()).filter((u) => u !== 'https://example.com/from-a-book');
  r.note('a script link, a link to a program, a click handler and a form open nothing', went.length === 0, went);
  r.note('…and nothing in the book ran', (await bookFrames()).every((f) => f.pwned === null) && (await L(() => window.__pwned ?? null)) === null);
  r.note('…and the window still shows Lampnote', (await alive()) && (await L(() => location.href)) === baseline.href);
  // Turn to the second chapter and back: each page frame is sealed the same way.
  await L(() => document.querySelector('.editor-host.active .book-stage')?.focus());
  for (let i = 0; i < 4; i++) await h.page.keyboard.press('ArrowRight'), await wait(250);
  await wait(800);
  r.note('turning pages keeps every frame sealed', (await bookFrames()).every((f) => f.sandbox === 'allow-same-origin' && f.pwned === null));

  // ---------------- a hostile PDF
  s = await openAndSettle('hostile.pdf');
  r.note('hostile.pdf opens', s.settled && !s.problem && /of 3/.test(s.status), s);
  await wait(1500);
  const links = await L(() =>
    [...document.querySelectorAll('.editor-host.active .page[data-page-number="1"] .annotationLayer section')]
      .map((sec) => { const b = sec.getBoundingClientRect(); const a = sec.querySelector('a'); return { y: b.top + b.height / 2, x: b.left + 30, href: a?.getAttribute('href') ?? null }; })
      .sort((a, b) => a.y - b.y),
  );
  r.note('info: its links as drawn', null, links.map((l) => l.href));
  r.note('its four links are drawn over the page', links.length === 4, links.length);
  if (links.length === 4) {
    const [uri, launchLink, js, go] = links;
    await h.page.mouse.click(uri.x, uri.y);
    await wait(500);
    r.note('a plain click on a link out opens nothing (it says Ctrl+click)', (await opened()).length === 1 && (await L(() => [...document.querySelectorAll('.toast')].some((t) => /Ctrl\+click/.test(t.textContent)))));
    await ctrlClick(uri);
    await wait(500);
    r.note('…Ctrl+click hands it to the web browser', (await opened()).includes(`${U}/pdf-uri`), await opened());
    const n0 = (await opened()).length;
    await h.page.mouse.click(launchLink.x, launchLink.y);
    await ctrlClick(launchLink);
    await wait(500);
    r.note('a link that launches a program opens nothing, even with Ctrl+click', (await opened()).length === n0, (await opened()).slice(n0));
    await h.page.mouse.click(js.x, js.y);
    await wait(400);
    r.note('a link that is a script opens nothing on a plain click', (await opened()).length === n0, (await opened()).slice(n0));
    await h.page.mouse.click(go.x, go.y);
    await wait(900);
    r.note('a link inside the PDF goes to its page', /Page 3 of 3/.test((await viewState()).status), (await viewState()).status);
  }
  await wait(800);
  r.note("the PDF's opening script never ran (nothing asked for)", !hits.some((u) => /pdf-open-js|pdf-submit/.test(u)), hits);
  const outline = await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.outline?.().map((o) => o.label));
  r.note('its contents are read (One, Two, Three)', JSON.stringify(outline) === '["One","Two","Three"]', outline);

  // ---------------- nothing reached the network
  await wait(1500);
  r.note('nothing in the book or the PDF reached the network (a listener on this computer counted)', hits.length === 0, hits.slice(0, 20));

  // ---------------- a book locked against copying
  s = await openAndSettle('locked-drm.epub');
  r.note('a book locked against copying says so, in plain words', !!s.problem && /protected against copying/i.test(s.problem), s);

  // ---------------- broken files
  const broken = [
    ['empty.pdf', /is empty/i],
    ['words.pdf', /not a PDF/i],
    ['cut.pdf', null],
    ['noise.pdf', null],
    ['empty.epub', /is empty/i],
    ['words.epub', /not a book/i],
    ['cut.epub', /damaged or cut short/i],
    ['empty.fb2', /is empty/i],
    ['broken.fb2', null],
    ['noise.mobi', /not a book|could not/i],
    ['no-pictures.cbz', /no pictures|not a book|could not/i],
    ['noise.cbz', /not a comic|damaged|pictures/i],
    ['noise.cbt', /pictures|could not/i],
    ['empty.cbt', /is empty/i],
    ['noise.cb7', /damaged or cut short/i],
    ['empty.cb7', /is empty/i],
    ['noise.png', /cannot be drawn|could not/i],
    ['empty.jpg', /is empty/i],
    // A picture cut short is drawn as far as it goes, as a web browser does.
    ['cut.png', null],
  ];
  for (const [name, says] of broken) {
    s = await openAndSettle(name, 20000);
    const ok = (await alive()) && s.settled;
    const told = s.problem ?? s.info ?? s.status;
    r.note(`${name}: the window keeps answering and the view settles within 20 s`, ok, { ms: s.ms, told: (told ?? '').slice(0, 120) });
    if (says) r.note(`…and it says what is wrong, plainly`, says.test(told ?? ''), (told ?? '').slice(0, 160));
    else r.note(`info: ${name} → ${(told ?? '').slice(0, 120)}`, null);
    if (!(await alive())) throw new Error(`the window stopped answering on ${name}`);
  }
  for (const name of ['fine.cbz', 'fine.cbt', ...(madeCb7 ? ['fine.cb7'] : [])]) {
    s = await openAndSettle(name);
    r.note(`${name} (after the broken ones) still opens: "Page 1 of 2"`, /Page 1 of 2/.test(s.status), s);
  }
  if (!madeCb7) r.note('info: no 7-Zip here to make a .cb7 (electron-winstaller is not installed)', null);

  // ---------------- a PDF locked with a password
  if (locked) {
    await h.open('locked.pdf');
    await wait(1200);
    let m = await modal();
    r.note('a PDF locked with a password asks for it', !!m && /protected with a password/.test(m.text), m?.text?.slice(0, 120));
    r.note('…in a box that hides what is typed', await L(() => document.querySelector('.overlay .modal input')?.type === 'password'));
    await h.page.keyboard.type('wrong-one');
    await h.page.keyboard.press('Enter');
    await wait(1200);
    m = await modal();
    r.note('a wrong password asks again, and says it was wrong', !!m && /did not open/.test(m.text), m?.text?.slice(0, 120));
    await h.page.keyboard.type('Lamp-Test-Pass-42');
    await h.page.keyboard.press('Enter');
    await wait(1800);
    s = await viewState();
    r.note('the right password opens it', /Page 1 of 3/.test(s.status) && !(await modal()), s);
    await h.run('file.close');
    await wait(800);
    await h.open('locked.pdf');
    await wait(1200);
    m = await modal();
    r.note('the password is not remembered: opened again, it asks again', !!m && /protected/.test(m?.text ?? ''));
    await h.page.keyboard.press('Escape');
    await wait(900);
    s = await viewState();
    r.note('"Cancel" leaves a plain sentence, not an error', !!s.problem && /password/i.test(s.problem) && !/Exception|undefined/.test(s.problem), s.problem);
    await wait(1500); // anything the app keeps is written by now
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
            continue; // held open by the app (a lock file)
          }
          if (bytes?.includes('Lamp-Test-Pass-42')) kept.push(path.relative(h.userData, f));
        }
      }
    };
    walk(h.userData);
    r.note('the password is written nowhere in the app data folder', kept.length === 0, kept);
  } else r.note('info: no Python with pypdf here to lock a PDF; the password checks were skipped', null);

  // ---------------- the files themselves
  const changed = Object.keys(files).filter((n) => Buffer.compare(before[n], fs.readFileSync(path.join(h.work, n))) !== 0);
  r.note('no file was changed by being opened', changed.length === 0, changed);
  r.note('no reading tab is ever marked as changed', !(await L(() => window.__lampnote.docs.some((d) => d.kind.reader && d.dirty))));
  r.note('nothing reached the network at all', hits.length === 0, hits.slice(0, 20));
  // The sandbox and the content security policy report what they stopped: the guards at work, not faults.
  // (ERR_BLOCKED_BY_CLIENT: the main process cut a request from a book's page frame.)
  const guard = /Content Security Policy|frame is sandboxed|Refused to (execute|load|connect|apply|frame|navigate)|ERR_BLOCKED_BY_CLIENT/;
  const errs = h.errors.filter((e) => !guard.test(e));
  r.note('no errors in the page', errs.length === 0, errs.slice(0, 5));
  r.note(`info: the sandbox and the browser's own guard stopped ${h.errors.length - errs.length} thing(s)`, null, [...new Set(h.errors.filter((e) => guard.test(e)).map((e) => e.replace(/blob:\S+/g, 'blob:…').slice(0, 90)))].slice(0, 6));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  const kill = setTimeout(() => process.exit(r.done() ? 1 : 0), 15000);
  await h.close();
  clearTimeout(kill);
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
