// Probe: undo, redo and save while the cursor is in a table cell.
import fs from 'node:fs';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('undo and save inside a table cell');
const doc = '# T\n\nBefore.\n\n| Name | Value |\n| --- | --- |\n| left | right |\n\nAfter.\n';
const h = await launch({ files: { 't.md': doc }, open: 't.md', scale: 1.25 });
const key = (k) => h.page.keyboard.press(k);
const cellText = () => h.page.evaluate(() => (document.activeElement?.closest?.('.cm-cell') ? document.activeElement.textContent : null));
const row = async () => (await h.text()).split('\n')[6];
const para = async () => (await h.text()).split('\n')[2];
const clickCell = async (word) => {
  const cell = await h.page.evaluate((word) => {
    const td = [...document.querySelectorAll('.cm-table-wrap td')].find((c) => c.textContent.trim() === word);
    const b = td.getBoundingClientRect();
    return { x: b.left + b.width - 30, y: b.top + b.height / 2 };
  }, word);
  await h.page.mouse.click(cell.x, cell.y);
  await wait(400);
};
try {
  await h.caret('Before.');
  await h.page.keyboard.type('X');
  await wait(700);
  await clickCell('left');
  await key('End');
  await h.page.keyboard.type('!!', { delay: 30 });
  await wait(300);
  r.note('typing in a cell is on screen at once', (await cellText()) === 'left!!', { cell: await cellText(), row: await row() });

  // save while still in the cell
  await key('Control+s');
  await wait(800);
  const saved = fs.readFileSync(h.file('t.md'), 'utf8');
  r.note('Ctrl+S while typing in a cell saves what is on screen', saved === doc.replace('Before.', 'XBefore.').replace('| left |', '| left!! |'), JSON.stringify(saved.split('\n')[6]));
  r.note('the cursor is still in the cell after saving', (await cellText()) === 'left!!', await cellText());
  await h.page.keyboard.type('?', { delay: 30 });
  await wait(200);

  // undo in the cell
  await key('Control+z');
  await wait(500);
  let a = { cell: await cellText(), row: await row(), para: await para() };
  r.note('Ctrl+Z in the cell takes back the last typing there, on screen and in the document alike', a.row === '| left!! | right |' && a.cell === 'left!!' && a.para === 'XBefore.', a);
  await key('Control+z');
  await wait(500);
  a = { cell: await cellText(), row: await row(), para: await para() };
  r.note('a second Ctrl+Z takes back the earlier typing in the cell', a.row === '| left | right |' && a.cell === 'left' && a.para === 'XBefore.', a);
  await key('Control+y');
  await wait(500);
  a = { cell: await cellText(), row: await row() };
  r.note('Ctrl+Y in the cell redoes it', a.row === '| left!! | right |' && a.cell === 'left!!', a);
  await key('Control+z');
  await wait(400);
  await key('Control+z');
  await wait(500);
  a = { cell: await cellText(), row: await row(), para: await para() };
  r.note('a further Ctrl+Z goes on to the edit made before the table', a.row === '| left | right |' && a.para === 'Before.', a);
  r.note('the document is the original again', (await h.text()) === doc);

  // a menu command while typing in a cell
  await clickCell('right');
  await key('End');
  await h.page.keyboard.type('#', { delay: 30 });
  await wait(200);
  await h.run('file.save');
  await wait(800);
  r.note('Save from the menu while typing in a cell saves what is on screen', fs.readFileSync(h.file('t.md'), 'utf8').includes('| left | right# |'), fs.readFileSync(h.file('t.md'), 'utf8').split('\n')[6]);
  r.note('no errors', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 400));
} finally {
  await h.close();
}
r.done();
