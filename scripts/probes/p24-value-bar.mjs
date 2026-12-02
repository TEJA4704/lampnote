// Probe: the value bar above a table, a tree, a sheet of settings and a log. It must show all
// of what is in hand and where it is, show it as the file has it written when asked, store a
// change in the right place, and never change anything by being looked at.
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('the value bar');
const LONG = 'a note that goes on and on, '.repeat(18).trim();
const CSV = `name,city,note\nAnn,Pune,"He said ""hi"", twice"\nBob,Leeds ,plain\nCid,Cork,"${LONG}"\nDee,Agra,"two\nlines"\nEve,Oslo,last\n`;
const LOGLINE = '2026-12-02T09:00:01Z ERROR ' + 'a long message that runs far past the edge of the window '.repeat(12).trim();
const files = {
  't.csv': CSV,
  'd.json': '{\n  "name": "Ann",\n  "list": [1, 2],\n  "deep": { "k": "caf\\u00e9" }\n}\n',
  'x.xml': '<root>\n  <t>Hello &amp; you</t>\n  <!-- a note -->\n</root>\n',
  's.yaml': 'server:\n  host: example.org\n  port: 8080\n  debug: yes\n  password: hunter2\n  motto: "be \\"calm\\""\n',
  'a.log': `2026-12-02T09:00:00Z INFO start\n${LOGLINE}\n2026-12-02T09:00:02Z INFO end\n`,
};
const h = await launch({ files, open: 't.csv', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const eq = (name, got, want) => r.note(name, got === want, got === want ? '' : { got, want });
const bar = () =>
  t.L(() => {
    const b = document.querySelector('.editor-host.active .vb');
    if (!b) return null;
    const q = (s) => b.querySelector(s);
    return {
      hidden: b.hidden || getComputedStyle(b).display === 'none',
      where: q('.vb-where').hidden ? '' : q('.vb-where').textContent,
      value: q('.vb-value').value,
      readOnly: q('.vb-value').readOnly,
      facts: q('.vb-facts').textContent,
      toggle: !q('.vb-toggle').hidden,
      raw: q('.vb-raw').hidden ? null : q('.vb-raw').textContent,
      marks: q('.vb-raw').hidden ? 0 : q('.vb-raw').querySelectorAll('.vb-mark').length,
    };
  });
const inBar = () => t.L(() => { const b = document.querySelector('.editor-host.active .vb-value').getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2 }; });
const press = (sel) => t.L((sel) => document.querySelector('.editor-host.active ' + sel).click(), sel);
try {
  // ---------------- a table
  await t.open('t.csv', '.tv');
  await t.click(await t.cell('Ann'));
  let b = await bar();
  r.note('table: the bar says which row and column, and shows the cell', b.where === 'Row 1 · name' && b.value === 'Ann' && /text · 3 characters/.test(b.facts), b);
  await t.click(await t.cell('a note that goes on', false));
  b = await bar();
  const shownInCell = (await t.cell('a note that goes on', false)) && (await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-c')].find((c) => c.textContent.startsWith('a note that goes on')).textContent.length));
  r.note('…a cell cut short in its column is whole in the bar', b.value === LONG && shownInCell < LONG.length, { bar: b.value.length, cell: shownInCell, whole: LONG.length });
  await t.click(await t.cell('He said "hi", twice'));
  b = await bar();
  r.note('…a quoted cell shows its value, and offers "as written"', b.value === 'He said "hi", twice' && b.toggle, b);
  await press('.vb-toggle');
  await wait(200);
  b = await bar();
  eq('…"as written" shows the cell exactly as the file has it', b.raw, '"He said ""hi"", twice"');
  await t.click(await t.cell('Leeds ', true));
  b = await bar();
  r.note('…and marks a space at the end of a cell, which nobody sees in the table', b.raw === 'Leeds·' && b.marks === 1, b);
  await press('.vb-toggle');
  await wait(200);

  await t.click(await t.cell('Ann'));
  await t.click(await inBar());
  await t.click(await t.cell('Pune'));
  eq('…a click into the bar and away changes nothing', await t.text(), CSV);
  await t.click(await t.cell('Ann'));
  await t.click(await inBar());
  await t.key('Control+a');
  await t.type('Zed');
  await t.key('Enter');
  eq('…typing in the bar and Enter stores it in the cell that was in hand', await t.text(), CSV.replace('Ann,', 'Zed,'));
  r.note('…and the keyboard is back in the table', (await t.focused()).startsWith('div.tv-scroller'), await t.focused());
  await t.click(await t.cell('Bob'));
  await t.click(await inBar());
  await t.type('XX');
  await t.key('Escape');
  eq('…Esc leaves the cell as it was', await t.text(), CSV.replace('Ann,', 'Zed,'));
  await t.click(await t.cell('Bob'));
  await t.click(await inBar());
  await t.key('Control+a');
  await t.type('Rob');
  await t.click(await t.cell('Cork'));
  eq('…typing in the bar and then clicking another cell stores it in the cell it was typed for', await t.text(), CSV.replace('Ann,', 'Zed,').replace('Bob,', 'Rob,'));
  await t.click(await t.cell('Eve'));
  await t.click(await inBar());
  await t.key('Control+a');
  await t.type('Eva');
  await t.key('Control+s');
  await wait(600);
  r.note('…Ctrl+S while typing in the bar saves what was typed', t.bytes('t.csv').includes('Eva,Oslo,last'), t.bytes('t.csv').split('\n').slice(-2)[0]);
  await t.click(await t.cell('two ⏎ lines'));
  b = await bar();
  r.note('…a cell of two lines is shown on one line with a mark, not to be typed over there', b.value === 'two ⏎ lines' && b.readOnly && /2 lines/.test(b.facts), b);
  await t.click(await inBar());
  await t.key('Enter');
  await wait(300);
  r.note('…and Enter opens it in the larger box', (await t.focused()).startsWith('textarea.tv-card-text'), await t.focused());
  await t.key('Escape');
  await press('.vb-where');
  await wait(200);
  await t.type('3');
  await t.key('Enter');
  await wait(300);
  b = await bar();
  r.note('…typing a row number where the bar says "Row" goes to that row', /^Row 3 · /.test(b.where) && (await t.L(() => document.querySelector('.editor-host.active .tv-row.here')?.textContent.includes('Cid'))), b.where);
  await h.run('view.valueBar');
  await wait(200);
  r.note('View → Value bar takes the bar away', (await bar()).hidden === true);
  await h.run('view.valueBar');
  await wait(200);
  r.note('…and brings it back', (await bar()).hidden === false);

  // ---------------- a tree
  await t.open('d.json', '.tree');
  await t.click(await t.center('.tree-val', 'Ann'));
  b = await bar();
  r.note('tree: the bar shows the path and the value', b.where === '$.name' && b.value === 'Ann', b);
  await t.click(await inBar());
  await t.key('Control+a');
  await t.type('Zed');
  await t.key('Enter');
  r.note('…a value typed in the bar is stored, and only that', (await t.text()) === files['d.json'].replace('"Ann"', '"Zed"'), await t.text());
  await t.click(await t.center('.tree-row', 'deep', false));
  b = await bar();
  r.note('…a part that holds others says what it holds and cannot be typed over', /1 key/.test(b.value) && b.readOnly, b);
  await t.click(await t.center('.tree-val', 'café'));
  await press('.vb-toggle');
  await wait(200);
  b = await bar();
  eq('…"as written" shows a value with its escapes', b.raw, '"caf\\u00e9"');
  await press('.vb-toggle');
  await t.open('x.xml', '.tree');
  await t.click(await t.center('.tree-row', 'Hello & you', false));
  b = await bar();
  r.note('XML: the bar shows the text of a short element', b.value === 'Hello & you' && b.where === '/root/t', b);
  await t.click(await inBar());
  await t.key('Home');
  await t.key('Shift+Control+ArrowRight');
  await t.type('Hi ');
  await t.key('Enter');
  eq('…and stores a change with its entity kept', await t.text(), files['x.xml'].replace('Hello &amp; you', 'Hi &amp; you'));

  // ---------------- settings
  await t.open('s.yaml', '.sheet');
  const key = (name) => t.L((name) => { const k = [...document.querySelectorAll('.editor-host.active .sheet-key span')].find((x) => x.textContent === name)?.getBoundingClientRect(); return k ? { x: k.left + k.width / 2, y: k.top + k.height / 2 } : null; }, name);
  await t.click(await key('port'));
  b = await bar();
  r.note('settings: the bar shows the section, the name and the value', b.where === 'server › port' && b.value === '8080' && b.facts === 'number', b);
  await t.click(await inBar());
  await t.key('Control+a');
  await t.type('9090');
  await t.key('Enter');
  eq('…a value typed in the bar is stored, and only that', await t.text(), files['s.yaml'].replace('8080', '9090'));
  await t.click(await key('password'));
  b = await bar();
  r.note('…a secret is not shown in the bar either', !b.value.includes('hunter2') && b.readOnly, b);
  await t.click(await key('motto'));
  await press('.vb-toggle');
  await wait(200);
  b = await bar();
  r.note('…"as written" shows the quotes and escapes of a value', b.raw === '"be \\"calm\\""' && b.value === 'be "calm"', b);
  await press('.vb-toggle');

  // ---------------- a log
  await t.open('a.log', '.lv');
  await t.click(await t.center('.lv-row', 'a long message', false));
  b = await bar();
  r.note('log: a line wider than the window is whole in the bar, with its line number and time', b.value === LOGLINE && /^Line 2 · 2026-12-02T09:00:01Z/.test(b.where) && b.readOnly, { where: b.where, length: [b.value.length, LOGLINE.length] });

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}
process.exit(r.done() ? 1 : 0);
