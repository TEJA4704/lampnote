// Probe: exporting a file that is not Markdown (a table must come out as a table, a log or JSON as
// a listing of its text, never read as Markdown), and editing JSON lines in the table.
import fs from 'node:fs';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('export of other kinds, and JSON lines');
const files = {
  't.csv': 'name,note\nAnn,"*stars* and _lines_ and a|pipe"\nBob,"two\nlines <b>tag</b>"\n',
  'd.json': '{\n  "key": "*value*",\n  "list": [1, 2, 3],\n  "under_score_d": "# not a heading"\n}\n',
  'a.log': '2026-12-02T09:00:00Z INFO first line\n2026-12-02T09:00:01Z ERROR second *line*\n2026-12-02T09:00:02Z INFO third line\n',
  's.yaml': '# comment\nname: Ann\nlist:\n  - one\n  - two\n',
  'n.md': '# Title\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nSome *emphasis*.\n',
  'e.jsonl': '{"a": 1, "b": "x"}\n{"a": 2}\n{"a": 3, "b": "z"}\n',
};
const h = await launch({ files, open: 't.csv', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const eq = (name, got, want) => r.note(name, got === want, got === want ? '' : { got, want });
const exported = async (name) => {
  const out = path.join(h.work, name + '.html');
  await h.app.evaluate((_e, p) => { globalThis.__pick = p; }, out);
  await h.run('share.html');
  for (let i = 0; i < 40 && !fs.existsSync(out); i++) {
    await wait(250);
    // The checks before export may ask to go on.
    await t.L(() => [...document.querySelectorAll('.modal button')].find((b) => /anyway|Export|Continue/i.test(b.textContent))?.click());
  }
  await h.app.evaluate(() => { globalThis.__pick = null; });
  if (!fs.existsSync(out)) return '';
  const html = fs.readFileSync(out, 'utf8');
  return html.slice(html.indexOf('<main'));
};
try {
  // ---------------- a table
  await t.open('t.csv', '.tv');
  let html = await exported('t.csv');
  r.note('a CSV exported as a web page is a table', /<table/.test(html) && /<th[^>]*>name<\/th>/.test(html) && (html.match(/<tr/g) ?? []).length === 3, html.slice(0, 300));
  r.note('…its stars, underscores, pipe and tag are text, not formatting', html.includes('*stars* and _lines_ and a|pipe') && !/<em>|<strong>/.test(html) && html.includes('&lt;b&gt;tag&lt;/b&gt;'), html.slice(0, 500));
  r.note('…and a line break inside a cell is a line break in that cell', /two<br\s*\/?>\s*lines/.test(html));

  // ---------------- JSON, a log, settings: a listing, letter for letter
  for (const [name, sel, needle, lines] of [['d.json', '.tree', '"key": "*value*",', 5], ['a.log', '.lv', 'ERROR second *line*', 3], ['s.yaml', '.sheet', '# comment', 5]]) {
    await t.open(name, sel);
    html = await exported(name);
    const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? '';
    const text = pre.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'");
    r.note(`${name} exported as a web page is a listing of its text, line for line`, text.includes(needle) && text.trim().split('\n').length === lines && !/<em>|<h1/.test(html), { lines: text.trim().split('\n').length, start: text.slice(0, 80) });
  }

  // ---------------- Markdown is exported as before
  await h.open('n.md');
  await wait(400);
  html = await exported('n.md');
  r.note('a Markdown file is exported as before (a heading, a table, emphasis)', /<h1/.test(html) && /<table/.test(html) && /<em>emphasis<\/em>/.test(html), html.slice(0, 200));

  // ---------------- what makes no sense for a table is not offered
  await t.open('t.csv', '.tv');
  const before = await t.L(() => document.querySelectorAll('body > *').length);
  await t.L(() => document.querySelector('.editor-host.active .tv-scroller').focus());
  await h.page.keyboard.press('F5');
  await wait(500);
  r.note('F5 (the slide show) does nothing in a table', (await t.L(() => document.querySelectorAll('body > *').length)) === before && !(await t.L(() => !!document.fullscreenElement)));

  // ---------------- JSON lines in the table
  await t.open('e.jsonl', '.tv');
  eq('JSON lines: the keys are the columns', (await t.header()).join(), 'a,b');
  await t.dbl(await t.cellAt(1, 1));
  await t.type('y');
  await t.key('Enter');
  eq('a key the line did not have is added at its end', await t.text(), '{"a": 1, "b": "x"}\n{"a": 2, "b": "y"}\n{"a": 3, "b": "z"}\n');
  await t.dbl(await t.cellAt(0, 0));
  await t.type('5');
  await t.key('Enter');
  eq('a number stays a number', await t.text(), '{"a": 5, "b": "x"}\n{"a": 2, "b": "y"}\n{"a": 3, "b": "z"}\n');
  await t.dbl(await t.cellAt(0, 1));
  await t.type('he said "hi"');
  await t.key('Enter');
  eq('text with quotes is written as JSON writes it', await t.text(), '{"a": 5, "b": "he said \\"hi\\""}\n{"a": 2, "b": "y"}\n{"a": 3, "b": "z"}\n');
  await t.click(await t.rowNumber(2));
  await t.menu('Remove this row');
  eq('removing the last line keeps the line break that ends the file', await t.text(), '{"a": 5, "b": "he said \\"hi\\""}\n{"a": 2, "b": "y"}\n');
  await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
  await wait(300);
  eq('a new row is an empty object on a line of its own', await t.text(), '{"a": 5, "b": "he said \\"hi\\""}\n{"a": 2, "b": "y"}\n{}\n');

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}
process.exit(r.done() ? 1 : 0);
