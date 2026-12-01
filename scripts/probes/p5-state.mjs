// Family 5 (common): settings and saved state. Broken or strange files in the settings folder must never stop the app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('settings and saved state');
const doc = '# State\n\nA paragraph.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p5-work-'));
fs.writeFileSync(path.join(work, 'one.md'), doc);
fs.writeFileSync(path.join(work, 'two.md'), '# Two\n\nSecond file.\n');
const fwd = (p) => p.replace(/\\/g, '/');

/** Start with the given files in the settings folder; report whether the app comes up and works. */
async function tryStart(name, files, check) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p5-data-'));
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(userData, f)), { recursive: true });
    fs.writeFileSync(path.join(userData, f), body);
  }
  let h;
  try {
    h = await launch({ userData, work, open: 'one.md', scale: 1.25 });
    const basics = await h.page.evaluate(() => {
      const d = window.__lampnote.active();
      const v = d?.view;
      const line = v?.contentDOM.querySelector('.cm-line');
      return {
        title: d?.title,
        text: v?.state.doc.length,
        fontPx: line ? parseFloat(getComputedStyle(line).fontSize) : 0,
        theme: document.documentElement.dataset.theme,
        zoomShown: document.querySelector('.status-zoom')?.textContent,
        zoom: window.__lampnote.settings.zoom,
        sidebar: Math.round(document.querySelector('.sidebar')?.getBoundingClientRect().width ?? 0),
        editor: Math.round(v?.dom.getBoundingClientRect().width ?? 0),
        win: [innerWidth, innerHeight],
      };
    });
    // can it still be typed in and saved?
    await h.caret('A paragraph.');
    await h.page.keyboard.type('OK ');
    await h.page.keyboard.press('Control+s');
    await wait(600);
    const saved = fs.readFileSync(path.join(work, 'one.md'), 'utf8').includes('OK A paragraph.');
    fs.writeFileSync(path.join(work, 'one.md'), doc);
    const extra = check ? await check(h, basics, userData) : true;
    const errors = h.errors.filter((e) => !/^plugin failed/.test(e)); // a broken plug-in is reported there on purpose
    const sane = basics.title === 'one.md' && basics.fontPx >= 9 && basics.fontPx <= 110 && basics.editor >= 250 && saved && errors.length === 0;
    r.note(name, sane && extra === true, sane && extra === true ? '' : { basics, saved, extra, errors: h.errors.slice(0, 2).map((e) => e.slice(0, 160)) });
  } catch (e) {
    r.note(name, false, 'did not start: ' + String(e.message).split('\n')[0].slice(0, 200));
  } finally {
    if (h) await Promise.race([h.close(), wait(8000)]);
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
}

await tryStart('first start with an empty settings folder', {});
await tryStart('settings file that is not JSON at all', { 'settings.json': '{"fontSize": 17, "lightThe' });
await tryStart('settings file that is empty', { 'settings.json': '' });
await tryStart('settings file that holds a list instead of settings', { 'settings.json': '[1,2,3]' });
await tryStart('settings file that holds the word null', { 'settings.json': 'null' });
await tryStart(
  'settings with values far out of range',
  { 'settings.json': JSON.stringify({ zoom: 99999, fontSize: -5, lineChars: 100000, sidebarWidth: 99999, rightWidth: -40, autosaveDelay: -1, lightTheme: 'no-such-theme', darkTheme: '', textWidth: 'huge', appearance: 'purple', syntax: 'maybe', tableStyle: 'x', aiContext: 'everything' }) },
  async (h, b) => (b.zoom >= 25 && b.zoom <= 300 && /^\d+%$/.test(b.zoomShown ?? '') && parseInt(b.zoomShown) <= 300 && b.sidebar <= b.win[0] * 0.6 ? true : 'out-of-range values were taken as they are'),
);
await tryStart(
  'settings whose lists and texts have the wrong shape',
  { 'settings.json': JSON.stringify({ enabledPlugins: {}, aiRecent: { a: 1 }, aiModelFor: [], recentFiles: 'x', zoom: 'big', fontSize: '17', sidebar: 'yes', lightTheme: 42, aiProvider: null, menuBar: null }) },
  async (h) => {
    // things that walk those lists: the settings page, the AI model picker, the command list
    await h.run('app.settings').catch(() => {});
    await h.page.keyboard.press('Control+,');
    await wait(600);
    const open = await h.page.evaluate(() => !!document.querySelector('.settings, .settings-view, .overlay'));
    await h.page.keyboard.press('Escape');
    await h.run('ai.panel');
    await wait(500);
    return open && h.errors.length === 0 ? true : { settingsOpened: open, errors: h.errors.slice(0, 2) };
  },
);
await tryStart('settings with NaN-like and huge numbers', { 'settings.json': '{"zoom": 1e309, "fontSize": 1e-9, "autosaveDelay": 1e12}' }, async (h, b) => (Number.isFinite(b.zoom) && b.zoom >= 25 && b.zoom <= 300 ? true : 'zoom ' + b.zoom));
await tryStart(
  'window last left far off the screen',
  { 'window.json': JSON.stringify({ x: -9000, y: -9000, width: 900, height: 700, maximized: false }) },
  async (h) => {
    const b = await h.app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows()[0].getBounds(); const d = screen.getAllDisplays().map((x) => x.workArea); return { w, onScreen: d.some((a) => w.x < a.x + a.width - 60 && w.x + w.width > a.x + 60 && w.y >= a.y - 10 && w.y < a.y + a.height - 60) }; });
    return b.onScreen ? true : b;
  },
);
await tryStart('window size saved as nonsense', { 'window.json': '{"x":"left","y":null,"width":-5,"height":1e9,"maximized":"no"}' }, async (h) => {
  const b = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  return b.width >= 400 && b.height >= 300 && b.width < 10000 && b.height < 10000 ? true : b;
});
await tryStart('window file that is not JSON', { 'window.json': 'oops' });
await tryStart(
  'last session lists files that no longer exist',
  { 'session.json': JSON.stringify({ folder: fwd(path.join(work, 'gone-folder')), files: [fwd(path.join(work, 'gone.md')), fwd(path.join(work, 'two.md'))], active: fwd(path.join(work, 'gone.md')) }) },
  async (h) => {
    const titles = await h.page.evaluate(() => window.__lampnote.docs.map((d) => d.title));
    const toasts = await h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
    return titles.includes('two.md') && !titles.includes('gone.md') && !toasts.some((t) => /ENOENT|Error/.test(t)) ? true : { titles, toasts };
  },
);
await tryStart('session file of the wrong shape', { 'session.json': '{"folder": 7, "files": "all", "active": {}}' });
await tryStart('session file that is not JSON', { 'session.json': '<html>' });
await tryStart('stored notes, safety copy and history files that are broken', { 'store/notes.json': '{{{', 'store/recovery.json': '"just text"', 'store/authorship.json': '[', 'history/abc/index.json': 'nope' });
await tryStart('a safety copy of the wrong shape', { 'store/recovery.json': JSON.stringify([null, 5, { text: 7 }, { path: 12, title: null, text: 'kept text', t: 'x' }]) }, async (h) => {
  const toast = await h.page.evaluate(() => { const b = [...document.querySelectorAll('.toast button')].find((x) => x.textContent.trim() === 'Restore'); if (b) b.click(); return !!b; });
  await wait(700);
  return h.errors.length === 0 ? true : { toast, errors: h.errors.slice(0, 2) };
});
await tryStart('a theme file and a plug-in that are broken', { 'themes/broken.css': '}}} :root { --bg: ; color: ((( ', 'plugins/bad/main.js': 'export function activate( { throw', 'settings.json': JSON.stringify({ enabledPlugins: ['bad', 'missing'] }) });
await tryStart('an AI key file that is rubbish', { 'keys/groq.key': 'not-an-encrypted-key', 'keys/..weird.key': 'x', 'settings.json': JSON.stringify({ aiProvider: 'groq', aiModel: 'x' }) }, async (h) => {
  await h.run('ai.panel');
  await wait(600);
  const list = await h.page.evaluate(() => window.__lampnote.backend.aiProviders?.().then((x) => x.length, (e) => 'error: ' + e.message) ?? 'no list');
  return h.errors.length === 0 && typeof list === 'number' ? true : { list, errors: h.errors.slice(0, 2) };
});

// --- what is remembered between two runs ---
{
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p5-data-'));
  let h = await launch({ userData, work, open: 'one.md', scale: 1.25 });
  try {
    await h.open('two.md');
    await h.page.evaluate(() => { const s = window.__lampnote.setSetting; s('lightTheme', 'journal'); s('zoom', 110); s('textWidth', 'wide'); s('sidebar', false); });
    await h.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setBounds({ x: 120, y: 90, width: 1010, height: 720 }); });
    await wait(1200);
    await h.app.close();
    h = await launch({ userData, work, scale: 1.25 });
    await wait(500);
    const got = await h.page.evaluate(() => ({ titles: window.__lampnote.docs.map((d) => d.title), active: window.__lampnote.active()?.title, theme: window.__lampnote.settings.lightTheme, zoom: window.__lampnote.settings.zoom, width: window.__lampnote.settings.textWidth, sidebar: window.__lampnote.settings.sidebar }));
    const b = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    r.note('open documents, the active one, theme, zoom, text width and sidebar are remembered', got.titles.includes('one.md') && got.titles.includes('two.md') && got.active === 'two.md' && got.theme === 'journal' && got.zoom === 110 && got.width === 'wide' && got.sidebar === false, got);
    r.note('the window comes back where and as large as it was left', Math.abs(b.x - 120) <= 2 && Math.abs(b.y - 90) <= 2 && Math.abs(b.width - 1010) <= 4 && Math.abs(b.height - 720) <= 4, b);
  } catch (e) {
    r.note('remembering between runs', false, String(e.message).slice(0, 200));
  } finally {
    await Promise.race([h.close(), wait(8000)]);
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
}
try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
r.done();
process.exit(0);
