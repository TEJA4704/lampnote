// The row of tabs under the title bar, and the list of earlier chats in the AI helper.
// A stand-in server on this computer plays the AI service; no real service or key is used.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('tabs and chat history');
const files = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`doc${String(i).padStart(2, '0')}.md`, `# Document ${i}\n\nText of document ${i}.\n`]));
files['a/notes.md'] = '# Notes in a\n';
files['b/notes.md'] = '# Notes in b\n';
files['secret.md'] = '# Secret\n\nThe passphrase is PURPLE-ELEPHANT-42.\n';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p11-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p11-work-'));

const seen = [];
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'test-chat' }] })); }
    if (req.url === '/v1/chat/completions') {
      const body = JSON.parse(b);
      seen.push(body.messages);
      const q = String(body.messages[body.messages.length - 1].content).split('\n').pop();
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Answer to: ${q}` } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }
    res.writeHead(404); res.end();
  });
});
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const address = `http://127.0.0.1:${server.address().port}/v1`;

let h = await launch({ files, userData, work, open: 'doc00.md', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
const tabNames = () => h.page.evaluate(() => [...document.querySelectorAll('.tabbar .tab')].map((t) => t.querySelector('.tab-name').textContent));
const tabAt = (name) => h.page.evaluate((name) => { const t = [...document.querySelectorAll('.tabbar .tab')].find((x) => x.querySelector('.tab-name').firstChild.textContent === name); if (!t) return null; t.scrollIntoView({ inline: 'center' }); const b = t.getBoundingClientRect(); const c = t.querySelector('.tab-close').getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2, cx: c.left + c.width / 2, cy: c.top + c.height / 2, right: b.right, left: b.left }; }, name);
const menuItems = () => h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((e) => e.textContent.trim()));
const pick = async (label) => { const at = await h.page.evaluate((label) => { const el = [...document.querySelectorAll('.menu .menu-item')].find((e) => e.textContent.trim().startsWith(label)); const b = el?.getBoundingClientRect(); return b ? { x: b.left + 20, y: b.top + b.height / 2 } : null; }, label); if (!at) return false; await h.page.mouse.click(at.x, at.y); await wait(350); return true; };
try {
  // ---------- tabs ----------
  for (const n of ['doc01.md', 'doc02.md', 'doc03.md']) await h.open(n);
  await wait(300);
  const place = await h.page.evaluate(() => {
    const bar = document.querySelector('.titlebar').getBoundingClientRect();
    const row = document.querySelector('.tabbar').getBoundingClientRect();
    const editor = window.__lampnote.active().view.dom.getBoundingClientRect();
    const side = document.querySelector('.sidebar').getBoundingClientRect();
    return { inTitleBar: document.querySelectorAll('.titlebar .tab').length, rowTop: Math.round(row.top), barBottom: Math.round(bar.bottom), rowBottom: Math.round(row.bottom), editorTop: Math.round(editor.top), rowLeft: Math.round(row.left), sideRight: Math.round(side.right), title: document.querySelector('.titlebar-title').textContent };
  });
  r.note('the tabs have a row of their own: under the title bar, above the page, beside the sidebar', place.inTitleBar === 0 && place.rowTop >= place.barBottom - 1 && place.editorTop >= place.rowBottom - 1 && place.rowLeft >= place.sideRight - 1, place);
  r.note('the title bar shows the name of the document in front', place.title === 'doc03', place.title);
  r.note('four documents, four tabs, in the order they were opened', JSON.stringify(await tabNames()) === JSON.stringify(['doc00', 'doc01', 'doc02', 'doc03']), await tabNames());
  await h.shot('p11-tabs-paper');

  let t = await tabAt('doc01');
  await h.page.mouse.click(t.x, t.y);
  await wait(300);
  r.note('a click on a tab brings that document to the front', (await h.page.evaluate(() => window.__lampnote.active().title)) === 'doc01.md' && (await h.page.evaluate(() => document.querySelector('.tab.active .tab-name').textContent)) === 'doc01');
  // an unsaved document shows a dot; saving removes it
  await h.caret('Text of document 1.');
  await h.page.keyboard.type('edit ');
  await wait(300);
  const dot = await h.page.evaluate(() => { const tab = document.querySelector('.tab.active'); return { dirty: tab.classList.contains('dirty'), dot: getComputedStyle(tab.querySelector('.tab-dot')).display }; });
  r.note('a document that is not saved shows a dot on its tab', dot.dirty && dot.dot === 'block', dot);
  await h.page.keyboard.press('Control+s');
  await wait(600);
  r.note('saving removes the dot', !(await h.page.evaluate(() => document.querySelector('.tab.active').classList.contains('dirty'))));

  // keyboard along the row
  await h.page.evaluate(() => document.querySelector('.tab.active').focus());
  await h.page.keyboard.press('ArrowRight');
  await wait(300);
  r.note('with a tab focused, the Right arrow goes to the next tab', (await h.page.evaluate(() => window.__lampnote.active().title)) === 'doc02.md');

  // the tab's own menu
  t = await tabAt('doc01');
  await h.page.mouse.click(t.x, t.y, { button: 'right' });
  await wait(350);
  const items = await menuItems();
  r.note('right-click on a tab offers the tab options', ['Close', 'Close the others', 'Close tabs to the right', 'Close saved tabs', 'Close all', 'Copy path', 'Show in folder'].every((w) => items.some((i) => i.startsWith(w))), items);
  await pick('Close tabs to the right');
  r.note('"Close tabs to the right" closes exactly those', JSON.stringify(await tabNames()) === JSON.stringify(['doc00', 'doc01']), await tabNames());

  // close button and middle click
  await h.open('doc02.md');
  await h.open('doc03.md');
  t = await tabAt('doc02');
  await h.page.mouse.move(t.x, t.y);
  await h.page.mouse.click(t.cx, t.cy);
  await wait(350);
  r.note('the × on a tab closes that document', JSON.stringify(await tabNames()) === JSON.stringify(['doc00', 'doc01', 'doc03']), await tabNames());
  t = await tabAt('doc01');
  await h.page.mouse.click(t.x, t.y, { button: 'middle' });
  await wait(350);
  r.note('a middle click on a tab closes it', JSON.stringify(await tabNames()) === JSON.stringify(['doc00', 'doc03']), await tabNames());

  // the + button
  const plus = await h.page.evaluate(() => { const b = document.querySelector('.tabbar .tab-new').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await h.page.mouse.click(plus.x, plus.y);
  await wait(400);
  r.note('the + at the end of the row starts a new document', (await tabNames()).length === 3 && (await h.page.evaluate(() => window.__lampnote.active().path)) === null, await tabNames());
  await h.page.evaluate(() => window.__lampnote.run('file.close'));
  await wait(300);

  // dragging a tab to another place
  await h.open('doc01.md');
  await h.open('doc02.md');
  const before = await tabNames();
  const tb = await (await h.page.$('.tabbar .tab:nth-child(3)')).boundingBox();
  await h.page.dragAndDrop('.tabbar .tab:nth-child(1)', '.tabbar .tab:nth-child(3)', { targetPosition: { x: tb.width - 6, y: tb.height / 2 } });
  await wait(500);
  const after = await tabNames();
  r.note('dragging the first tab onto the far half of the third puts it behind the third', JSON.stringify(after) === JSON.stringify([before[1], before[2], before[0], ...before.slice(3)]), { before, after });
  const order = await h.page.evaluate(() => window.__lampnote.docs.map((d) => d.title.replace('.md', '')));
  r.note('the documents themselves are in the new order (it is kept for next time)', JSON.stringify(order) === JSON.stringify(after), order);

  // two files with the same name
  await h.open('a/notes.md');
  await h.open('b/notes.md');
  await wait(300);
  const twins = (await tabNames()).filter((n) => n.startsWith('notes'));
  r.note('two files with the same name show their folders on the tabs', twins.length === 2 && twins.includes('notesa') && twins.includes('notesb'), twins);

  // many tabs
  for (let i = 4; i < 30; i++) await h.page.evaluate((f) => window.__lampnote.openFile(f, { background: true }).then(() => true), h.file(`doc${String(i).padStart(2, '0')}.md`));
  await h.open('doc29.md');
  await wait(500);
  const many = await h.page.evaluate(() => {
    const row = document.querySelector('.tabs');
    const act = document.querySelector('.tab.active').getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return { tabs: row.children.length, scrolls: row.scrollWidth > row.clientWidth, activeVisible: act.left >= box.left - 1 && act.right <= box.right + 1, page: [document.documentElement.scrollWidth, innerWidth], narrowest: Math.round(Math.min(...[...row.children].map((c) => c.getBoundingClientRect().width))) };
  });
  r.note('with more than thirty tabs the row scrolls sideways, the tab in front is in view, names stay readable, the window does not widen', many.tabs >= 30 && many.scrolls && many.activeVisible && many.page[0] <= many.page[1] + 1 && many.narrowest >= 100, many);
  await h.open('doc04.md');
  await wait(400);
  r.note('going to a tab far back brings it into view', await h.page.evaluate(() => { const row = document.querySelector('.tabs').getBoundingClientRect(); const a = document.querySelector('.tab.active').getBoundingClientRect(); return a.left >= row.left - 1 && a.right <= row.right + 1; }));
  const all = await h.page.evaluate(() => { const b = document.querySelector('.tabbar .tab-all').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await h.page.mouse.click(all.x, all.y);
  await wait(350);
  const list = await menuItems();
  const box = await h.page.evaluate(() => { const m = document.querySelector('.menu').getBoundingClientRect(); return { top: m.top, bottom: m.bottom, win: innerHeight }; });
  r.note('the button at the end of the row lists every open document, inside the window', list.filter((x) => /^doc\d\d|^notes/.test(x)).length >= 30 && box.top >= 0 && box.bottom <= box.win, { entries: list.length, box });
  await h.shot('p11-tabs-many');
  await pick('doc17');
  r.note('picking one from that list goes to it', (await h.page.evaluate(() => window.__lampnote.active().title)) === 'doc17.md');
  // tab row in a dark theme and a small window
  await h.page.evaluate(() => { window.__lampnote.setSetting('appearance', 'dark'); window.__lampnote.setSetting('darkTheme', 'midnight'); });
  await wait(400);
  await h.shot('p11-tabs-midnight');
  await h.page.evaluate(() => { window.__lampnote.setSetting('appearance', 'light'); window.__lampnote.setSetting('lightTheme', 'journal'); });
  await h.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(640, 520); });
  await wait(600);
  const small = await h.page.evaluate(() => ({ page: [document.documentElement.scrollWidth, innerWidth], row: Math.round(document.querySelector('.tabbar').getBoundingClientRect().right), allBtn: Math.round(document.querySelector('.tab-all').getBoundingClientRect().right) }));
  r.note('in a small window the tab row stays inside the window, with its buttons', small.page[0] <= small.page[1] + 1 && small.allBtn <= small.page[1], small);
  await h.shot('p11-tabs-small');
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  await wait(500);
  // close all
  t = await tabAt('doc17');
  await h.page.mouse.click(t.x, t.y, { button: 'right' });
  await wait(300);
  await pick('Close all');
  await wait(900);
  r.note('"Close all" closes every tab and the row goes away', (await h.page.evaluate(() => window.__lampnote.docs.length)) === 0 && (await h.page.evaluate(() => getComputedStyle(document.querySelector('.tabbar')).display)) === 'none');

  // ---------- chat history ----------
  await h.open('secret.md');
  await h.page.evaluate(async (address) => {
    const L = window.__lampnote;
    await L.backend.setAiKey('custom', 'made-up-key-for-the-test');
    L.setSetting('aiCustomUrl', address);
    L.setSetting('aiProvider', 'custom');
    L.setSetting('aiModel', 'test-chat');
    L.setSetting('aiContext', 'document');
    L.run('ai.panel');
  }, address);
  await wait(900);
  const ask = async (q) => { await h.page.fill('.right-panel .chat-input textarea', q); await h.page.press('.right-panel .chat-input textarea', 'Enter'); await wait(900); };
  const chatText = () => h.page.evaluate(() => [...document.querySelectorAll('.right-panel .msg')].map((m) => m.textContent.replace(/Insert at cursorCopy.*$/, '').trim()));
  const store = () => h.page.evaluate(() => window.__lampnote.backend.storeGet('chats'));
  r.note('there is a button for earlier chats beside "New chat"', await h.page.evaluate(() => !!document.querySelector('.right-panel .chat-foot .chat-history-btn')));
  await ask('First question');
  await ask('Second question');
  let kept = await store();
  r.note('a chat is kept after its first answer', Array.isArray(kept) && kept.length === 1 && kept[0].title === 'First question' && kept[0].turns.length === 4, kept?.map?.((c) => [c.title, c.turns.length]));
  r.note('what is kept holds the questions and answers but not the document text', !JSON.stringify(kept).includes('PURPLE-ELEPHANT-42') && seen[0].some((m) => String(m.content).includes('PURPLE-ELEPHANT-42')), { sentToModel: seen[0].some((m) => String(m.content).includes('PURPLE-ELEPHANT-42')) });
  await h.page.evaluate(() => [...document.querySelectorAll('.right-panel .chat-foot button')].find((b) => /New chat/.test(b.textContent)).click());
  await wait(300);
  await ask('Another topic');
  kept = await store();
  r.note('"New chat" starts a second entry; the newest is first', kept.length === 2 && kept[0].title === 'Another topic' && kept[1].title === 'First question', kept.map((c) => c.title));
  // open the list
  await h.page.click('.right-panel .chat-history-btn');
  await wait(400);
  const rows = await h.page.evaluate(() => [...document.querySelectorAll('.chat-history-row')].map((x) => ({ title: x.querySelector('.chat-history-title').textContent, when: x.querySelector('.chat-history-when').textContent, current: x.classList.contains('current') })));
  const pop = await h.page.evaluate(() => { const m = document.querySelector('.chat-history').getBoundingClientRect(); return { top: m.top, bottom: m.bottom, left: m.left, right: m.right, win: [innerWidth, innerHeight] }; });
  r.note('the list shows both chats with when they were, the one on screen marked, inside the window', rows.length === 2 && rows[0].current && /Today/.test(rows[0].when) && /2 answers/.test(rows[1].when) && pop.top >= 0 && pop.bottom <= pop.win[1] && pop.right <= pop.win[0], { rows, pop });
  await h.shot('p11-chat-history');
  await h.page.click('.chat-history-row:nth-child(2)');
  await wait(400);
  const back = await chatText();
  r.note('picking an earlier chat puts its questions and answers back on screen', back.length === 4 && back[0] === 'First question' && back[1].startsWith('Answer to: First question') && back[3].startsWith('Answer to: Second question'), back);
  seen.length = 0;
  await ask('A follow-up');
  const sent = seen[0] ?? [];
  const contents = sent.map((m) => String(m.content));
  r.note('asking on in it sends the earlier talk and the document again', contents.some((c) => c === 'First question') && contents.some((c) => c.startsWith('Answer to: Second question')) && contents[contents.length - 1].includes('PURPLE-ELEPHANT-42') && contents[contents.length - 1].endsWith('A follow-up'), contents.map((c) => c.slice(0, 40)));
  kept = await store();
  r.note('the chat that was continued moves to the top, still one entry', kept.length === 2 && kept[0].title === 'First question' && kept[0].turns.length === 6, kept.map((c) => [c.title, c.turns.length]));
  // delete one
  await h.page.click('.right-panel .chat-history-btn');
  await wait(400);
  const del = await h.page.$('.chat-history-row:nth-child(2) .icon-btn');
  await h.page.hover('.chat-history-row:nth-child(2)');
  await del.click();
  await wait(400);
  kept = await store();
  r.note('the bin on a row deletes that chat only', kept.length === 1 && kept[0].title === 'First question' && (await h.page.evaluate(() => document.querySelectorAll('.chat-history-row').length)) === 1, kept.map((c) => c.title));
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('Escape closes the list', !(await h.page.evaluate(() => !!document.querySelector('.chat-history'))));

  // kept between runs, and a damaged file is survived
  await h.app.close();
  h = await launch({ userData, work, scale: 1.25 });
  await h.run('ai.panel');
  await wait(300);
  if (!(await h.page.$('.right-panel .chat-history-btn'))) { await h.run('ai.panel'); await wait(400); }
  await h.page.click('.right-panel .chat-history-btn');
  await wait(400);
  r.note('earlier chats are still there after closing and opening the app', (await h.page.evaluate(() => [...document.querySelectorAll('.chat-history-title')].map((x) => x.textContent))).join() === 'First question');
  // delete all
  await h.page.evaluate(() => document.querySelector('.chat-history-head button').click());
  await wait(500);
  await h.page.evaluate(() => [...document.querySelectorAll('.dialog button, .modal button, .overlay button')].find((b) => b.textContent.trim() === 'Delete all')?.click());
  await wait(600);
  kept = await h.page.evaluate(() => window.__lampnote.backend.storeGet('chats'));
  r.note('"Delete all" asks first, then empties the list', Array.isArray(kept) && kept.length === 0, kept);
  await h.app.close();
  fs.writeFileSync(path.join(userData, 'store', 'chats.json'), '[null, 5, {"id": 3}, {"id":"x","title":"Kept one","t":"soon","turns":[{"role":"user","text":"q"},{"role":"robot","text":"?"},{"role":"assistant","text":"a"}]}]');
  h = await launch({ userData, work, scale: 1.25 });
  await h.run('ai.panel');
  await wait(300);
  if (!(await h.page.$('.right-panel .chat-history-btn'))) { await h.run('ai.panel'); await wait(400); }
  await h.page.click('.right-panel .chat-history-btn');
  await wait(400);
  const survived = await h.page.evaluate(() => [...document.querySelectorAll('.chat-history-title')].map((x) => x.textContent));
  r.note('a damaged list of chats does not break the panel; the entries that make sense are shown', survived.join() === 'Kept one' && h.errors.length === 0, { survived, errors: h.errors.slice(0, 2) });
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
  server.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); } catch {}
}
r.done();
process.exit(0);
