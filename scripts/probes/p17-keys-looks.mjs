// Probe: the keyboard and the menus in every view that is not Markdown, and what the eye sees
// there: every piece of text against its background, in all themes.
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('keys, menus and looks in the other views');
const LOG = Array.from({ length: 60 }, (_, i) => `2026-12-02T09:${String(i).padStart(2, '0')}:00Z ${['INFO', 'WARN', 'ERROR', 'DEBUG'][i % 4]} request ${i} took a rather long time and wrote a rather long line about it, longer than the window is wide, so that wrapping has something to wrap around`).join('\n') + '\n  at one()\n  at two()\n';
const files = {
  't.csv': 'name,city,score,joined,ok\n' + Array.from({ length: 80 }, (_, i) => `Name ${i},${['Pune', 'Leeds', 'Cork'][i % 3]},${i * 7},2026-01-${String((i % 28) + 1).padStart(2, '0')},${i % 2 ? 'yes' : 'no'}`).join('\n') + '\n',
  'd.json': JSON.stringify({ name: 'Ann', count: 3, on: true, nothing: null, list: [1, 2, 3], deep: { a: 'x', b: { c: 'y' } } }, null, 2) + '\n',
  's.yaml': '# The server\nserver:\n  host: example.org\n  port: 8080\n  debug: yes\n  password: hunter2\n# Paths\npaths:\n  home: /srv/app\n  empty:\n',
  'a.log': LOG,
  'page.html': '<html><head><title>A page</title></head><body><h1>Heading one</h1><p>Some words with a <a href="https://example.org">link</a> and <code>code</code>.</p><h2>Second</h2><p>More words here.</p><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table></body></html>\n',
  'c.diff': 'diff --git a/x.txt b/x.txt\n--- a/x.txt\n+++ b/x.txt\n@@ -1,4 +1,4 @@ section\n same line\n-old line\n+new line\n another\n-gone\n+added one\n+added two\n',
  'pic.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#48a"/><text x="10" y="40" fill="#fff">Hello</text></svg>\n',
  'x.xml': '<root><item id="1">One</item><item id="2">Two</item><group><leaf>deep</leaf></group></root>\n',
};
const h = await launch({ files, open: 't.csv', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const VIEWS = [
  ['t.csv', '.tv-scroller'],
  ['d.json', '.tree-scroller'],
  ['x.xml', '.tree-scroller'],
  ['s.yaml', '.sheet'],
  ['a.log', '.lv-scroller'],
  ['page.html', '.page-scroller'],
  ['c.diff', '.diff-scroller'],
  ['pic.svg', '.svg-scroller'],
];
// A place to click in the view that is not a button (in the settings sheet: a setting's name).
const body = (sel) => t.L((sel) => { const b = document.querySelector('.editor-host.active ' + (sel === '.sheet' ? '.sheet-key' : sel))?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + Math.min(b.height / 2, 200) } : null; }, sel);
// What holds the keyboard, and whether a person could see it.
const focus = () =>
  t.L(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return { what: 'nothing', visible: false, inHost: false, typing: false };
    const b = a.getBoundingClientRect();
    return { what: `${a.tagName.toLowerCase()}.${String(a.className).split(' ')[0]}`, visible: b.width > 0 && b.height > 0 && getComputedStyle(a).visibility !== 'hidden', inHost: !!a.closest('.editor-host.active'), typing: a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable };
  });
try {
  // ---------------- the keyboard in each view
  for (const [name, sel] of VIEWS) {
    await t.open(name, sel);
    await t.click(await body(sel));
    let f = await focus();
    r.note(`${name}: a click in the view gives it the keyboard`, f.inHost && f.visible, f);
    await t.clearToasts();
    await t.key('Control+f');
    f = await focus();
    // A picture has no text of its own to search: it says so, and where the search is.
    const said = name === 'pic.svg' && (await t.toasts()).some((x) => /Source view/.test(x));
    r.note(`${name}: Ctrl+F puts the keyboard in a box to search or filter that can be seen${name === 'pic.svg' ? ' (a picture says where the search is)' : ''}`, (f.typing && f.visible) || said, f);
    await t.key('Escape');
    await wait(150);
    f = await focus();
    r.note(`${name}: Escape leaves that box and the keyboard stays in the view`, !f.typing && f.inHost, f);
    await t.click(await body(sel));
    await t.clearToasts();
    await h.run('edit.find');
    await wait(250);
    f = await focus();
    r.note(`${name}: Edit → Find does the same`, (f.typing && f.visible) || (name === 'pic.svg' && (await t.toasts()).some((x) => /Source view/.test(x))), f);
    await t.key('Escape');
    await t.click(await body(sel));
    await t.key('Control+a');
    const sel2 = await t.L(() => {
      const s = getSelection();
      if (!s || s.isCollapsed) return { chars: 0, outside: false };
      const host = document.querySelector('.editor-host.active');
      const rg = s.getRangeAt(0);
      return { chars: s.toString().length, outside: !host.contains(rg.startContainer) || !host.contains(rg.endContainer) };
    });
    r.note(`${name}: Ctrl+A does not select the menus and the sidebar`, !sel2.outside, sel2);
    await t.L(() => getSelection()?.removeAllRanges());
    // Tab and Shift+Tab from the view must never put the keyboard into the text editor hidden under it.
    const before = await t.text();
    await t.click(await body(sel));
    await t.key('Control+f');
    let hidden = '';
    for (const k of ['Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
      await h.page.keyboard.press(k);
      const inEditor = await t.L(() => !!document.activeElement?.closest('.editor-host.show-rich > .cm-editor'));
      if (inEditor) { hidden = k; break; }
    }
    if (hidden) await t.type('zzz');
    r.note(`${name}: Tab and Shift+Tab never reach the text editor hidden under the view`, !hidden && (await t.text()) === before, hidden ? `reached with ${hidden}; text changed: ${(await t.text()) !== before}` : '');
    if ((await t.text()) !== before) await h.run('edit.undo');
    await t.key('Escape');
  }
  // A click on a switch in the settings sheet: the keyboard must not be left nowhere.
  await t.open('s.yaml', '.sheet');
  await t.click(await t.center('.sheet-switch', null));
  let f0 = await focus();
  r.note('s.yaml: after a click on a switch the keyboard is still in the sheet', f0.inHost && f0.visible, f0);
  await t.key('Control+f');
  f0 = await focus();
  r.note('…and Ctrl+F works from there', f0.typing && f0.visible, f0);
  await t.key('Escape');
  await h.run('edit.undo');
  // Find in a web page: the matches, and the way through them.
  await t.open('page.html', '.page-scroller');
  await t.click(await body('.page-scroller'));
  await t.key('Control+f');
  await t.type('words');
  await wait(350);
  const found = await t.L(() => ({ count: document.querySelector('.editor-host.active .find-count')?.textContent, lit: CSS.highlights?.get('find-all')?.size ?? 0 }));
  r.note('page.html: Find lights every match and counts them', found.lit === 2 && /1 of 2/.test(found.count ?? ''), found);
  await t.key('Enter');
  r.note('…and Enter goes to the next', /2 of 2/.test(await t.L(() => document.querySelector('.editor-host.active .find-count')?.textContent ?? '')));
  await t.key('Escape');
  r.note('…and Escape puts the lights out', (await t.L(() => CSS.highlights?.get('find-all')?.size ?? 0)) === 0);

  // ---------------- Source and back
  await t.open('t.csv', '.tv-scroller');
  await t.click(await body('.tv-scroller'));
  await t.key('Control+/');
  await wait(300);
  let f = await focus();
  r.note('Ctrl+/ shows the source with the keyboard in the text', f.what.startsWith('div.cm-content') && f.visible, f);
  await t.key('Control+Home');
  await t.type('x');
  await t.key('Control+/');
  await wait(300);
  f = await focus();
  r.note('…and back in the table the keyboard is in the table', f.what.startsWith('div.tv-scroller'), f);
  r.note('…which shows what was typed in the source', (await t.header())[0] === 'xname', await t.header());
  await h.run('edit.undo');
  await wait(250);
  r.note('Edit → Undo works from the table', (await t.header())[0] === 'name', await t.header());
  await h.run('edit.redo');
  await wait(250);
  r.note('Edit → Redo too', (await t.header())[0] === 'xname', await t.header());
  await h.run('edit.undo');

  // ---------------- a log with long lines: wrapping must not draw lines over each other
  await t.open('a.log', '.lv-scroller');
  await t.L(() => document.querySelector('.editor-host.active [title="Wrap long lines"]').click());
  await wait(400);
  const overlap = await t.L(() => {
    const rows = [...document.querySelectorAll('.editor-host.active .lv-row')].filter((x) => !x.hidden).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    let worst = 0;
    for (let i = 0; i + 1 < rows.length; i++) {
      const msg = rows[i].querySelector('.lv-msg');
      if (!msg) continue;
      worst = Math.max(worst, msg.getBoundingClientRect().bottom - rows[i + 1].getBoundingClientRect().top);
    }
    const cut = rows.filter((x) => { const m = x.querySelector('.lv-msg'); return m && m.scrollWidth > m.clientWidth + 2; }).length;
    return { worst: Math.round(worst), rows: rows.length, cut };
  });
  r.note('with "wrap long lines" on, no line is drawn over the next one', overlap.worst <= 2, overlap);
  await t.L(() => document.querySelector('.editor-host.active [title="Wrap long lines"]').click());

  // ---------------- a narrow window: nothing in a view's bar is pushed out of sight
  await h.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(820, 620); });
  await wait(700);
  for (const [name, sel] of VIEWS) {
    await t.open(name, sel);
    const bar = await t.L(() => {
      const b = document.querySelector('.editor-host.active .tv-bar');
      if (!b) return null;
      const box = b.getBoundingClientRect();
      const out = [...b.querySelectorAll('button, input, select')].filter((x) => !x.hidden && x.getBoundingClientRect().width > 0).filter((x) => { const q = x.getBoundingClientRect(); return q.right > box.right + 1 || q.left < box.left - 1 || q.bottom > box.bottom + 3; });
      return { out: out.map((x) => x.title || x.textContent.trim() || x.className), w: Math.round(box.width) };
    });
    r.note(`${name}: in a narrow window every control of its bar is still in sight`, !bar || bar.out.length === 0, bar);
  }
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  await wait(700);

  // ---------------- what the eye sees: every piece of text against its background, in every theme
  const themes = await t.L(() => window.__lampnote.themes.map((x) => x.id));
  const worstByTheme = {};
  const seenBg = new Map();
  for (const theme of themes) {
    await t.L((id) => window.__lampnote.run('theme.' + id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase())), theme);
    await wait(250);
    seenBg.set(await t.L(() => getComputedStyle(document.querySelector('.app')).getPropertyValue('--bg').trim()), theme);
    for (const [name, sel] of VIEWS) {
      await t.open(name, sel);
      // A row in hand, so the "here" colours are looked at too.
      const first = await t.L(() => { const x = document.querySelector('.editor-host.active .tv-c, .editor-host.active .tree-row, .editor-host.active .sheet-row, .editor-host.active .lv-row'); const b = x?.getBoundingClientRect(); return b ? { x: b.left + 20, y: b.top + b.height / 2 } : null; });
      if (first) await t.click(first);
      const low = await t.L(() => {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 1;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        const px = () => [...cx.getImageData(0, 0, 1, 1).data];
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const host = document.querySelector('.editor-host.active .rich-host');
        const seen = new Map();
        const all = host.querySelectorAll('*');
        for (const el of all) {
          if (el.closest('svg') || el.closest('.svg-frame')) continue;
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (!own) continue;
          const b = el.getBoundingClientRect();
          if (!b.width || !b.height || el.closest('[hidden]')) continue;
          const st = getComputedStyle(el);
          if (st.visibility === 'hidden' || +st.opacity === 0) continue;
          // The background as it ends up: every layer behind the text, from the window inwards.
          const chain = [];
          let op = 1;
          for (let x = el; x; x = x.parentElement) { chain.unshift(getComputedStyle(x).backgroundColor); op *= +getComputedStyle(x).opacity; }
          cx.globalAlpha = 1;
          cx.fillStyle = '#fff';
          cx.fillRect(0, 0, 1, 1);
          for (const c of chain) { cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); }
          const bg = px();
          cx.globalAlpha = op;
          cx.fillStyle = st.color;
          cx.fillRect(0, 0, 1, 1);
          const fg = px();
          const a = lum(fg), c = lum(bg);
          const ratio = (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05);
          const key = `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join('.')}${el.closest('.here') ? ' (in the row in hand)' : ''}`;
          if (!seen.has(key) || seen.get(key).ratio > ratio) seen.set(key, { ratio: Math.round(ratio * 100) / 100, text: el.textContent.trim().slice(0, 24) });
        }
        return [...seen.entries()].filter(([, v]) => v.ratio < 3).map(([k, v]) => `${k} ${v.ratio} “${v.text}”`);
      });
      if (low.length) (worstByTheme[theme] ??= []).push(...low.map((x) => `${name}: ${x}`));
    }
  }
  r.note('the themes were really switched (many different backgrounds were measured)', seenBg.size >= 10, seenBg.size);
  const bad = Object.entries(worstByTheme);
  r.note(`in all ${themes.length} themes, every piece of text in these views stands out from its background (3 to 1 or better)`, bad.length === 0, bad.length ? '\n' + bad.map(([th, list]) => `   ${th}: ${[...new Set(list)].slice(0, 12).join('; ')}`).join('\n') : '');

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}
process.exit(r.done() ? 1 : 0);
