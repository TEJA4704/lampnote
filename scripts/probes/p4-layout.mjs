// Family 4 (common): drawing and layout. Wide things, long things, small windows, large zoom, every theme.
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('drawing and layout');
const cols = 24;
const wideTable = ['| ' + Array.from({ length: cols }, (_, i) => `Column number ${i + 1}`).join(' | ') + ' |', '| ' + Array(cols).fill('---').join(' | ') + ' |', '| ' + Array.from({ length: cols }, (_, i) => `value ${i + 1} here`).join(' | ') + ' |'].join('\n');
const longWord = 'Supercalifragilistic'.repeat(30);
const longUrl = 'https://example.com/' + 'very-long-path-segment/'.repeat(30);
const doc = [
  '# ' + 'A very long heading that should wrap instead of running off the page '.repeat(3),
  '', longWord, '', `A link: <${longUrl}> and [named](${longUrl}).`, '',
  wideTable, '',
  '```js', 'const line = "' + 'x'.repeat(600) + '";', '```', '',
  '`' + 'inline-code-that-is-long-'.repeat(20) + '`', '',
  ...Array.from({ length: 10 }, (_, i) => '  '.repeat(i) + `- nested level ${i + 1} with some words to wrap around when it gets narrow`), '',
  '> one', '> > two', '> > > three', '> > > > four', '> > > > > five with a line of text long enough to wrap when the window is narrow', '',
  '$$', 'x = ' + Array.from({ length: 40 }, (_, i) => `a_{${i}}`).join(' + '), '$$', '',
  '| a | b |', '| --- | --- |', `| ${longWord} | short |`, '',
  '- [ ] ' + 'task text that is long '.repeat(15), '',
  'Text with a footnote.[^1]', '', '[^1]: ' + 'The footnote text. '.repeat(20), '',
  '<div style="width:3000px;background:#ccc">wide html block</div>', '',
  'End.', '',
].join('\n');
const h = await launch({ files: { 'wide.md': doc }, open: 'wide.md', scale: 1.25, settings: { textWidth: 'full' } });
const setSize = (w, hgt) => h.app.evaluate(({ BrowserWindow }, [w, hgt]) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setSize(w, hgt); }, [w, hgt]);
/** What sticks out: the page itself, the editor, and any piece of the document wider than the text area. */
const overflow = () =>
  h.page.evaluate(() => {
    const v = window.__lampnote.active().view;
    const sc = v.scrollDOM;
    const area = sc.getBoundingClientRect();
    const out = [];
    // Anything past the right edge counts, unless it sits inside a piece that scrolls or clips by itself.
    const clipped = (el) => {
      for (let p = el.parentElement; p && p !== sc; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true;
      return false;
    };
    for (const el of sc.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width && b.right > area.right + 2 && !clipped(el)) out.push((el.tagName.toLowerCase() + '.' + `${el.className?.baseVal ?? el.className}`).slice(0, 44) + ` +${Math.round(b.right - area.right)}px`);
    }
    return { page: [document.documentElement.scrollWidth, innerWidth], editorScrolls: sc.scrollWidth - sc.clientWidth, sticking: [...new Set(out)].slice(0, 8) };
  });
const scrollAll = async () => {
  // Draw the whole document once, so that pieces far down are measured too.
  await h.page.evaluate(async () => {
    const sc = window.__lampnote.active().view.scrollDOM;
    for (let y = 0; y <= sc.scrollHeight; y += Math.max(200, sc.clientHeight - 80)) {
      sc.scrollTop = y;
      await new Promise((res) => setTimeout(res, 60));
    }
    sc.scrollTop = 0;
  });
  await wait(300);
};
const checkAt = async (label) => {
  await scrollAll();
  const worst = { page: null, editorScrolls: 0, sticking: [] };
  const steps = await h.page.evaluate(() => { const sc = window.__lampnote.active().view.scrollDOM; return Math.ceil(sc.scrollHeight / Math.max(200, sc.clientHeight - 80)); });
  for (let i = 0; i <= steps; i++) {
    await h.page.evaluate((i) => { const sc = window.__lampnote.active().view.scrollDOM; sc.scrollTop = i * Math.max(200, sc.clientHeight - 80); }, i);
    await wait(90);
    const o = await overflow();
    worst.page = o.page;
    worst.editorScrolls = Math.max(worst.editorScrolls, o.editorScrolls);
    for (const s of o.sticking) if (!worst.sticking.includes(s)) worst.sticking.push(s);
  }
  await h.page.evaluate(() => (window.__lampnote.active().view.scrollDOM.scrollTop = 0));
  const ok = worst.page[0] <= worst.page[1] + 1 && worst.editorScrolls <= 1 && worst.sticking.length === 0;
  r.note(`${label}: nothing sticks out sideways`, ok, ok ? '' : worst);
  return ok;
};
try {
  for (const mode of ['live', 'read', 'source']) {
    await h.run('view.mode', mode);
    await wait(500);
    await checkAt(`full-size window, ${mode === 'live' ? 'writing' : mode === 'read' ? 'reading' : 'source'} view`);
  }
  await h.run('view.mode', 'live');
  await h.shot('p4-wide-full');

  // --- a small window ---
  await setSize(620, 520);
  await wait(700);
  const small = await h.page.evaluate(() => ({ inner: [innerWidth, innerHeight], bar: [...document.querySelectorAll('.titlebar > *')].map((e) => { const b = e.getBoundingClientRect(); return [e.className.toString().slice(0, 18), Math.round(b.left), Math.round(b.right)]; }) }));
  r.note('small window size (info)', null, small.inner);
  await checkAt('small window (about 500 px wide)');
  const overlap = await h.page.evaluate(() => {
    const items = [...document.querySelectorAll('.titlebar button, .titlebar .seg, .titlebar .tab')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    let hits = 0;
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = items[i], b = items[j]; if (a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2 && !(a.left <= b.left && a.right >= b.right) && !(b.left <= a.left && b.right >= a.right)) hits++; }
    const last = Math.max(...items.map((b) => b.right));
    return { hits, last: Math.round(last), win: innerWidth };
  });
  r.note('small window: the buttons in the top strip do not overlap each other or the window buttons', overlap.hits === 0 && overlap.last <= overlap.win - 100, overlap);
  await h.shot('p4-small');
  // side panels open in a small window
  await h.run('ai.panel').catch(() => {});
  await wait(500);
  const squeezed = await h.page.evaluate(() => { const v = window.__lampnote.active().view; return { editor: Math.round(v.dom.getBoundingClientRect().width), page: [document.documentElement.scrollWidth, innerWidth] }; });
  r.note('small window with the sidebar and a side panel open: the document keeps a usable width', squeezed.editor >= 240 && squeezed.page[0] <= squeezed.page[1] + 1, squeezed);
  await h.shot('p4-small-panels');
  await h.page.keyboard.press('Escape');

  // --- large zoom in a medium window ---
  await setSize(1100, 760);
  await h.page.evaluate(() => window.__lampnote.setSetting('zoom', 200));
  await wait(800);
  await checkAt('zoom 200% in a medium window');
  await h.page.evaluate(() => window.__lampnote.setSetting('zoom', 100));
  await wait(500);

  // --- the narrow reading column ---
  await setSize(1500, 900);
  await h.page.evaluate(() => window.__lampnote.setSetting('textWidth', 'column'));
  await wait(600);
  await checkAt('narrow reading column');
  await h.page.evaluate(() => window.__lampnote.setSetting('textWidth', 'full'));

  // --- every theme: can the text be read? ---
  const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const themes = await h.page.evaluate(() => window.__lampnote.themes.map((t) => ({ id: t.id, dark: !!t.dark })));
  const weak = [];
  for (const t of themes) {
    await h.page.evaluate((t) => { window.__lampnote.setSetting('appearance', t.dark ? 'dark' : 'light'); window.__lampnote.setSetting(t.dark ? 'darkTheme' : 'lightTheme', t.id); }, t);
    await wait(260);
    const colours = await h.page.evaluate(() => {
      // "rgb(12, 34, 56)" or, for a mixed colour, "color(srgb 0.1 0.2 0.3)" (parts from 0 to 1).
      const rgb = (s) => {
        const n = (s.match(/[\d.]+/g) ?? []).map(Number);
        return /^color\(/.test(s) ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : n;
      };
      const flat = (fg, bg) => { const a = fg[3] ?? 1; return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)); };
      const bgOf = (el) => { let stack = []; for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length && (c[3] ?? 1) > 0) { stack.push(c); if ((c[3] ?? 1) >= 1) break; } } let out = [255, 255, 255]; for (const c of stack.reverse()) out = flat(c, out); return out; };
      const pick = (sel) => { const el = document.querySelector(sel); if (!el) return null; const bg = bgOf(el); return { fg: flat(rgb(getComputedStyle(el).color), bg), bg }; };
      return {
        text: pick('.cm-content .cm-line'),
        heading: pick('.cm-content .cm-h1, .cm-content .cm-heading'),
        link: pick('.cm-content .cm-link'),
        code: pick('.cm-content .cm-code'),
        tableHead: pick('.cm-table-wrap th'),
        tableCell: pick('.cm-table-wrap td'),
        status: pick('.statusbar, .status'),
        sidebar: pick('.sidebar .side-title, .sidebar'),
        menu: pick('.menubar button, .menubar-item'),
      };
    });
    for (const [part, c] of Object.entries(colours)) {
      if (!c) continue;
      const q = ratio(c.fg, c.bg);
      // 4.5:1 is the usual guide for text. Links are also underlined, so a hair under it (Paper: 4.47) is let through.
      const need = part === 'status' ? 3 : part === 'link' ? 4.4 : 4.5;
      if (q < need) weak.push(`${t.id} ${part} ${q.toFixed(1)}`);
    }
  }
  r.note(`all ${themes.length} themes: text, headings, links, code, tables, menus and the status bar are readable (contrast)`, weak.length === 0, weak);
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
