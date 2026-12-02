// Probe: changing values in the tree (JSON, XML), the settings sheet (YAML, INI, TOML, .env) and
// a log's folded entries, with the mouse and the keyboard. Each change must touch only the
// characters of that value, and looking at a value must never change it.
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('trees, settings and logs');
const JSON_TEXT = '{\r\n  // who\r\n  "name": "Ann",\r\n  "note": "line1\\r\\nline2",\r\n  "count": 3,\r\n  "tags": ["a", "b", "c"],\r\n  "deep": { "x": 1 }\r\n}\r\n';
const XML_TEXT = '<root>\n  <p>\n    Hello &nbsp; world &amp; more\n  </p>\n  <t>Hello</t>\n  <item id="a1" name=\'it\'/>\n</root>\n';
const YAML_TEXT = '# comment\nname: Ann\nmsg: \'it\'\'s here\'\nesc: "caf\\u00e9 \\"q\\""\nmulti: "line1\\nline2"\ndebug: yes\nport: 8080  # the port\n';
const INI_TEXT = '[paths]\r\nhome = "C:\\temp\\new"\r\ncmd = "C:\\x.exe" --flag\r\n';
const LOG_TEXT = ['2026-12-02T09:00:00Z INFO start', '2026-12-02T09:00:01Z ERROR failed', '  at one()', '  at two()', '2026-12-02T09:00:02Z INFO after', '2026-12-02T09:00:03Z WARN slow', '2026-12-02T09:00:04Z INFO end'].join('\n') + '\n';
const files = {
  'cfg.json': Buffer.from(JSON_TEXT, 'utf8'),
  'keys.json': '{"a": 1, "b": [10, 20, 30], "c": "x"}\n',
  'doc.xml': XML_TEXT,
  's.yaml': YAML_TEXT,
  's.ini': Buffer.from(INI_TEXT, 'utf8'),
  's.toml': "title = 'it'\ncount = 3\n",
  '.env': 'KEY=abc\nOTHER=1\n',
  'app.log': LOG_TEXT,
};
const h = await launch({ files, open: 'cfg.json', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const eq = (name, got, want) => r.note(name, got === want, got === want ? '' : { got, want });
const lf = (s) => s.replace(/\r\n/g, '\n');
const treeRow = (text) => t.center('.tree-row', text, false);
const treeVal = (text) => t.center('.tree-val', text, false);
const sheetVal = (key) =>
  t.L((key) => {
    const row = [...document.querySelectorAll('.editor-host.active .sheet-row')].find((x) => x.querySelector('.sheet-key span')?.textContent === key);
    const v = row?.querySelector('.sheet-val');
    if (!v) return null;
    const b = v.getBoundingClientRect();
    return { x: b.left + Math.min(40, b.width / 2), y: b.top + b.height / 2, text: v.textContent };
  }, key);
try {
  // ---------------- JSON
  await t.open('cfg.json', '.tree');
  await t.dblFast(await treeVal('Ann'));
  await wait(150);
  r.note('a double-click made within one screen frame still opens the value for typing', (await t.focused()).startsWith('input.tree-edit'), await t.focused());
  await t.key('Escape');
  await t.dbl(await treeVal('line1'));
  r.note('a value with line breaks opens in a box of several lines', (await t.focused()).startsWith('textarea'), await t.focused());
  await t.click(await treeRow('count'));
  await wait(200);
  eq('looking at a value with Windows line ends in it, then clicking away, changes nothing', await t.text(), lf(JSON_TEXT));
  await t.dbl(await treeVal('line1'));
  await t.key('Control+End');
  await t.type('!');
  await t.key('Control+Enter');
  eq('…and typing at its end keeps its line ends as they were written', await t.text(), lf(JSON_TEXT).replace('line1\\r\\nline2', 'line1\\r\\nline2!'));
  await t.dbl(await treeVal('Ann'));
  await t.type('Zed');
  await t.key('Enter');
  eq('one value changed: comments, spacing and the rest stay', await t.text(), lf(JSON_TEXT).replace('line1\\r\\nline2', 'line1\\r\\nline2!').replace('"Ann"', '"Zed"'));
  eq('…and on disk the file keeps its Windows line ends', await t.saved('cfg.json'), JSON_TEXT.replace('line1\\r\\nline2', 'line1\\r\\nline2!').replace('"Ann"', '"Zed"'));

  await t.open('keys.json', '.tree');
  await t.dbl(await treeVal('x'));
  await t.type('y');
  await t.key('Enter');
  await t.L(() => document.querySelector('.editor-host.active .tree-scroller').focus());
  await t.key('Control+z');
  eq('Ctrl+Z in the tree takes a change back', await t.text(), '{"a": 1, "b": [10, 20, 30], "c": "x"}\n');
  await t.key('Control+Shift+z');
  eq('Ctrl+Shift+Z brings it again', await t.text(), '{"a": 1, "b": [10, 20, 30], "c": "y"}\n');
  await t.click(await treeVal('30'));
  await t.key('Delete');
  eq('Delete removes the last item with the comma before it', await t.text(), '{"a": 1, "b": [10, 20], "c": "y"}\n');
  r.note('…and says so, with the way back', (await t.toasts()).some((x) => /Ctrl\+Z/.test(x)), await t.toasts());
  await t.click(await treeVal('10'));
  await t.key('Delete');
  eq('…and the first item with the comma after it', await t.text(), '{"a": 1, "b": [20], "c": "y"}\n');
  await t.dbl(await t.center('.tree-key', 'a'));
  await t.type('alpha');
  await t.key('Enter');
  eq('renaming a key rewrites the key only', await t.text(), '{"alpha": 1, "b": [20], "c": "y"}\n');
  await t.dbl(await treeVal('y'));
  await t.type('saved while typing');
  await t.key('Control+s');
  await wait(600);
  eq('Ctrl+S while typing in a value saves what was typed', t.bytes('keys.json'), '{"alpha": 1, "b": [20], "c": "saved while typing"}\n');

  // ---------------- XML
  await t.open('doc.xml', '.tree');
  await t.dbl(await treeRow('Hello \u0026nbsp; world'));
  await wait(200);
  const boxHas = await t.L(() => document.activeElement?.value ?? null);
  await t.key('Home');
  await t.key('Shift+Control+ArrowRight');
  await t.type('Howdy ');
  await t.key('Enter');
  eq('XML: changing words keeps the line breaks and indenting around them, and an entity the reader does not know', await t.text(), XML_TEXT.replace('Hello &nbsp;', 'Howdy &nbsp;'));
  r.note('info: the box showed', null, boxHas);
  await t.dbl(await treeRow('Hello'));
  await t.type('Jello');
  await t.key('Enter');
  await wait(300);
  eq('XML: a short element\u2019s text changed', await t.text(), XML_TEXT.replace('Hello &nbsp;', 'Howdy &nbsp;').replace('<t>Hello</t>', '<t>Jello</t>'));
  r.note('…and the row shows the new text (same length as the old)', !!(await treeRow('Jello')) && !(await t.center('.tree-val', 'Hello', true)), await t.L(() => [...document.querySelectorAll('.editor-host.active .tree-row')].map((x) => x.textContent).join(' | ')));
  await t.click(await treeRow('item'), { button: 'right' });
  await t.menu('Change name');
  await wait(300);
  await t.key('Control+a');
  await t.type("it's <b>");
  await t.key('Enter');
  await wait(300);
  eq('XML: an attribute in single quotes takes a quote and a bracket safely', await t.text(), XML_TEXT.replace('Hello &nbsp;', 'Howdy &nbsp;').replace('<t>Hello</t>', '<t>Jello</t>').replace("name='it'", "name='it&apos;s &lt;b>'"));

  // ---------------- YAML
  await t.open('s.yaml', '.sheet');
  const shownMsg = (await sheetVal('msg'))?.text;
  eq('YAML: a doubled quote inside single quotes shows as one', shownMsg, "it's here");
  await t.dbl(await sheetVal('msg'));
  await t.key('End');
  await t.type('!');
  await t.key('Enter');
  eq('…and is written doubled again, the whole value', await t.text(), YAML_TEXT.replace("'it''s here'", "'it''s here!'"));
  await t.dbl(await sheetVal('multi'));
  await t.click(await sheetVal('name'));
  eq('YAML: looking at a value with a line break in it changes nothing', await t.text(), YAML_TEXT.replace("'it''s here'", "'it''s here!'"));
  await t.dbl(await sheetVal('esc'));
  await t.click(await sheetVal('name'));
  eq('YAML: looking at a value with \\u escapes changes nothing', await t.text(), YAML_TEXT.replace("'it''s here'", "'it''s here!'"));
  await t.dbl(await sheetVal('esc'));
  await t.key('End');
  await t.type('!');
  await t.key('Enter');
  eq('…and typing at its end keeps its escapes as written', await t.text(), YAML_TEXT.replace("'it''s here'", "'it''s here!'").replace('\\"q\\""', '\\"q\\"!"'));
  await t.dbl(await sheetVal('port'));
  await t.type('9090');
  await t.key('Enter');
  r.note('YAML: a number changed, the comment after it stays', (await t.text()).includes('port: 9090  # the port'), (await t.text()).split('\n')[6]);
  // The keyboard alone: down to "debug", the space bar flips the switch.
  await t.L(() => document.querySelector('.editor-host.active .sheet').focus());
  await t.key('Home');
  for (let i = 0; i < 12; i++) {
    const here = await t.L(() => document.querySelector('.editor-host.active .sheet-row.here .sheet-key span')?.textContent ?? '');
    if (here === 'debug') break;
    await t.key('ArrowDown');
  }
  await t.key(' ');
  r.note('the keyboard alone: arrows reach a setting and the space bar flips its switch', (await t.text()).includes('debug: no'), (await t.text()).split('\n')[5]);
  await t.key('ArrowUp', 4);
  await t.key('Enter');
  r.note('…and Enter opens a setting for typing', (await t.focused()).startsWith('input.sheet-edit'), await t.focused());
  await t.type('Bea');
  await t.key('Control+s');
  await wait(600);
  r.note('Ctrl+S while typing in a setting saves what was typed', t.bytes('s.yaml').includes('name: Bea'), t.bytes('s.yaml').split('\n')[1]);

  // ---------------- INI, TOML, .env
  await t.open('s.ini', '.sheet');
  eq('INI: a Windows path in quotes is shown as it is written (no tab, no line break)', (await sheetVal('home'))?.text, 'C:\\temp\\new');
  eq('INI: words after a closing quote belong to the value', (await sheetVal('cmd'))?.text, '"C:\\x.exe" --flag');
  await t.dbl(await sheetVal('home'));
  await t.key('End');
  await t.key('Backspace', 3);
  await t.type('old');
  await t.key('Enter');
  eq('INI: changing it keeps the backslashes single and the line ends', await t.saved('s.ini'), INI_TEXT.replace('new', 'old'));
  await t.open('s.toml', '.sheet');
  await t.dbl(await sheetVal('title'));
  await t.type("it's");
  await t.key('Enter');
  eq('TOML: a value that gains a single quote moves to double quotes', await t.text(), 'title = "it\'s"\ncount = 3\n');
  await t.open('.env', '.sheet');
  await t.dbl(await sheetVal('KEY'));
  await t.type('a b');
  await t.key('Enter');
  eq('.env: a value with a space is written in quotes', await t.text(), 'KEY="a b"\nOTHER=1\n');

  // ---------------- a log: folded lines, then a filter
  await t.open('app.log', '.lv');
  const rows = () => t.L(() => [...document.querySelectorAll('.editor-host.active .lv-row')].filter((x) => !x.hidden).map((x) => x.querySelector('.lv-msg')?.textContent ?? ''));
  const before = await rows();
  await t.click(await t.center('.lv-badge.more', null));
  eq('opening an entry shows its two lines', (await rows()).length, before.length + 2);
  const info = await t.center('.lv-btn.lv-info', null);
  await t.click(info);
  await t.click(info);
  eq('…hiding and showing a level keeps them there', (await rows()).join('|'), ['start', 'failed', '  at one()', '  at two()', 'after', 'slow', 'end'].join('|'));
  await t.click(await t.center('.lv-badge.more', null));
  eq('…and "hide" takes away those two lines only', (await rows()).join('|'), before.join('|'));

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}
process.exit(r.done() ? 1 : 0);
