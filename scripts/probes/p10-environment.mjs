// Family 10 (rare): unusual computers. Screens scaled to 150%, 175% and 200%, Windows high-contrast mode,
// a computer without git or Pandoc, a settings folder that cannot be written, a settings folder with a
// Telugu name, and a check that the app makes no network calls by itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('unusual computers');
const doc = '# Environment\n\nFirst paragraph with **bold words** and a [link](https://example.com) in it.\n\nSecond paragraph, plain.\n\n| Name | Value |\n| --- | --- |\n| left | right |\n\n```js\nconst a = 1;\n```\n\n- [ ] a task\n\nLast line.\n';

// --- other screen scales ---
for (const scale of [1.5, 1.75, 2]) {
  const h = await launch({ files: { 'e.md': doc }, open: 'e.md', scale, settings: { textWidth: 'full' } });
  try {
    let bad = [];
    for (const word of ['Second paragraph', 'plain.', 'Last line', 'const a', 'a task', 'bold words']) {
      await h.caret(0);
      await wait(250);
      // On a strongly scaled screen the lower lines are below the window's edge: bring the word into view first.
      await h.page.evaluate((w) => { const v = window.__lampnote.active().view; const i = v.state.doc.toString().indexOf(w); const line = v.lineBlockAt(i); v.scrollDOM.scrollTop = Math.max(0, line.top - v.scrollDOM.clientHeight / 2); }, word);
      await wait(250);
      const p = await h.placeOf(word);
      await h.page.mouse.click(p.x + 1, p.y);
      await wait(300);
      const s = await h.sel();
      if (Math.abs(s.from - p.pos) > 2) bad.push(`${word}: ${s.from} not ${p.pos}`);
    }
    r.note(`screen at ${scale * 100}%: a click lands on the word it is aimed at (6 places)`, bad.length === 0, bad);
    await h.caret(0);
    await wait(250);
    await h.page.evaluate(() => (window.__lampnote.active().view.scrollDOM.scrollTop = 0));
    await wait(200);
    const a = await h.placeOf('Second paragraph');
    const b = await h.placeOf('plain', true); // both ends are on screen at every scale
    await h.drag(a, b);
    const s = await h.sel();
    r.note(`screen at ${scale * 100}%: a drag selects exactly what it covers`, s.from === a.pos && s.to === b.pos, [s.from, s.to, a.pos, b.pos]);
    const fit = await h.page.evaluate(() => {
      const v = window.__lampnote.active().view;
      const boxes = [...v.dom.querySelectorAll('.cm-tight-sel')].map((e) => e.getBoundingClientRect());
      const texts = [];
      const w = document.createTreeWalker(v.contentDOM, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n; (n = w.nextNode()); ) { range.selectNodeContents(n); for (const q of range.getClientRects()) texts.push(q); }
      const maxRight = Math.max(...texts.map((q) => q.right));
      const minLeft = Math.min(...texts.map((q) => q.left));
      return { boxes: boxes.length, tooFarRight: boxes.filter((q) => q.right > maxRight + 12).length, tooFarLeft: boxes.filter((q) => q.left < minLeft - 2).length, widest: Math.round(Math.max(...boxes.map((q) => q.width))) };
    });
    r.note(`screen at ${scale * 100}%: the highlight stays on the words`, fit.boxes > 0 && fit.tooFarRight === 0 && fit.tooFarLeft === 0, fit);
    await h.caret(0); // the selection above showed the table as text; with the cursor elsewhere it is drawn as a table again
    await wait(400);
    const cell = await h.page.evaluate(() => { const td = [...document.querySelectorAll('.cm-table-wrap td')].find((c) => c.textContent.trim() === 'right'); td.scrollIntoView({ block: 'center' }); const q = td.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; });
    await wait(200);
    await h.page.mouse.click(cell.x, cell.y);
    await wait(350);
    const inCell = await h.page.evaluate(() => document.activeElement?.closest?.('.cm-cell')?.textContent);
    r.note(`screen at ${scale * 100}%: a click in a table cell lands in that cell`, inCell === 'right', inCell);
    const over = await h.page.evaluate(() => ({ page: [document.documentElement.scrollWidth, innerWidth], bar: Math.round(Math.max(...[...document.querySelectorAll('.titlebar button')].map((x) => x.getBoundingClientRect().right))) }));
    r.note(`screen at ${scale * 100}%: the window is not wider than the screen and the top buttons leave room for the window buttons`, over.page[0] <= over.page[1] + 1 && over.bar <= over.page[1] - 100, over);
    r.note(`screen at ${scale * 100}%: no errors`, h.errors.length === 0, h.errors.slice(0, 2));
  } catch (e) {
    r.note(`screen at ${scale * 100}%: ran to the end`, false, String(e.message).slice(0, 200));
  } finally {
    await Promise.race([h.close(), wait(8000)]);
  }
}

// --- Windows high-contrast mode, dark mode following the system, network silence ---
{
  const h = await launch({ files: { 'e.md': doc }, open: 'e.md', scale: 1.25, settings: { textWidth: 'full', appearance: 'auto' } });
  try {
    // every request the app makes, from the first moment
    await h.app.evaluate(({ session }) => { globalThis.__net = []; session.defaultSession.webRequest.onBeforeRequest((d, cb) => { if (!/^(app|local|devtools|data|blob|chrome-extension|file):/.test(d.url)) globalThis.__net.push(d.url.slice(0, 120)); cb({}); }); });
    await h.page.reload();
    await h.page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 40000 });
    await wait(1500);

    const patch = (rect) => h.app.evaluate(async ({ BrowserWindow }, rect) => { const img = await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect); const b = img.toBitmap(); let rr = 0, g = 0, bl = 0, n = 0; for (let i = 0; i < b.length; i += 4) { bl += b[i]; g += b[i + 1]; rr += b[i + 2]; n++; } return n ? [rr / n, g / n, bl / n] : [0, 0, 0]; }, rect);
    const gap = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
    const highlightOf = async (word) => {
      const at = await h.page.evaluate((w) => { const v = window.__lampnote.active().view; const i = v.state.doc.toString().indexOf(w); v.dispatch({ selection: { anchor: 0 } }); v.focus(); const a = v.coordsAtPos(i, 1); const b = v.coordsAtPos(i + w.length, -1); return { i, n: w.length, rect: { x: Math.round(a.left), y: Math.round(a.top), width: Math.max(2, Math.round(b.right - a.left)), height: Math.max(2, Math.round(a.bottom - a.top)) } }; }, word);
      await wait(250);
      const plain = await patch(at.rect);
      await h.page.evaluate(([i, n]) => { const v = window.__lampnote.active().view; v.dispatch({ selection: { anchor: i, head: i + n } }); }, [at.i, at.n]);
      await wait(300);
      const selected = await patch(at.rect);
      await h.page.evaluate(() => window.__lampnote.active().view.dispatch({ selection: { anchor: 0 } }));
      return Math.round(gap(plain, selected));
    };

    const normal = await highlightOf('Second paragraph');
    await h.page.emulateMedia({ forcedColors: 'active' });
    await wait(700);
    const hc = await highlightOf('Second paragraph');
    const hcCode = await highlightOf('const a');
    r.note('high-contrast mode: selected text can be told apart from unselected text', hc >= 12 && hcCode >= 12, { normalMode: normal, highContrast: hc, inCodeBlock: hcCode });
    const readable = await h.page.evaluate(() => {
      const rgb = (s) => (s.match(/[\d.]+/g) ?? []).map(Number);
      const lum = (c) => { const v = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
      const el = document.querySelector('.cm-content .cm-line');
      const fg = rgb(getComputedStyle(el).color);
      let bg = [255, 255, 255];
      for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length && (c[3] ?? 1) > 0.5) { bg = c; break; } }
      const [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p);
      return Number(((x + 0.05) / (y + 0.05)).toFixed(1));
    });
    r.note('high-contrast mode: the text itself is readable (contrast)', readable >= 7, readable);
    await h.shot('p10-high-contrast');
    await h.page.emulateMedia({ forcedColors: 'none' });

    // the system switches to dark while the app is open
    const before = await h.page.evaluate(() => document.documentElement.dataset.theme);
    await h.page.emulateMedia({ colorScheme: 'dark' });
    await wait(600);
    const dark = await h.page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.querySelector('.app')).backgroundColor }));
    await h.page.emulateMedia({ colorScheme: 'light' });
    await wait(500);
    const light = await h.page.evaluate(() => document.documentElement.dataset.theme);
    r.note('Windows switching to dark and back while the app is open: the theme follows', dark.theme !== before && light === before, { before, dark, light });
    // people who ask for less motion
    await h.page.emulateMedia({ reducedMotion: 'reduce' });
    await wait(300);
    const moving = await h.page.evaluate(() => { const probe = document.createElement('div'); probe.className = 'menu'; document.body.append(probe); const d = getComputedStyle(probe).animationDuration; probe.remove(); return d; });
    r.note('"reduce motion" setting of Windows (info: animation time of a pop-up list)', null, moving);
    await h.page.emulateMedia({ reducedMotion: 'no-preference' });

    // use the app a little, then look at the network log
    await h.caret('Second paragraph');
    await h.page.keyboard.type('typing ');
    await h.run('view.mode', 'read');
    await wait(500);
    await h.run('view.mode', 'live');
    await h.page.keyboard.press('Control+s');
    await h.run('view.mindmap').catch(() => {});
    await wait(2500);
    const net = await h.app.evaluate(() => globalThis.__net);
    r.note('the app made no network call by itself (start-up, typing, saving, views, mind map)', net.length === 0, [...new Set(net)].slice(0, 6));
    r.note('no errors', h.errors.length === 0, h.errors.slice(0, 2));
  } catch (e) {
    r.note('high contrast, dark mode, network: ran to the end', false, String(e.stack ?? e).slice(0, 300));
  } finally {
    await Promise.race([h.close(), wait(8000)]);
  }
}

// --- a computer without git and without Pandoc ---
{
  const bare = `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`;
  const h = await launch({ files: { 'e.md': doc }, open: 'e.md', scale: 1.25, env: { PATH: bare, Path: bare } });
  try {
    const has = await h.page.evaluate(() => ({ title: window.__lampnote.active()?.title }));
    await h.page.evaluate(() => window.__lampnote.setSetting('sidebarTab', 'git'));
    await wait(700);
    const gitPanel = await h.page.evaluate(() => document.querySelector('.sidebar')?.innerText.slice(0, 200) ?? '');
    r.note('without git: the app starts and the Git panel says so in plain words', has.title === 'e.md' && /git/i.test(gitPanel) && !/ENOENT|spawn|Error:/.test(gitPanel), gitPanel.replace(/\s+/g, ' ').slice(0, 140));
    await h.app.evaluate(({}, p) => { globalThis.__pick = p; }, path.join(h.work, 'out.docx'));
    await h.run('share.docx').catch(() => {});
    await wait(1500);
    const said = await h.page.evaluate(() => [...document.querySelectorAll('.toast, .dialog, .modal, .overlay')].map((t) => t.textContent.slice(0, 160)));
    const cmds = await h.page.evaluate(() => [...window.__lampnote.commands.keys()].filter((k) => /export|pandoc|docx/i.test(k)));
    r.note('without Pandoc: Word export says what is missing instead of failing silently (info)', null, { said, cmds: cmds.slice(0, 8) });
    r.note('without git and Pandoc: no errors in the console', h.errors.length === 0, h.errors.slice(0, 2).map((e) => e.slice(0, 160)));
  } catch (e) {
    r.note('without git and Pandoc: ran to the end', false, String(e.message).slice(0, 200));
  } finally {
    await Promise.race([h.close(), wait(8000)]);
  }
}

// --- a settings folder with a Telugu name and spaces ---
{
  const userData = path.join(os.tmpdir(), `లాంప్‌నోట్ సెట్టింగులు ${Date.now()}`);
  fs.mkdirSync(userData, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p10-work-'));
  fs.writeFileSync(path.join(work, 'e.md'), doc);
  let h = await launch({ userData, work, open: 'e.md', scale: 1.25 });
  try {
    await h.page.evaluate(() => window.__lampnote.setSetting('lightTheme', 'journal'));
    await h.caret('Second paragraph');
    await h.page.keyboard.type('X');
    await h.page.keyboard.press('Control+s');
    await wait(1200);
    await h.app.close();
    h = await launch({ userData, work, scale: 1.25 });
    const got = await h.page.evaluate(() => ({ theme: window.__lampnote.settings.lightTheme, title: window.__lampnote.active()?.title }));
    r.note('a settings folder with a Telugu name: settings, the session and versions are kept there', got.theme === 'journal' && got.title === 'e.md' && fs.existsSync(path.join(userData, 'history')), got);
  } catch (e) {
    r.note('a settings folder with a Telugu name: ran to the end', false, String(e.message).slice(0, 200));
  } finally {
    await Promise.race([h.close(), wait(8000)]);
    try { fs.rmSync(userData, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); } catch {}
  }
}

// --- a settings file that cannot be written ---
{
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p10-ro-'));
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ lightTheme: 'mist' }));
  fs.writeFileSync(path.join(userData, 'session.json'), '{}');
  fs.chmodSync(path.join(userData, 'settings.json'), 0o444);
  fs.chmodSync(path.join(userData, 'session.json'), 0o444);
  const h = await launch({ userData, files: { 'e.md': doc }, open: 'e.md', scale: 1.25 });
  try {
    await h.page.evaluate(() => { window.__lampnote.setSetting('lightTheme', 'journal'); window.__lampnote.setSetting('zoom', 110); });
    await wait(1500);
    await h.caret('Second paragraph');
    await h.page.keyboard.type('still works ');
    await h.page.keyboard.press('Control+s');
    await wait(800);
    const ok = fs.readFileSync(h.file('e.md'), 'utf8').includes('still works Second paragraph');
    const applied = await h.page.evaluate(() => document.documentElement.dataset.theme);
    const said = await h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.slice(0, 140)));
    r.note('settings that cannot be written: the app keeps working and the change applies for this run', ok && applied === 'journal', { applied, ok });
    r.note('…and the writer is told that settings could not be saved (info: messages)', null, { said, console: h.errors.slice(0, 2).map((e) => e.slice(0, 120)) });
  } catch (e) {
    r.note('settings that cannot be written: ran to the end', false, String(e.message).slice(0, 200));
  } finally {
    await Promise.race([h.close(), wait(8000)]);
    try { fs.chmodSync(path.join(userData, 'settings.json'), 0o666); fs.chmodSync(path.join(userData, 'session.json'), 0o666); fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
}
r.done();
process.exit(0);
