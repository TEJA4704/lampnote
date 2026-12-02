// Probe: editing a table (CSV) with the mouse and the keyboard. Each check edits through the
// table the way a person does and compares the file's text, character for character.
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('table edits');
const BASE = 'name,city\nAnn,Pune\nBob,Leeds\nCid,Cork\n';
const files = {
  'away.csv': BASE,
  'last.csv': BASE,
  'nolast.csv': 'a,b\n1,2\n3,4',
  'undo.csv': BASE,
  'crlf.csv': Buffer.from('﻿name,city\r\nAnn,Pune\r\nBob,"Leeds, UK"\r\nCid,Cork\r\n', 'utf8'),
  'quote.csv': BASE,
  'pandas.csv': ',a,b\n0,1,2\n1,3,4\n',
  'sort.csv': 'name,city\nAnn,Pune\nBob,Leeds\nCid,Cork\nDee,Agra\n',
  'save.csv': BASE,
  'keys.csv': BASE,
  'rename.csv': BASE,
  'addrow.csv': 'a,b\n1,2',
  'empty.csv': '',
  'headonly.csv': 'name,city',
  'one.csv': 'name\nAnn\nBob\n',
  'semi.csv': 'name;city\nAnn;Pune\nBob;Leeds\n',
  'tabs.tsv': 'name\tcity\nAnn\tPune\nBob\tLeeds\n',
  'years.csv': 'region,2019,2020\nNorth,5,7\nSouth,3,4\n',
  'lf-in-crlf.csv': Buffer.from('id,note\r\n1,"two\r\nlines"\r\n2,plain\r\n', 'utf8'),
};
const h = await launch({ files, open: 'away.csv', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
const eq = (name, got, want) => r.note(name, got === want, got === want ? '' : { got, want });
try {
  // ---- 1. clicking another cell while one is being edited
  await t.open('away.csv');
  await t.dbl(await t.cell('Ann'));
  await t.type('Zed');
  await t.click(await t.cell('Leeds'));
  await wait(250);
  eq('clicking another cell while typing in one stores the typing in the cell it was typed in', await t.text(), 'name,city\nZed,Pune\nBob,Leeds\nCid,Cork\n');

  // ---- 2. removing the last row keeps the file's last line break
  await t.open('last.csv');
  await t.click(await t.rowNumber(2));
  await t.menu('Remove this row');
  eq('removing the last row leaves the line break that ends the file', await t.text(), 'name,city\nAnn,Pune\nBob,Leeds\n');
  await t.open('nolast.csv');
  await t.click(await t.rowNumber(1));
  await t.menu('Remove this row');
  eq('…and in a file that ends without one, none is added', await t.text(), 'a,b\n1,2');
  await t.click(await t.rowNumber(0));
  await t.menu('Remove this row');
  eq('…and removing the only row left keeps the header as it was', await t.text(), 'a,b');

  // ---- 3. undo and redo from the keyboard
  await t.open('undo.csv');
  await t.dbl(await t.cell('Bob'));
  await t.type('Bea');
  await t.key('Enter');
  eq('Enter stores the cell', await t.text(), 'name,city\nAnn,Pune\nBea,Leeds\nCid,Cork\n');
  await t.key('Control+z');
  eq('Ctrl+Z in the table takes it back', await t.text(), BASE);
  await t.key('Control+Shift+z');
  eq('Ctrl+Shift+Z brings it again', await t.text(), 'name,city\nAnn,Pune\nBea,Leeds\nCid,Cork\n');
  await t.key('Control+z');
  await t.key('Control+y');
  eq('Ctrl+Y brings it again too', await t.text(), 'name,city\nAnn,Pune\nBea,Leeds\nCid,Cork\n');

  // ---- 4. a file with a byte-order mark and Windows line ends
  await t.open('crlf.csv');
  await t.dbl(await t.cell('Pune'));
  await t.type('Goa');
  await t.key('Enter');
  eq('BOM and CRLF: one cell changed, every other byte as it was', await t.saved('crlf.csv'), Buffer.from('﻿name,city\r\nAnn,Goa\r\nBob,"Leeds, UK"\r\nCid,Cork\r\n', 'utf8').toString('latin1'));
  await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
  await wait(300);
  eq('…a new row at the end is written with the same line ends', await t.saved('crlf.csv'), Buffer.from('﻿name,city\r\nAnn,Goa\r\nBob,"Leeds, UK"\r\nCid,Cork\r\n,\r\n', 'utf8').toString('latin1'));
  await t.open('lf-in-crlf.csv', '.tv');
  await t.dbl(await t.cell('plain'));
  await t.type('simple');
  await t.key('Enter');
  eq('…and a line break inside a quoted cell stays as the file has it', await t.saved('lf-in-crlf.csv'), Buffer.from('id,note\r\n1,"two\r\nlines"\r\n2,simple\r\n', 'utf8').toString('latin1'));

  // ---- 5. values that need quotes
  await t.open('quote.csv');
  await t.dbl(await t.cell('Pune'));
  await t.type('He said "hi", ok');
  await t.key('Enter');
  eq('a value with a comma and quotes is written in quotes, its quotes doubled', await t.text(), 'name,city\nAnn,"He said ""hi"", ok"\nBob,Leeds\nCid,Cork\n');
  r.note('…and reads back as typed', !!(await t.cell('He said "hi", ok')));

  // ---- 6. a header row with an empty name (pandas writes these)
  await t.open('pandas.csv');
  r.note('a first row with one empty name is still the header', /^2 rows/.test(await t.status()), await t.status());
  await t.open('years.csv');
  r.note('info: a header made of years is taken for data (no way to say otherwise?)', null, `${await t.status()} · header ${JSON.stringify(await t.header())}`);

  // ---- 7. sorted and filtered: the edit lands in the row that was edited
  await t.open('sort.csv');
  await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-h')].find((x) => x.textContent.includes('city')).click());
  await wait(250);
  await t.menu('A to Z');
  const first = (await t.grid())[0];
  eq('sorting by city puts Agra first', first?.join(','), 'Dee,Agra');
  await t.dbl(await t.cellAt(0, 0));
  await t.type('Dan');
  await t.key('Enter');
  eq('editing the first shown row changes that row of the file, not the first row of the file', await t.text(), 'name,city\nAnn,Pune\nBob,Leeds\nCid,Cork\nDan,Agra\n');
  await t.click(await t.center('.tv-filter', null));
  await t.type('Leeds');
  await wait(500);
  eq('a filter shows the one row with it', (await t.grid()).map((x) => x.join(',')).join('|'), 'Bob,Leeds');
  await t.dbl(await t.cellAt(0, 0));
  await t.type('Rob');
  await t.key('Enter');
  eq('editing a filtered row changes that row', await t.text(), 'name,city\nAnn,Pune\nRob,Leeds\nCid,Cork\nDan,Agra\n');

  // ---- 8. Ctrl+S while typing in a cell
  await t.open('save.csv');
  await t.dbl(await t.cell('Cork'));
  await t.type('Oslo');
  await t.key('Control+s');
  await wait(600);
  eq('Ctrl+S while typing in a cell saves what was typed', t.bytes('save.csv'), 'name,city\nAnn,Pune\nBob,Leeds\nCid,Oslo\n');

  // ---- 9. the keys
  await t.open('keys.csv');
  await t.click(await t.cell('Ann'));
  await t.type('X');
  await t.key('Escape');
  eq('Escape leaves the cell as it was', await t.text(), BASE);
  await t.type('Q');
  await t.key('Tab');
  await t.type('R');
  await t.key('Enter');
  eq('a letter starts a new value; Tab stores it and moves right', await t.text(), 'name,city\nQ,R\nBob,Leeds\nCid,Cork\n');
  await t.key('Delete');
  eq('Delete empties the cell the keyboard is on (the one below after Enter)', await t.text(), 'name,city\nQ,R\nBob,\nCid,Cork\n');
  await t.key('F2');
  r.note('F2 opens the cell for typing', (await t.focused()).startsWith('input.tv-edit'), await t.focused());
  await t.key('Escape');
  await t.key('Control+c');
  await wait(200);

  // ---- 10. renaming a column
  await t.open('rename.csv');
  await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-h')].find((x) => x.textContent.includes('city')).click());
  await wait(250);
  await t.menu('Rename column…');
  await wait(300);
  await t.key('Control+a');
  await t.type('town, or village');
  await t.key('Enter');
  await wait(300);
  eq('renaming a column rewrites only its name (in quotes when it needs them)', await t.text(), 'name,"town, or village"\nAnn,Pune\nBob,Leeds\nCid,Cork\n');

  // ---- 11. a new row in a file that ends without a line break
  await t.open('addrow.csv');
  await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
  await wait(300);
  eq('a new row at the end of a file without a final line break', await t.text(), 'a,b\n1,2\n,');

  // ---- 12. empty and tiny files
  for (const [name, want] of [['empty.csv', ''], ['headonly.csv', 'name,city'], ['one.csv', 'name\nAnn\nBob\n']]) {
    await t.open(name);
    r.note(`${name} opens as a table without an error`, (await t.L(() => !!document.querySelector('.editor-host.active .tv'))) && h.errors.length === 0, { status: await t.status(), errors: h.errors.slice(0, 2) });
    eq(`…and is not changed by being looked at`, await t.text(), want);
  }
  await t.open('empty.csv');
  await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent.trim() === 'Row').click());
  await wait(300);
  r.note('info: a new row in an empty table', null, JSON.stringify(await t.text()));

  // ---- 13. other separators
  await t.open('semi.csv');
  await t.dbl(await t.cell('Pune'));
  await t.type('a;b');
  await t.key('Enter');
  eq('semicolons: a value holding one is put in quotes', await t.text(), 'name;city\nAnn;"a;b"\nBob;Leeds\n');
  await t.open('tabs.tsv');
  await t.dbl(await t.cell('Leeds'));
  await t.type('York, UK');
  await t.key('Enter');
  eq('tabs: a comma needs no quotes', await t.text(), 'name\tcity\nAnn\tPune\nBob\tYork, UK\n');

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 400));
} finally {
  await h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {});
  await h.close();
}
process.exit(r.done() ? 1 : 0);
