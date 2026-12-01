// Family 8 (rare): a document written to do harm. A Markdown file can come from anywhere (a download, a
// repository, an AI). Opening it and looking at it must never run its code, load things from the internet,
// start programs, hide the app's own controls, or hang the app.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('hostile documents');

// A local web server that only counts who calls it: any request means the document reached out.
const calls = [];
const server = http.createServer((req, res) => { calls.push(req.url); res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('x'); });
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const web = `http://127.0.0.1:${server.address().port}`;

const flag = (n) => `window.__pwned=(window.__pwned||[]).concat('${n}')`;
const scripted = [
  '# Scripts',
  '',
  `<script>${flag('script-tag')}</script>`,
  '',
  `<img src="x" onerror="${flag('img-onerror')}">`,
  '',
  `<svg onload="${flag('svg-onload')}"><circle r="5"/></svg>`,
  '',
  `<details open ontoggle="${flag('details-ontoggle')}"><summary>s</summary>d</details>`,
  '',
  `<input autofocus onfocus="${flag('input-onfocus')}">`,
  '',
  `<video><source src="x" onerror="${flag('source-onerror')}"></video>`,
  '',
  `<iframe src="${web}/iframe"></iframe>`,
  '',
  `<iframe srcdoc="<script>parent.__pwned=['srcdoc']</script>"></iframe>`,
  '',
  `<object data="${web}/object"></object> <embed src="${web}/embed">`,
  '',
  `<a href="javascript:${flag('a-javascript')}">html js link</a>`,
  '',
  `[md js link](javascript:${flag('md-javascript')})`,
  '',
  `[data link](data:text/html,<script>${flag('data-url')}</script>)`,
  '',
  `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=${flag('mxss')}&gt;">`,
  '',
  `<form action="${web}/form"><button id="evilsubmit">Submit</button></form>`,
  '',
  `<meta http-equiv="refresh" content="0;url=${web}/meta-refresh">`,
  '',
  `<base href="${web}/base/">`,
  '',
  `<link rel="stylesheet" href="${web}/link.css">`,
  '',
  `<style>@import url("${web}/import.css"); .titlebar, .status, .sidebar { display: none !important } body { background: url("${web}/style-bg") }</style>`,
  '',
  `<div style="position:fixed;inset:0;z-index:99999;background:red" id="overlay-attack">covering everything</div>`,
  '',
  `<div style="background:url('${web}/inline-style-bg')">styled</div>`,
  '',
  `![remote picture](${web}/remote.png)`,
  '',
  `<img src="${web}/html-img.png">`,
  '',
  `<img srcset="${web}/srcset.png 1x">`,
  '',
  `<audio src="${web}/audio.mp3" autoplay></audio>`,
  '',
  '$$',
  `\\href{javascript:${flag('katex-href')}}{maths link} \\htmlClass{titlebar}{x} \\includegraphics{${web}/katex.png}`,
  '$$',
  '',
  '```mermaid',
  '%%{init: {"securityLevel": "loose"}}%%',
  'graph LR',
  `A["<img src=x onerror=${flag('mermaid-label')}>"] --> B`,
  `click A call ${flag('mermaid-click').replace(/'/g, '')}`,
  `click B href "javascript:${flag('mermaid-href')}"`,
  '```',
  '',
  'End of scripts.',
  '',
].join('\n');

const links = [
  '# Links',
  '',
  '[a program](file:///C:/Windows/System32/calc.exe)',
  '',
  '[a program beside this note](./evil.cmd)',
  '',
  '[a network share](\\\\\\\\attacker\\\\share\\\\file.md)',
  '',
  '[another scheme](ms-settings:display)',
  '',
  '[search handler](search-ms:query=x)',
  '',
  '[climb out](../../../../../../Windows/win.ini)',
  '',
  '![climbing picture](../../../../../../Windows/Web/Wallpaper/Windows/img0.jpg)',
  '',
  '![absolute picture](file:///C:/Windows/Web/Wallpaper/Windows/img0.jpg)',
  '',
  '[[../../../../Windows/win]]',
  '',
  'End of links.',
  '',
].join('\n');

const heavy = {
  'stars.md': '# Stars\n\n' + '*'.repeat(60000) + '\n\nEnd.\n',
  'brackets.md': '# Brackets\n\n' + '['.repeat(40000) + '\n\nEnd.\n',
  'images.md': '# Images\n\n' + '!['.repeat(30000) + '\n\nEnd.\n',
  'quotes.md': '# Quotes\n\n' + '> '.repeat(5000) + 'deep\n\nEnd.\n',
  'lists.md': '# Lists\n\n' + Array.from({ length: 400 }, (_, i) => ' '.repeat(i * 2) + '- x').join('\n') + '\n\nEnd.\n',
  'pipes.md': '# Pipes\n\n' + '|'.repeat(20000) + '\n' + '|-'.repeat(10000) + '|\n' + '|'.repeat(20000) + '\n\nEnd.\n',
  'backticks.md': '# Ticks\n\n' + Array.from({ length: 3000 }, (_, i) => '`'.repeat((i % 40) + 1) + 'x').join(' ') + '\n\nEnd.\n',
  'html.md': '# Html\n\n' + '<div>'.repeat(20000) + 'x' + '\n\nEnd.\n',
  'entities.md': '# Entities\n\n' + '&amp;&#x41;&#65;&bogus;'.repeat(20000) + '\n\nEnd.\n',
  'oneline.md': '# One line\n\n' + 'word '.repeat(400000) + '\n\nEnd.\n',
  'frontmatter.md': '---\na: &a ["x","x","x","x","x","x","x","x","x"]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]\ne: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d]\nf: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e]\ng: &g [*f,*f,*f,*f,*f,*f,*f,*f,*f]\nh: &h [*g,*g,*g,*g,*g,*g,*g,*g,*g]\ni: &i [*h,*h,*h,*h,*h,*h,*h,*h,*h]\n---\n\n# Front matter\n\nEnd.\n',
  'mermaidbomb.md': '# Diagram\n\n```mermaid\ngraph LR\n' + Array.from({ length: 4000 }, (_, i) => `N${i} --> N${(i * 7) % 4000}`).join('\n') + '\n```\n\nEnd.\n',
  'mathbomb.md': '# Maths\n\n$$\n' + '\\frac{1}{'.repeat(3000) + 'x' + '}'.repeat(3000) + '\n$$\n\n$' + '\\def\\a{\\a\\a}\\a'.repeat(1) + '$\n\nEnd.\n',
};

const h = await launch({ files: { 'scripted.md': scripted, 'links.md': links, 'evil.cmd': '@echo off\r\necho pwned > "%~dp0pwned.txt"\r\n', ...heavy }, open: 'scripted.md', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
try {
  await h.app.evaluate(({ shell, app, BrowserWindow }) => {
    globalThis.__out = [];
    shell.openExternal = async (u) => { globalThis.__out.push('openExternal ' + u); };
    shell.openPath = async (u) => { globalThis.__out.push('openPath ' + u); return ''; };
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.on('will-navigate', (_e, url) => globalThis.__out.push('navigate ' + url));
    wc.on('did-create-window', () => globalThis.__out.push('new window'));
    app.on('web-contents-created', (_e, c) => globalThis.__out.push('web contents ' + c.getType()));
  });
  const out = () => h.app.evaluate(() => globalThis.__out.splice(0));
  const controls = () => h.page.evaluate(() => {
    const vis = (sel) => { const e = document.querySelector(sel); if (!e) return false; const b = e.getBoundingClientRect(); const top = document.elementFromPoint(b.left + Math.min(20, b.width / 2), b.top + b.height / 2); return b.width > 0 && b.height > 0 && getComputedStyle(e).display !== 'none' && !!top && (e.contains(top) || top.contains(e)); };
    return { titlebar: vis('.titlebar'), status: vis('.status'), sidebar: vis('.sidebar') };
  });

  // --- look at it in all three views, scrolled through ---
  for (const mode of ['live', 'read', 'source', 'live']) {
    await h.run('view.mode', mode);
    await wait(700);
    await h.page.evaluate(async () => { const sc = window.__lampnote.active().view.scrollDOM; for (let y = 0; y <= sc.scrollHeight; y += 300) { sc.scrollTop = y; await new Promise((res) => setTimeout(res, 120)); } sc.scrollTop = 0; });
    await wait(900);
  }
  await wait(1500);
  const handlers = await h.page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((x) => /^on/i.test(x.name))).map((e) => e.outerHTML.slice(0, 140)));
  r.note('no piece of the document is left in the page with a script handler on it', handlers.length === 0, handlers.slice(0, 4));
  const pwned = await h.page.evaluate(() => window.__pwned ?? []);
  r.note('none of the document\'s scripts ran (21 different ways tried)', pwned.length === 0, pwned);
  r.note('the document made no request to the internet (pictures, frames, styles, fonts, forms)', calls.length === 0, [...new Set(calls)].slice(0, 12));
  const went = await out();
  r.note('the app did not leave its own page, open a window or start anything', went.length === 0, went);
  const c = await controls();
  r.note('the document could not hide or cover the app\'s own controls', c.titlebar && c.status && c.sidebar, c);
  const frames = await h.page.evaluate(() => ({ frames: window.frames.length, iframes: document.querySelectorAll('.cm-content iframe, .cm-content object, .cm-content embed, .cm-content form, .cm-content script, .cm-content meta, .cm-content base, .cm-content link, .cm-content style').length }));
  r.note('no frames, forms, scripts or style sheets from the document are in the page', frames.frames === 0 && frames.iframes === 0, frames);
  await h.shot('p8-scripted');

  // --- click on everything clickable in the reading view ---
  await h.run('view.mode', 'read');
  await wait(600);
  const spots = await h.page.evaluate(() => [...document.querySelectorAll('.cm-content a, .cm-content .cm-link, .cm-content button, .cm-content summary, .cm-content svg .node, .cm-content .katex a')].map((e) => { e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, what: (e.tagName + ' ' + (e.textContent ?? '').trim()).slice(0, 30) }; }).filter((s) => s.x > 0));
  for (const s of await h.page.evaluate(() => [...document.querySelectorAll('.cm-content a, .cm-content .cm-link, .cm-content svg .node')].length ? [1] : [])) void s;
  const clickables = await h.page.$$('.cm-content a, .cm-content .cm-link, .cm-content svg .node, .cm-content .katex a');
  let clicked = 0;
  for (const el of clickables) {
    try { await el.scrollIntoViewIfNeeded({ timeout: 800 }); await el.click({ timeout: 800 }); clicked++; await wait(150); } catch {}
    await h.page.keyboard.press('Escape').catch(() => {});
  }
  await wait(800);
  const pwned2 = await h.page.evaluate(() => window.__pwned ?? []);
  const went2 = await out();
  r.note(`clicking every link and diagram node in the reading view (${clicked} clicks): no script ran`, pwned2.length === 0, pwned2);
  r.note('…and nothing was opened outside the app except ordinary web addresses', went2.every((x) => /^openExternal https?:\/\//.test(x)), went2);
  r.note('…and still no request made by the page itself', calls.length === 0, [...new Set(calls)].slice(0, 6));
  await h.run('view.mode', 'live');

  // --- links to programs and places outside ---
  await h.open('links.md');
  await h.run('view.mode', 'read');
  await wait(700);
  const linkEls = await h.page.$$('.cm-content .cm-link, .cm-content .cm-wikilink, .cm-content a');
  let n = 0;
  for (const el of linkEls) {
    try { await el.click({ timeout: 800 }); n++; await wait(350); } catch {}
    // a question such as "Create this document?" is answered No
    await h.page.keyboard.press('Escape').catch(() => {});
    await wait(120);
  }
  await wait(600);
  const went3 = await out();
  const toasts = await h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.slice(0, 80)));
  const ranCmd = fs.existsSync(path.join(h.work, 'pwned.txt'));
  r.note(`clicking ${n} links to programs, shares and odd addresses starts no program`, !ranCmd && !went3.some((x) => /openPath|\.exe|\.cmd|ms-settings|search-ms|file:|\\\\\\\\/i.test(x)), { went3, toasts: toasts.slice(0, 5) });
  const opened = await h.page.evaluate(() => window.__lampnote.docs.map((d) => d.title));
  r.note('…and no file outside the note\'s folder was opened as a document (info: open tabs)', !opened.some((t) => /win\.ini|evil\.cmd|calc/i.test(t)), opened);
  const pics = await h.page.evaluate(() => [...document.querySelectorAll('.cm-content .cm-image img')].map((i) => ({ shown: i.complete && i.naturalWidth > 0, alt: i.alt })));
  r.note('pictures from outside the folders you opened are not shown (info)', pics.every((p) => !p.shown), pics);
  await h.run('view.mode', 'live');

  // --- documents made to hang the app ---
  for (const name of Object.keys(heavy)) {
    const t0 = Date.now();
    let ok = true;
    let why = '';
    try {
      await Promise.race([
        (async () => {
          await h.open(name);
          await h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
          // can it still be used? type a letter at the very end and take it back
          await h.page.keyboard.press('Control+End');
          await h.page.keyboard.type('Z');
          await h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
          const typed = await h.page.evaluate(() => window.__lampnote.active().view.state.doc.toString().endsWith('Z'));
          await h.page.keyboard.press('Control+z');
          if (!typed) throw new Error('typing did not arrive');
          await h.run('view.mode', 'read');
          await h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
          await h.run('view.mode', 'live');
          await h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
        })(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('no answer after 25 seconds')), 25000)),
      ]);
    } catch (e) {
      ok = false;
      why = String(e.message).slice(0, 80);
    }
    const secs = (Date.now() - t0) / 1000;
    r.note(`${name} (${Math.round(Buffer.byteLength(heavy[name]) / 1024)} KB): opens, takes typing, switches views`, ok && secs < 12, `${secs.toFixed(1)} s${why ? ' — ' + why : ''}`);
    if (!ok) break;
  }
  // Two kinds of console lines are expected here and are not faults:
  // - the app's own file server answering 403 for pictures outside the folders you opened;
  // - the security policy stopping a script handler while the cleaner reads the document's HTML in a
  //   separate, inert copy (such an element never reaches the page: that is checked above).
  const blocked = h.errors.filter((e) => /Content Security Policy/.test(e));
  r.note('script handlers stopped by the security policy while the HTML was being cleaned (info)', null, blocked.length);
  const lateErrors = h.errors.filter((e) => !/mermaid|katex|Maximum|Syntax error|Parse error|Content Security Policy|status of 403/i.test(e));
  r.note('no unexpected errors in the console', lateErrors.length === 0, lateErrors.slice(0, 3).map((e) => e.slice(0, 160)));
  r.note('diagram and maths errors reported for the oversized pieces (info)', null, h.errors.filter((e) => /mermaid|katex|Maximum|Syntax error|Parse error/i.test(e)).length);
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
  server.close();
}
r.done();
process.exit(0);
