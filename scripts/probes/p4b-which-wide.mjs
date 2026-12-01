// Probe: which single piece makes the page wider than the window?
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('each wide piece on its own');
const cols = 24;
const longWord = 'Supercalifragilistic'.repeat(30);
const longUrl = 'https://example.com/' + 'very-long-path-segment/'.repeat(30);
const pieces = {
  heading: '# ' + 'A very long heading that should wrap instead of running off the page '.repeat(3),
  longword: longWord,
  links: `A link: <${longUrl}> and [named](${longUrl}).`,
  widetable: ['| ' + Array.from({ length: cols }, (_, i) => `Column number ${i + 1}`).join(' | ') + ' |', '| ' + Array(cols).fill('---').join(' | ') + ' |', '| ' + Array.from({ length: cols }, (_, i) => `value ${i + 1} here`).join(' | ') + ' |'].join('\n'),
  code: '```js\nconst line = "' + 'x'.repeat(600) + '";\n```',
  inlinecode: '`' + 'inline-code-that-is-long-'.repeat(20) + '`',
  nested: Array.from({ length: 10 }, (_, i) => '  '.repeat(i) + `- nested level ${i + 1} with some words to wrap around when it gets narrow`).join('\n'),
  quotes: '> one\n> > two\n> > > three\n> > > > four\n> > > > > five with a line of text long enough to wrap when the window is narrow',
  math: '$$\nx = ' + Array.from({ length: 40 }, (_, i) => `a_{${i}}`).join(' + ') + '\n$$',
  tablelongword: `| a | b |\n| --- | --- |\n| ${longWord} | short |`,
  task: '- [ ] ' + 'task text that is long '.repeat(15),
  footnote: 'Text with a footnote.[^1]\n\n[^1]: ' + 'The footnote text. '.repeat(20),
  html: '<div style="width:3000px;background:#ccc">wide html block</div>',
  image: '![big](data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%224000%22%20height%3D%22300%22%3E%3Crect%20width%3D%224000%22%20height%3D%22300%22%20fill%3D%22%2388c%22/%3E%3C/svg%3E)',
  mermaid: '```mermaid\ngraph LR\n' + Array.from({ length: 30 }, (_, i) => `N${i}[Step number ${i}] --> N${i + 1}[Step number ${i + 1}]`).join('\n') + '\n```',
};
const files = Object.fromEntries(Object.entries(pieces).map(([k, v]) => [`${k}.md`, `Start.\n\n${v}\n\nEnd.\n`]));
const h = await launch({ files, open: 'heading.md', scale: 1.25, settings: { textWidth: 'full' } });
try {
  for (const size of [[1536, 900], [640, 520]]) {
    await h.app.evaluate(({ BrowserWindow }, [w, hh]) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setSize(w, hh); }, size);
    await wait(500);
    for (const mode of ['live', 'read']) {
      const bad = [];
      for (const k of Object.keys(pieces)) {
        await h.open(`${k}.md`);
        await h.run('view.mode', mode);
        await wait(k === 'mermaid' || k === 'math' ? 1500 : 350);
        const o = await h.page.evaluate(() => {
          const v = window.__lampnote.active().view;
          const sc = v.scrollDOM;
          const area = sc.getBoundingClientRect();
          let widest = null;
          for (const el of v.contentDOM.querySelectorAll('*')) {
            const b = el.getBoundingClientRect();
            const hidden = (() => { for (let p = el.parentElement; p && p !== v.contentDOM; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX)) return true; } return false; })();
            if (!hidden && b.right > area.right + 2 && (!widest || b.right > widest.right)) widest = { right: b.right, what: (el.tagName + '.' + (el.className?.baseVal ?? el.className)).slice(0, 50) };
          }
          return { scrolls: sc.scrollWidth - sc.clientWidth, widest: widest && `${widest.what} +${Math.round(widest.right - area.right)}` };
        });
        if (o.scrolls > 1 || o.widest) bad.push(`${k}: page scrolls ${o.scrolls}px; ${o.widest ?? ''}`);
      }
      r.note(`${size[0]} px window, ${mode === 'live' ? 'writing' : 'reading'} view: each of ${Object.keys(pieces).length} wide pieces stays inside the page`, bad.length === 0, bad);
    }
  }
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
