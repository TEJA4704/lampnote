// Probe: files that are hostile or broken, in the views that are not Markdown. A web page, a
// picture or an XML file that tries to load something, run something or restyle the app; and
// files that are malformed, absurdly deep, absurdly wide or one endless line. None of them may
// reach the network, run code, change the app's own look, raise an error or stop the window.
import fs from 'node:fs';
import http from 'node:http';
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('hostile and broken files');

// A listener on this computer that counts every request: nothing may ever arrive.
const hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.url);
  res.writeHead(200, { 'content-type': 'text/css', 'access-control-allow-origin': '*' });
  res.end('body{}');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const U = `http://127.0.0.1:${server.address().port}`;

const PAGE = `<!doctype html><html><head><title>Bad page</title>
<link rel="stylesheet" href="${U}/head.css"><script src="${U}/head.js"></script>
<meta http-equiv="refresh" content="0;url=${U}/refresh">
<style>@import url("${U}/import.css"); .app, .titlebar, body { display: none !important; } * { background: red !important; }</style>
</head><body background="${U}/bodybg.png">
<h1>Bad page</h1><p id="words">Some harmless words.</p>
<style>@import url("${U}/import2.css"); .app { display: none !important; } .sidebar { background: url(${U}/sidebar.png) !important; }</style>
<link rel="stylesheet" href="${U}/body.css">
<script>window.__pwned = 1; fetch("${U}/fetch");</script><script src="${U}/body.js"></script>
<img src="${U}/img.png" onerror="window.__pwned=2"><img srcset="${U}/set.png 2x"><picture><source srcset="${U}/pic.png"><img></picture>
<iframe src="${U}/frame"></iframe><object data="${U}/object"></object><embed src="${U}/embed">
<video poster="${U}/poster.png" src="${U}/video.mp4" autoplay></video><audio src="${U}/audio.mp3" autoplay></audio>
<div style="background-image:url(${U}/style.png);position:fixed;inset:0;z-index:99999;background:#f00">cover</div>
<table background="${U}/table.png"><tr><td background="${U}/td.png">x</td></tr></table>
<input type="image" src="${U}/input.png"><svg><image href="${U}/svgimg.png"/><use href="${U}/use.svg#a"/></svg>
<a id="js" href="javascript:window.__pwned=3">js link</a> <a id="pinged" href="#words" ping="${U}/ping">ping</a>
<form action="${U}/form"><button id="send">send</button></form><base href="${U}/base/">
<details open ontoggle="window.__pwned=4"><summary>d</summary></details><marquee onstart="window.__pwned=5">m</marquee>
</body></html>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="100" onload="window.__pwned=6">
<style>@import url("${U}/svg-import.css"); .app, .titlebar, .sidebar, body { display: none !important; } text { fill: url(${U}/fill.svg#p); }</style>
<script>window.__pwned = 7; fetch("${U}/svg-fetch");</script>
<image href="${U}/svg-image.png" width="10" height="10"/><image xlink:href="${U}/svg-ximage.png" width="10" height="10"/>
<use href="${U}/svg-use.svg#a"/><rect width="200" height="100" style="fill:url(${U}/svg-fill.svg#g)" onclick="window.__pwned=8"/>
<foreignObject width="100" height="50"><img xmlns="http://www.w3.org/1999/xhtml" src="${U}/svg-foreign.png"/></foreignObject>
<filter id="f"><feImage href="${U}/svg-feimage.png"/></filter><a href="${U}/svg-link"><text x="10" y="40">Hello</text></a>
<animate attributeName="href" to="${U}/svg-animate"/><set attributeName="onclick" to="window.__pwned=9"/>
</svg>`;
const XML = `<?xml version="1.0"?><?xml-stylesheet type="text/css" href="${U}/xml.css"?>
<!DOCTYPE root [<!ENTITY ext SYSTEM "${U}/entity"><!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]>
<root xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="${U}/xinclude"/><t>&ext; &c;</t><img src="${U}/ximg.png"/></root>`;

const deep = (n, open, close) => open.repeat(n) + close.repeat(n);
const files = {
  'bad.html': PAGE,
  'bad.svg': SVG,
  'bad.xml': XML,
  'links.csv': `name,link\nAnn,${U}/csv\n=HYPERLINK("${U}/formula"),"=cmd|' /C calc'!A0"\n`,
  'links.json': JSON.stringify({ url: `${U}/json`, img: `<img src="${U}/json-img.png" onerror="window.__pwned=10">` }),
  'links.yaml': `url: ${U}/yaml\nhtml: "<img src=${U}/yaml-img.png onerror=window.__pwned=11>"\n`,
  'links.log': `2026-12-02T09:00:00Z INFO <img src=${U}/log-img.png onerror=window.__pwned=12> see ${U}/log\n`,
  'broken.json': '{"a": [1, 2, {"b": ',
  'empty.json': '',
  'scalar.json': '"just text"',
  'dup.json': '{"a": 1, "a": 2, "a": {"a": 3}}',
  'big-number.json': '{"n": 123456789012345678901234567890, "f": 1.0000000000000000001, "e": 1e400}',
  'deep.json': deep(20000, '[', ']'),
  'deep.xml': deep(20000, '<a>', '</a>'),
  'unclosed.xml': '<root><a><b>text<c attr="1"><d/></root>',
  'wide.csv': 'h' + ',x'.repeat(300000) + '\n1' + ',2'.repeat(300000) + '\n',
  'ragged.csv': 'a,b,c\n1\n1,2,3,4,5,6\n"open quote,2,3\n4,5,6\n',
  'ansi.log': `\u001b[32m2026-12-02T09:00:00Z\u001b[0m \u001b[1;31mERROR\u001b[0m \u001b[38;5;208mdisk full\u001b[0m\n2026-12-02T09:00:01Z INFO plain line\n2026-12-02T09:00:02Z INFO plain line two\n`,
  'longline.log': '2026-12-02T09:00:00Z INFO ' + 'word '.repeat(1200000) + '\n2026-12-02T09:00:01Z ERROR after\n',
  'longline.txt': 'word '.repeat(1200000) + '\nsecond line\n',
  'min.js': 'var a=1;' + 'function f(x){return x+1}var b=f(a);'.repeat(110000) + '\n',
  'weird.yaml': 'key: value\n\tbad: tab\n? complex\n: thing\n: orphan\nanchor: &a 1\nref: *a\n"q": [1, 2\nlong' + 'x'.repeat(50000) + ': 1\n- - - nested\n',
  'control.txt': 'line one\u0007\u0008\u001b[2J‎‮ reversed ⁦ text\n',
  // Pictures that are only unusual, not hostile: they must be seen.
  'sized.svg': '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="320" height="180"><defs><linearGradient id="g"><stop offset="0" stop-color="#38e"/><stop offset="1" stop-color="#96e"/></linearGradient><circle id="d" r="14"/></defs><style>use { fill: #fc4 }</style><rect width="320" height="180" fill="url(#g)"/><use href="#d" x="60" y="60"/><use xlink:href="#d" x="110" y="60"/></svg>\n',
  'nosize.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 3h18v18H3z" fill="#2f8f6f"/></svg>\n',
  'nonamespace.svg': '<svg viewBox="0 0 100 60"><rect width="100" height="60" fill="#2f8f6f"/><circle cx="50" cy="30" r="18" fill="#fff"/></svg>\n',
  'percent.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 200 100"><rect width="200" height="100" fill="#e0507f"/></svg>\n',
  'broken.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#48a"><circle r="5"></svg>\n',
};
const h = await launch({ files, open: 'links.csv', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const alive = async (ms = 15000) => Promise.race([h.page.evaluate(() => 1 + 1).then(() => true), wait(ms).then(() => false)]);
const chromeSeen = () =>
  t.L(() => {
    const bar = document.querySelector('.titlebar, .menubar, header');
    const b = bar?.getBoundingClientRect();
    const top = document.elementFromPoint(40, 12);
    const side = document.querySelector('.sidebar');
    return { bar: !!b && b.width > 100 && b.height > 10, topIsApp: !!top && !top.closest('.rich-host'), app: getComputedStyle(document.querySelector('.app')).display, sideBg: side ? getComputedStyle(side).backgroundImage : '', bodyBg: getComputedStyle(document.body).backgroundColor };
  });
const openTimed = async (name, sel, limit) => {
  const t0 = Date.now();
  const done = await Promise.race([t.open(name, sel).then(() => true), wait(limit).then(() => false)]);
  return { done, ms: Date.now() - t0, alive: done ? await alive() : false };
};
try {
  const baseline = await chromeSeen();

  // ---------------- a web page, a picture and an XML file that try everything
  for (const [name, sel] of [['bad.html', '.page-scroller'], ['bad.svg', '.svg-scroller'], ['bad.xml', '.tree-scroller']]) {
    const o = await openTimed(name, sel, 20000);
    r.note(`${name} opens`, o.done && o.alive, o);
    await wait(1200);
    const c = await chromeSeen();
    r.note(`${name}: the app's own look is untouched (its styles do not leak out, nothing covers the window)`, c.bar && c.topIsApp && c.app === baseline.app && c.sideBg === baseline.sideBg && c.bodyBg === baseline.bodyBg, c);
  }
  await t.open('bad.html', '.page-scroller');
  const dirty = await t.L(() => {
    const root = document.querySelector('.editor-host.active .page-content');
    return [...root.querySelectorAll('*')]
      .filter((el) => /^(script|style|base|iframe|object|embed|form|link|meta|input|button)$/i.test(el.tagName) || [...el.attributes].some((a) => /^on/i.test(a.name) || /^\s*javascript:/i.test(a.value) || /url\(/i.test(a.value)))
      .map((el) => el.outerHTML.slice(0, 90));
  });
  r.note('bad.html as drawn holds no script, style, frame, form, event handler or javascript: link', dirty.length === 0, dirty);
  const svgPage = await t.L(() => { const f = document.querySelector('.editor-host .svg-frame'); return f ? { children: [...f.children].map((x) => x.tagName), inline: f.querySelectorAll('svg, style, script').length } : null; });
  r.note('bad.svg is drawn as a sealed image, none of its parts are in the page', !!svgPage && svgPage.inline === 0 && svgPage.children.join() === 'IMG', svgPage);
  for (const id of ['js', 'pinged', 'send']) {
    const p = await t.L((id) => { const b = document.querySelector(`.editor-host.active .page-content #${id}, .editor-host.active .page-content [id$="${id}"]`)?.getBoundingClientRect(); return b && b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; }, id);
    if (!p) continue;
    await h.page.mouse.click(p.x, p.y);
    await wait(150);
    // The test driver's mouse carries no modifier keys: Ctrl is held on the keyboard.
    await h.page.keyboard.down('Control');
    await h.page.mouse.click(p.x, p.y);
    await h.page.keyboard.up('Control');
    await wait(300);
  }
  await wait(600);
  r.note('…after clicking its links and its button, the window still shows Lampnote', (await alive()) && (await t.L(() => location.href.startsWith('app://') || location.href.startsWith('http://localhost'))), await t.L(() => location.href));
  for (const name of ['links.csv', 'links.json', 'links.yaml', 'links.log']) {
    await t.open(name, '.tv');
    await wait(300);
  }
  await wait(1500);
  r.note('nothing in any of these files ran', (await t.L(() => window.__pwned ?? null)) === null, await t.L(() => window.__pwned ?? null));
  r.note('nothing was asked of the network (a listener on this computer counted)', hits.length === 0, hits.slice(0, 12));
  const asked = await h.asked();
  r.note('info: questions asked while clicking', null, asked);

  // ---------------- broken, deep, wide and endless
  const cases = [
    ['broken.json', '.tree', 8000, async () => /cannot be read as JSON/.test(await t.L(() => document.querySelector('.editor-host.active .tree-problem')?.textContent ?? '')), 'says what is wrong and where'],
    ['empty.json', '.tree', 8000, null, ''],
    ['scalar.json', '.tree', 8000, async () => (await t.L(() => document.querySelectorAll('.editor-host.active .tree-row').length)) >= 1, 'shows its one value'],
    ['dup.json', '.tree', 8000, async () => (await t.L(() => [...document.querySelectorAll('.editor-host.active .tree-row')].filter((x) => !x.hidden).length)) >= 3, 'shows every one of the keys of the same name'],
    ['big-number.json', '.tree', 8000, async () => (await t.L(() => document.querySelector('.editor-host.active .tree')?.textContent ?? '')).includes('123456789012345678901234567890'), 'shows a number too long for a computer exactly as written'],
    ['deep.json', '.tree', 20000, null, ''],
    ['deep.xml', '.tree', 20000, null, ''],
    ['unclosed.xml', '.tree', 8000, async () => (await t.L(() => document.querySelectorAll('.editor-host.active .tree-row').length)) >= 3, 'shows what it can'],
    ['wide.csv', '.tv', 30000, async () => /4,096|4096/.test(await t.status()) || (await t.header()).length < 5000, 'shows the first few thousand columns, not three hundred thousand'],
    ['ragged.csv', '.tv', 8000, async () => (await t.L(() => document.querySelectorAll('.editor-host.active .tv-row').length)) >= 3, 'shows its rows'],
    ['ansi.log', '.lv', 8000, async () => { const m = await t.L(() => [...document.querySelectorAll('.editor-host.active .lv-row')].filter((x) => !x.hidden).map((x) => x.textContent).join('\n')); return !/\[\d+(;\d+)*m/.test(m) && /disk full/.test(m) && /ERROR/.test(m); }, 'shows a coloured terminal log without its colour codes, with its time and level'],
    ['longline.log', '.lv', 30000, null, ''],
    ['longline.txt', '.cm-content', 30000, null, ''],
    ['min.js', '.cm-content', 30000, null, ''],
    ['weird.yaml', '.sheet', 10000, null, ''],
    ['control.txt', '.cm-content', 8000, null, ''],
  ];
  for (const [name, sel, limit, check, what] of cases) {
    const before = fs.readFileSync(h.work + '/' + name);
    const o = await openTimed(name, sel, limit);
    r.note(`${name} opens within ${limit / 1000} s and the window still answers`, o.done && o.alive, o);
    if (!o.alive) throw new Error(`the window stopped answering on ${name}`);
    if (check) r.note(`…and ${what}`, await check(), (await t.status()) || (await t.L(() => (document.querySelector('.editor-host.active .rich-host')?.textContent ?? '').slice(0, 160))));
    // A few keys and a scroll, as a person would: the window must keep answering.
    const p = await t.L(() => { const b = document.querySelector('.editor-host.active')?.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await h.page.mouse.move(p.x, p.y);
    const s0 = Date.now();
    await h.page.mouse.wheel(0, 600);
    await h.page.keyboard.press('End');
    await h.page.keyboard.press('PageDown');
    const ok = await alive(12000);
    r.note(`…and it scrolls and takes keys (${Date.now() - s0} ms)`, ok && Date.now() - s0 < 8000);
    if (!ok) throw new Error(`the window stopped answering while scrolling ${name}`);
    r.note('…and the file is not changed by being opened', Buffer.compare(before, fs.readFileSync(h.work + '/' + name)) === 0);
  }
  // ---------------- pictures: what the eye sees (the picture's own pixels, read from the window)
  for (const [name, want] of [['sized.svg', 'a gradient, shapes reused by name and its own style rule'], ['nosize.svg', 'no size of its own, only a viewBox'], ['nonamespace.svg', 'no namespace written'], ['percent.svg', 'a size in percent'], ['broken.svg', 'a tag left open']]) {
    await t.open(name, '.svg-scroller');
    await wait(900);
    const box = await t.L(() => { const i = document.querySelector('.editor-host.active .svg-img'); const b = i?.getBoundingClientRect(); return b ? { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), hidden: i.hidden } : null; });
    // Colours inside the picture's box, from a capture of the window: a drawn picture is not the checkerboard behind it.
    const colours = box && box.w > 8 && !box.hidden ? await h.app.evaluate(async ({ BrowserWindow }, b) => {
      const img = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
      const size = img.getSize();
      const scale = size.width / BrowserWindow.getAllWindows()[0].getContentBounds().width;
      const bmp = img.toBitmap();
      const seen = new Set();
      for (let k = 1; k < 8; k++) {
        const px = Math.round((b.x + (b.w * k) / 8) * scale);
        const py = Math.round((b.y + b.h / 2) * scale);
        const o = (py * size.width + px) * 4;
        seen.add(`${bmp[o + 2] >> 4},${bmp[o + 1] >> 4},${bmp[o] >> 4}`);
      }
      return [...seen];
    }, box) : [];
    const strong = colours.filter((c) => { const [r0, g0, b0] = c.split(',').map(Number); return Math.max(r0, g0, b0) - Math.min(r0, g0, b0) >= 3; });
    r.note(`${name} (${want}) is drawn, and can be seen`, !!box && !box.hidden && box.w >= 60 && box.h >= 30 && strong.length > 0, { box, colours });
  }

  // Typing in the endless line and in the minified code: slow is a fault too.
  for (const name of ['longline.txt', 'min.js']) {
    await t.open(name, '.cm-content');
    await h.page.evaluate(() => { const v = window.__lampnote.active().view; v.dispatch({ selection: { anchor: 5 }, scrollIntoView: true }); v.focus(); });
    await wait(400);
    const times = [];
    for (let i = 0; i < 6; i++) {
      const s = Date.now();
      await h.page.keyboard.type('x');
      await Promise.race([h.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))), wait(8000)]);
      times.push(Date.now() - s);
    }
    times.sort((a, b) => a - b);
    r.note(`${name}: typing in it takes under a quarter of a second a letter`, times[3] < 250, `${times[3]} ms (worst ${times[5]} ms)`);
    for (let i = 0; i < 6; i++) await h.page.keyboard.press('Backspace');
  }

  // The cleaner reads a hostile page in a sealed copy first; the browser's own guard (the content
  // security policy) reports what it blocked there. Those reports are the second line of defence
  // at work, not faults; anything else is.
  const blocked = h.errors.filter((e) => /Content Security Policy/.test(e));
  const other = h.errors.filter((e) => !/Content Security Policy/.test(e));
  r.note(`info: the browser's own guard blocked ${blocked.length} thing(s) in the cleaner's sealed copy`, null);
  r.note('no errors in the page', other.length === 0, other.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await Promise.race([h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {}), wait(3000)]);
  const kill = setTimeout(() => process.exit(r.done() ? 1 : 0), 15000);
  await h.close();
  clearTimeout(kill);
  server.close();
}
process.exit(r.done() ? 1 : 0);
