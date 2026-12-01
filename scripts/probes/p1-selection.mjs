// Family 1 (common): selection, mouse and clipboard.
import fs from 'node:fs';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('selection, mouse, clipboard');
const doc = [
  '# Heading one', '', 'Alpha beta **gamma delta** epsilon [zeta](https://example.com) eta `theta` iota.', '',
  'Second paragraph here.', '', '- [ ] task one', '- [x] task two', '- plain item', '',
  '> quoted line one', '> quoted line two', '', '| Name | Value |', '| --- | --- |', '| left | right |', '',
  '```js', 'const a = 1;', '```', '', '## Heading two', '', 'Tail paragraph with a trailing word.', '',
].join('\n');
const crlf = doc.replace(/\n/g, '\r\n');
const h = await launch({ files: { 's.md': doc, 'crlf.md': crlf }, open: 's.md', scale: 1.25, settings: { textWidth: 'full' } });
const clip = {
  read: () => h.app.evaluate(({ clipboard }) => clipboard.readText()),
  write: (t) => h.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), t),
  html: (html, text) => h.page.evaluate(([html, text]) => navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]), [html, text]),
};
const saved = await clip.read();
const disk = (name) => fs.readFileSync(h.file(name), 'utf8');
try {
  // --- clicks ---
  let p = await h.placeOf('epsilon');
  await h.page.mouse.dblclick(p.x + 12, p.y);
  await wait(450);
  r.note('double-click selects the word', (await h.sel()).text === 'epsilon', (await h.sel()).text);
  await h.page.mouse.click(p.x + 12, p.y, { clickCount: 3 });
  await wait(450);
  let s = await h.sel();
  r.note('triple-click selects the paragraph line', s.text.replace(/\n$/, '') === doc.split('\n')[2], s.text.slice(0, 40));
  await h.caret('Second paragraph');
  await wait(350);
  p = await h.placeOf('here.', true);
  await h.page.keyboard.down('Shift');
  await h.page.mouse.click(p.x, p.y);
  await h.page.keyboard.up('Shift');
  await wait(450);
  r.note('Shift+click extends the selection', (await h.sel()).text === 'Second paragraph here.', (await h.sel()).text);

  // --- double-click on styled words ---
  for (const [word, kind] of [['gamma', 'bold'], ['theta', 'code'], ['zeta', 'link']]) {
    await h.caret(0);
    await wait(400);
    p = await h.placeOf(word);
    await h.page.mouse.dblclick(p.x + 9, p.y);
    await wait(450);
    r.note(`double-click on a ${kind} word selects that word`, (await h.sel()).text === word, (await h.sel()).text);
  }

  // --- keyboard selection ---
  await h.caret('Second paragraph');
  await wait(300);
  await h.page.keyboard.press('Shift+End');
  await wait(200);
  r.note('Shift+End selects to the end of the line', (await h.sel()).text === 'Second paragraph here.', (await h.sel()).text);
  await h.page.keyboard.press('Home');
  await h.page.keyboard.press('Control+Shift+ArrowRight');
  await h.page.keyboard.press('Control+Shift+ArrowRight');
  await wait(200);
  r.note('Ctrl+Shift+Right selects by word', (await h.sel()).text.trim() === 'Second paragraph', JSON.stringify((await h.sel()).text));
  await h.page.keyboard.press('Control+a');
  await wait(300);
  s = await h.sel();
  r.note('Ctrl+A selects everything', s.from === 0 && s.to === doc.length, [s.from, s.to, doc.length]);

  // --- copy / cut / paste ---
  await h.page.keyboard.press('Control+c');
  await wait(300);
  r.note('Ctrl+A, Ctrl+C copies the exact Markdown', (await clip.read()).replace(/\r\n/g, '\n') === doc);
  await h.caret(0);
  await wait(300);
  const a = await h.placeOf('beta');
  const b = await h.placeOf('epsilon', true);
  await h.drag(a, b);
  await h.page.keyboard.press('Control+c');
  await wait(300);
  r.note('copying across bold text copies its Markdown', (await clip.read()) === 'beta **gamma delta** epsilon', await clip.read());
  await h.page.keyboard.press('Control+x');
  await wait(300);
  await h.page.keyboard.press('Control+v');
  await wait(400);
  r.note('cut then paste gives the same document back', (await h.text()) === doc);
  await h.caret('Second paragraph');
  await clip.write('UNCHANGED');
  await h.page.keyboard.press('Control+c');
  await wait(300);
  r.note('Ctrl+C with nothing selected (info: what is copied)', null, JSON.stringify(await clip.read()));
  // paste text with Windows line ends into a file with Unix line ends
  await h.caret('Tail paragraph');
  await clip.write('one\r\ntwo\r\n');
  await h.page.keyboard.press('Control+v');
  await wait(400);
  await h.page.keyboard.press('Control+s');
  await wait(700);
  const after = disk('s.md');
  r.note('pasting Windows line ends into a Unix file keeps the file Unix', !after.includes('\r') && after.includes('one\ntwo\n'), JSON.stringify(after.slice(after.indexOf('one'), after.indexOf('one') + 12)));
  await h.page.keyboard.press('Control+z');
  await wait(300);
  r.note('one undo removes the whole paste', (await h.text()) === doc, (await h.text()).length - doc.length);
  await h.page.keyboard.press('Control+s');
  await wait(500);
  // and the other way round
  await h.open('crlf.md');
  await h.caret('Tail paragraph');
  await clip.write('one\ntwo\n');
  await h.page.keyboard.press('Control+v');
  await wait(400);
  await h.page.keyboard.press('Control+s');
  await wait(700);
  const crAfter = disk('crlf.md');
  r.note('pasting Unix line ends into a Windows file keeps the file Windows', !/[^\r]\n/.test(crAfter) && crAfter.includes('one\r\ntwo\r\n'), JSON.stringify(crAfter.slice(crAfter.indexOf('one'), crAfter.indexOf('one') + 12)));
  await h.page.keyboard.press('Control+z');
  await wait(300);
  await h.page.keyboard.press('Control+s');
  await wait(600);
  r.note('after undo and save the Windows file is byte-for-byte the original', disk('crlf.md') === crlf);
  await h.open('s.md');
  // paste rich text (as copied from a web page)
  await h.caret('Tail paragraph');
  await clip.html('<meta charset="utf-8"><p>Hello <b>bold</b> and <a href="https://example.org/x">a link</a></p><ul><li>one</li><li>two</li></ul>', 'Hello bold and a link\none\ntwo');
  await h.page.keyboard.press('Control+v');
  await wait(500);
  const at = doc.indexOf('Tail paragraph');
  r.note('pasting from a web page (info: what arrives)', null, JSON.stringify((await h.text()).slice(at, at + 90)));
  r.note('pasting from a web page leaves no HTML tags in the document', !/<\/?(p|b|ul|li|meta)\b/.test(await h.text()));
  await h.page.keyboard.press('Control+z');
  await wait(300);
  r.note('undo after a rich paste restores the document', (await h.text()) === doc);
  await h.page.keyboard.press('Control+Shift+v');
  await wait(500);
  const plain = (await h.text()).slice(at, at + 40);
  r.note('Ctrl+Shift+V pastes as plain text', plain.startsWith('Hello bold and a link'), JSON.stringify(plain));
  if ((await h.text()) !== doc) await h.page.keyboard.press('Control+z');
  await wait(300);

  // --- task box, link ---
  p = await h.page.evaluate(() => {
    const b = document.querySelector('.cm-content .cm-task-box');
    const q = b?.getBoundingClientRect();
    return q ? { x: q.left + q.width / 2, y: q.top + q.height / 2, cls: b.className, tag: b.tagName } : null;
  });
  if (p) {
    await h.page.mouse.click(p.x, p.y);
    await wait(400);
    r.note('clicking a task box changes only that box', (await h.text()) === doc.replace('- [ ] task one', '- [x] task one'), p);
    await h.page.mouse.click(p.x, p.y);
    await wait(400);
    r.note('clicking it again restores the document exactly', (await h.text()) === doc);
  } else r.note('task box found', false);
  await h.caret(0);
  await wait(300);
  p = await h.placeOf('zeta');
  await h.app.evaluate(({ shell }) => {
    globalThis.__opened = [];
    shell.openExternal = async (u) => {
      globalThis.__opened.push(u);
    };
  });
  await h.page.mouse.click(p.x + 8, p.y);
  await wait(500);
  r.note('a plain click on a link in the writing view opens nothing', (await h.app.evaluate(() => globalThis.__opened.length)) === 0);
  await h.page.keyboard.down('Control');
  await h.page.mouse.click(p.x + 8, p.y);
  await h.page.keyboard.up('Control');
  await wait(600);
  const opened = await h.app.evaluate(() => globalThis.__opened);
  r.note('Ctrl+click on a link opens it', opened.length === 1 && opened[0].replace(/\/$/, '') === 'https://example.com', opened);
  r.note('opening a link did not change the document', (await h.text()) === doc);

  // --- right click ---
  await h.caret(0);
  await wait(300);
  const a2 = await h.placeOf('Second');
  const b2 = await h.placeOf('here', true);
  await h.drag(a2, b2);
  const before = await h.sel();
  await h.page.mouse.click((a2.x + b2.x) / 2, a2.y, { button: 'right' });
  await wait(500);
  const menu = await h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent.trim()).slice(0, 12));
  s = await h.sel();
  r.note('right-click on a selection keeps the selection and shows a menu', s.from === before.from && s.to === before.to && menu.some((m) => m.startsWith('Copy')) && menu.some((m) => m.startsWith('Paste')), { menu, sel: [s.from, s.to] });
  const pick = async (label) => {
    const at = await h.page.evaluate((label) => { const el = [...document.querySelectorAll('.menu .menu-item')].find((e) => e.textContent.trim().startsWith(label)); const b = el?.getBoundingClientRect(); return b ? { x: b.left + 20, y: b.top + b.height / 2 } : null; }, label);
    if (!at) return false;
    await h.page.mouse.click(at.x, at.y);
    await wait(450);
    return true;
  };
  await clip.write('nothing yet');
  await pick('Copy');
  r.note('Copy from the right-click menu copies the selection', (await clip.read()) === 'Second paragraph here', await clip.read());
  s = await h.sel();
  r.note('the selection and the keyboard stay in the document after using the menu', s.to - s.from === 21 && (await h.page.evaluate(() => window.__lampnote.active().view.hasFocus)));
  // right-click somewhere else: the cursor goes there
  const far = await h.placeOf('trailing word');
  await h.page.mouse.click(far.x, far.y, { button: 'right' });
  await wait(400);
  s = await h.sel();
  r.note('right-click outside the selection moves the cursor there', s.from === s.to && Math.abs(s.from - far.pos) <= 1, [s.from, far.pos]);
  await clip.write('PASTED ');
  await pick('Paste');
  r.note('Paste from the right-click menu pastes at the cursor', (await h.text()).includes('a PASTED trailing word'), (await h.text()).slice(-45));
  await h.page.keyboard.press('Control+z');
  await wait(300);
  r.note('undo removes it again', (await h.text()) === doc);
  // on a link
  await h.caret(0);
  await wait(300);
  const lk = await h.placeOf('zeta');
  await h.page.mouse.click(lk.x + 8, lk.y, { button: 'right' });
  await wait(400);
  const linkMenu = await h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent.trim()));
  r.note('right-click on a link offers to open it and to copy its address', linkMenu.some((m) => m.startsWith('Open link')) && linkMenu.some((m) => m.startsWith('Copy link address')), linkMenu);
  await pick('Copy link address');
  r.note('Copy link address copies the address', (await clip.read()) === 'https://example.com', await clip.read());
  // in the reading view: no Cut or Paste
  await h.run('view.read');
  await wait(500);
  const rd = await h.placeOf('Second');
  await h.page.mouse.click(rd.x + 10, rd.y, { button: 'right' });
  await wait(400);
  const readMenu = await h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent.trim()));
  r.note('in the reading view the menu has Copy but no Cut or Paste', readMenu.some((m) => m.startsWith('Copy')) && !readMenu.some((m) => m.startsWith('Cut') || m.startsWith('Paste')), readMenu);
  await h.page.keyboard.press('Escape');
  await h.run('view.read');
  await wait(400);
  // in a table cell
  const cell = await h.page.evaluate(() => { const td = [...document.querySelectorAll('.cm-table-wrap td')].find((c) => c.textContent.trim() === 'left'); const b = td?.getBoundingClientRect(); return b ? { x: b.left + 14, y: b.top + b.height / 2 } : null; });
  if (cell) {
    await h.page.mouse.dblclick(cell.x, cell.y);
    await wait(500);
    await h.page.mouse.click(cell.x, cell.y, { button: 'right' });
    await wait(400);
    const cellMenu = await h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent.trim()));
    await clip.write('nothing yet');
    await pick('Copy');
    r.note('right-click in a table cell: Copy copies the selected word of the cell', (await clip.read()) === 'left', { menu: cellMenu, clip: await clip.read() });
    r.note('and the table is unchanged', (await h.text()) === doc);
  } else r.note('table cell found', false);
  await h.page.keyboard.press('Escape');
  await wait(200);

  // --- drag selected text to another place ---
  await h.caret(0);
  await wait(300);
  const w1 = await h.placeOf('Second');
  const w2 = await h.placeOf('Second ', true);
  await h.drag(w1, w2);
  const target = await h.placeOf('here.');
  await h.page.mouse.move((w1.x + w2.x) / 2, w1.y);
  await h.page.mouse.down();
  await h.page.mouse.move(target.x - 20, target.y, { steps: 6 });
  await h.page.mouse.move(target.x, target.y, { steps: 4 });
  await h.page.mouse.up();
  await wait(500);
  r.note('dragging selected text (info: the line afterwards)', null, JSON.stringify((await h.text()).split('\n')[4]));
  if ((await h.text()) !== doc) {
    await h.page.keyboard.press('Control+z');
    await wait(300);
  }
  r.note('after undo the document is the original again', (await h.text()) === doc, (await h.text()).split('\n')[4]);

  // --- source view ---
  await h.run('view.source');
  await wait(500);
  const sa = await h.placeOf('**gamma');
  const sb = await h.placeOf('delta**', true);
  await h.drag(sa, sb);
  r.note('drag selection in the source view', (await h.sel()).text === '**gamma delta**', (await h.sel()).text);
  await h.run('view.live');
  await wait(400);
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 400));
} finally {
  await clip.write(saved).catch(() => {});
  await h.close();
}
r.done();
