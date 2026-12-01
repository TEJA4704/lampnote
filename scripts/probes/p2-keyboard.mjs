// Family 2 (common): keyboard and editing behaviour.
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('keyboard and editing');
const doc = [
  '# Heading one', '', 'Alpha beta **gamma delta** epsilon [zeta](https://example.com) eta `theta` iota.', '',
  'Second paragraph here.', '', '- first item', '- second item', '', '1. number one', '2. number two', '',
  '> quoted line', '', '| Name | Value |', '| --- | --- |', '| left | right |', '| down | under |', '',
  '```js', 'const a = 1;', '```', '', 'Tail paragraph.', '',
].join('\n');
const h = await launch({ files: { 'k.md': doc, 'blank.md': '' }, open: 'k.md', scale: 1.25, settings: { textWidth: 'full' } });
const key = (k) => h.page.keyboard.press(k);
const type = (t) => h.page.keyboard.type(t, { delay: 12 });
const reset = async () => {
  // Put the original text back without relying on undo (undo itself is under test).
  await h.page.evaluate((doc) => {
    const v = window.__lampnote.active().view;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc }, selection: { anchor: 0 } });
  }, doc);
  await wait(250);
};
const line = async (n) => (await h.text()).split('\n')[n];
try {
  // --- shortcuts as a real keyboard sends them (Shift changes the character) ---
  const zoom = () => h.page.evaluate(() => window.__lampnote.settings.zoom);
  await h.caret('Second paragraph');
  await key('Control+Shift+Equal');
  await wait(300);
  r.note('Ctrl+Shift+= as a real keyboard sends it (the key reads "+") zooms in', (await zoom()) === 110, await zoom());
  await key('Control+Shift+Minus');
  await wait(300);
  r.note('Ctrl+Shift+- as a real keyboard sends it (the key reads "_") zooms out', (await zoom()) === 100, await zoom());
  await h.page.evaluate(() => window.__lampnote.setSetting('zoom', 100));
  r.note('the zoom keys typed nothing', (await h.text()) === doc);

  // --- every shortcut is used once ---
  const keys = await h.page.evaluate(() => [...window.__lampnote.commands.values()].filter((c) => c.keys).map((c) => [c.keys, c.id]));
  const seen = new Map();
  const dup = [];
  for (const [k, id] of keys) {
    const norm = k.toLowerCase().replace(/\s/g, '');
    if (seen.has(norm)) dup.push(`${k}: ${seen.get(norm)} and ${id}`);
    seen.set(norm, id);
  }
  r.note('no shortcut is given to two commands', dup.length === 0, dup);
  // shortcuts the editor itself handles (formatting); a command with the same key would never run
  const editorKeys = ['ctrl+b', 'ctrl+i', 'ctrl+u', 'ctrl+k', 'ctrl+0', 'ctrl+1', 'ctrl+2', 'ctrl+3', 'ctrl+4', 'ctrl+5', 'ctrl+6', 'ctrl+=', 'ctrl+-', 'ctrl+shift+k', 'ctrl+shift+m', 'ctrl+shift+q', 'ctrl+shift+[', 'ctrl+shift+]', 'ctrl+shift+x', 'ctrl+enter', 'ctrl+t', 'ctrl+z', 'ctrl+y', 'ctrl+a', 'ctrl+c', 'ctrl+x', 'ctrl+v', 'ctrl+f', 'ctrl+d', 'ctrl+shift+z'];
  const clash = keys.filter(([k]) => editorKeys.includes(k.toLowerCase().replace(/\s/g, ''))).map(([k, id]) => `${k} → ${id}`);
  r.note('commands that share a key with the editor (info)', null, clash);
  r.note('all shortcuts (info)', null, keys.map(([k]) => k).join('  '));

  // --- typing and undo ---
  await h.caret('Second paragraph');
  await type('Hello ');
  r.note('typing goes where the cursor is', (await line(4)) === 'Hello Second paragraph here.', await line(4));
  await key('Control+z');
  await wait(200);
  r.note('undo takes the typing back', (await h.text()) === doc);
  await key('Control+y');
  await wait(200);
  r.note('Ctrl+Y redoes it', (await line(4)) === 'Hello Second paragraph here.', await line(4));
  await key('Control+z');
  await key('Control+Shift+z');
  await wait(200);
  r.note('Ctrl+Shift+Z redoes too', (await line(4)) === 'Hello Second paragraph here.', await line(4));
  await reset();

  // --- formatting keys ---
  await h.page.evaluate(() => { const v = window.__lampnote.active().view; const i = v.state.doc.toString().indexOf('Second'); v.dispatch({ selection: { anchor: i, head: i + 6 } }); v.focus(); });
  await key('Control+b');
  await wait(200);
  r.note('Ctrl+B makes the selection bold', (await line(4)) === '**Second** paragraph here.', await line(4));
  await key('Control+b');
  await wait(200);
  r.note('Ctrl+B again removes it exactly', (await h.text()) === doc, await line(4));
  await key('Control+i');
  await wait(200);
  r.note('Ctrl+I makes it italic', (await line(4)) === '*Second* paragraph here.', await line(4));
  await key('Control+i');
  await wait(200);
  r.note('Ctrl+I again removes it exactly', (await h.text()) === doc, await line(4));
  await h.caret('Second paragraph');
  await key('Control+2');
  await wait(200);
  r.note('Ctrl+2 makes the line a heading', (await line(4)) === '## Second paragraph here.', await line(4));
  await key('Control+0');
  await wait(200);
  r.note('Ctrl+0 makes it a paragraph again', (await h.text()) === doc, await line(4));
  await reset();

  // --- lists ---
  await h.caret('- second item');
  await key('End');
  await key('Enter');
  await type('third');
  r.note('Enter in a list starts the next item', (await line(8)) === '- third', await line(8));
  await key('Tab');
  await wait(150);
  const indented = await line(8);
  r.note('Tab indents the item', /^\s+- third$/.test(indented), JSON.stringify(indented));
  await key('Shift+Tab');
  await wait(150);
  r.note('Shift+Tab brings it back', (await line(8)) === '- third', JSON.stringify(await line(8)));
  await key('Enter');
  await key('Enter');
  await wait(150);
  const t1 = await h.text();
  r.note('Enter on an empty item ends the list', !/\n- \n/.test(t1) && !/\n-\n/.test(t1), JSON.stringify(t1.split('\n').slice(6, 12)));
  await reset();
  await h.caret('2. number two');
  await key('End');
  await key('Enter');
  await type('three');
  r.note('Enter in a numbered list counts on', (await line(11)) === '3. three', await line(11));
  await reset();
  await h.caret('> quoted line');
  await key('End');
  await key('Enter');
  await type('more');
  r.note('Enter in a quote stays in the quote', (await line(13)) === '> more', await line(13));
  await reset();
  await h.caret('- first item');
  await key('Home');
  await wait(100);
  const homeAt = (await h.sel()).from - doc.indexOf('- first item');
  r.note('Home in a list item goes to the start of its text or of the line (info: offset)', null, homeAt);

  // --- joining and splitting lines ---
  await h.caret('Second paragraph');
  await key('End');
  await key('Delete');
  await key('Delete');
  await wait(150);
  r.note('Delete at the end of a line joins the next line', (await line(4)) === 'Second paragraph here.- first item', await line(4));
  await reset();
  await h.caret('paragraph here');
  await key('Enter');
  await wait(150);
  r.note('Enter in the middle of a paragraph splits it', (await line(4)) === 'Second ' && (await line(5)) === 'paragraph here.', [await line(4), await line(5)]);
  await key('Backspace');
  await wait(150);
  r.note('Backspace joins it again exactly', (await h.text()) === doc);
  await h.caret('paragraph here');
  await key('Control+Backspace');
  await wait(150);
  r.note('Ctrl+Backspace deletes the word before the cursor', (await line(4)) === 'paragraph here.', await line(4));
  await reset();

  // --- the cursor never gets stuck walking through hidden marks ---
  await h.caret('Alpha beta');
  let stuck = 0;
  let last = -1;
  for (let i = 0; i < 90; i++) {
    await key('ArrowRight');
    const at = (await h.sel()).from;
    if (at === last) stuck++;
    last = at;
  }
  r.note('Right arrow 90 times always moves on', stuck === 0, { stuck, endedAt: last });
  stuck = 0;
  for (let i = 0; i < 90; i++) {
    await key('ArrowLeft');
    const at = (await h.sel()).from;
    if (at === last) stuck++;
    last = at;
  }
  r.note('Left arrow 90 times always moves back', stuck === 0, { stuck, endedAt: last });
  r.note('arrow keys changed nothing', (await h.text()) === doc);
  await key('Control+End');
  await wait(150);
  r.note('Ctrl+End goes to the end', (await h.sel()).from === doc.length, (await h.sel()).from);
  await key('Control+Home');
  await wait(150);
  r.note('Ctrl+Home goes to the start', (await h.sel()).from === 0);
  // Up-arrow walk from the end to the top: must arrive and never stick
  await key('Control+End');
  let ups = 0;
  last = -1;
  stuck = 0;
  while (ups < 60) {
    await key('ArrowUp');
    ups++;
    const where = await h.page.evaluate(() => { const v = window.__lampnote.active().view; const el = document.activeElement; return { at: v.state.selection.main.from, cell: el?.closest?.('.cm-table-wrap') ? el.textContent : null }; });
    const mark = where.cell !== null ? 'cell:' + where.cell : String(where.at);
    if (mark === last) stuck++;
    last = mark;
    if (where.at === 0 && where.cell === null) break;
  }
  r.note('Up arrow from the last line reaches the first line (through the table and the code block)', (await h.sel()).from === 0 && stuck <= 1, { presses: ups, stuck, last });
  r.note('walking up changed nothing', (await h.text()) === doc);

  // --- table cells with the keyboard ---
  const cell = await h.page.evaluate(() => { const td = [...document.querySelectorAll('.cm-table-wrap td')].find((c) => c.textContent.trim() === 'left'); const b = td?.getBoundingClientRect(); return b ? { x: b.left + b.width - 30, y: b.top + b.height / 2 } : null; });
  await h.page.mouse.click(cell.x, cell.y);
  await wait(400);
  await key('End');
  await type('!');
  await wait(200);
  await key('Tab');
  await wait(300);
  r.note('typing in a cell changes only that cell', (await h.text()) === doc.replace('| left | right |', '| left! | right |'), await line(16));
  await type('X');
  await key('Tab');
  await wait(300);
  const afterTab = await line(16);
  r.note('Tab moves to the next cell (info: the row after typing X there)', null, afterTab);
  await key('Escape');
  await wait(200);
  await h.page.evaluate(() => window.__lampnote.active().view.focus());
  await key('Control+z');
  await wait(250);
  await key('Control+z');
  await wait(250);
  await key('Control+z');
  await wait(250);
  r.note('undo takes the cell edits back to the original', (await h.text()) === doc, await line(16));
  await reset();
  // undo while still inside the cell
  await h.page.mouse.click(cell.x, cell.y);
  await wait(400);
  await key('End');
  await type('!!');
  await wait(200);
  await key('Control+z');
  await wait(400);
  const inCell = await h.text();
  r.note('Ctrl+Z while still typing in a cell undoes the typing (info: the row)', null, inCell.split('\n')[16]);
  await key('Escape');
  await wait(300);
  await reset();

  // --- find and replace ---
  await h.caret(0);
  await key('Control+f');
  await wait(400);
  const findOpen = await h.page.evaluate(() => !!document.querySelector('.cm-search, .cm-panel.cm-search'));
  r.note('Ctrl+F opens find', findOpen);
  await type('item');
  await key('Enter');
  await wait(200);
  r.note('Enter finds the first match', (await h.sel()).text === 'item', (await h.sel()).text);
  await key('Escape');
  await wait(300);
  r.note('Escape closes find and the keyboard is back in the document', !(await h.page.evaluate(() => !!document.querySelector('.cm-search'))) && (await h.page.evaluate(() => window.__lampnote.active().view.hasFocus)));
  r.note('finding changed nothing', (await h.text()) === doc);

  // --- menus by keyboard ---
  await h.caret('Second paragraph');
  await key('Alt+f');
  await wait(400);
  const menuOpen = await h.page.evaluate(() => !!document.querySelector('.menubar-drop'));
  await key('Escape');
  await wait(300);
  await type('Z');
  r.note('Alt+F opens the File menu; Escape closes it and typing continues in the document', menuOpen && (await line(4)) === 'ZSecond paragraph here.', { menuOpen, line: await line(4) });
  await reset();
  await h.caret('Second paragraph');
  await key('Control+Shift+p');
  await wait(400);
  const pal = await h.page.evaluate(() => !!document.querySelector('.palette, .overlay input'));
  await key('Escape');
  await wait(300);
  await type('Z');
  r.note('command list opens with Ctrl+Shift+P; Escape gives the keyboard back', pal && (await line(4)) === 'ZSecond paragraph here.', { pal, line: await line(4) });
  await reset();

  // --- replacing everything ---
  await key('Control+a');
  await type('x');
  r.note('Select all then typing replaces everything', (await h.text()) === 'x');
  await key('Control+z');
  await wait(250);
  r.note('one undo brings everything back', (await h.text()) === doc);

  // --- an empty document ---
  await h.open('blank.md');
  await h.page.evaluate(() => window.__lampnote.active().view.focus());
  await type('# New');
  await key('Enter');
  await type('- a');
  await key('Enter');
  await type('b');
  r.note('writing into an empty document works', (await h.text()) === '# New\n- a\n- b', JSON.stringify(await h.text()));
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await h.close();
}
r.done();
