// Family 7 (rare): things happening at the same moment. Another program writing the file while it is being
// typed in, switching views and tabs quickly, saving many times at once, closing a document while the AI
// is still answering.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('things happening at once');
const body = (n) => `# Doc ${n}\n\nParagraph of document ${n}.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n\`\`\`mermaid\ngraph LR\nA-->B\n\`\`\`\n\nEnd ${n}.\n`;
const files = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`d${i}.md`, body(i)]));
files['race.md'] = '# Race\n\nLine A.\n\nLine B.\n\nLine C.\n\nLine D.\n';
files['auto.md'] = '# Auto\n\n';
files['ai.md'] = '# AI\n\nAsk about this.\n';
const h = await launch({ files, open: 'd0.md', scale: 1.25, settings: { textWidth: 'full', autosave: true, autosaveDelay: 400 } });
const key = (k) => h.page.keyboard.press(k);
const disk = (n) => fs.readFileSync(h.file(n), 'utf8');
const litter = () => fs.readdirSync(h.work).filter((f) => /lampnote-tmp/.test(f));
try {
  // --- typing while autosave runs every 0.4 s ---
  await h.open('auto.md');
  await key('Control+End');
  const typed = 'The quick brown fox jumps over the lazy dog. '.repeat(12);
  await h.page.keyboard.type(typed, { delay: 9 });
  await wait(1500);
  r.note('typing for several seconds while autosave keeps saving: the file ends up exactly as typed', disk('auto.md') === '# Auto\n\n' + typed && (await h.text()) === '# Auto\n\n' + typed, { disk: disk('auto.md').length, want: 9 + typed.length });
  r.note('…and no temporary files are left', litter().length === 0, litter());

  // --- Ctrl+S many times at once ---
  await h.page.keyboard.type('more');
  for (let i = 0; i < 8; i++) await key('Control+s');
  await wait(900);
  r.note('Ctrl+S eight times in a row: saved once correctly, nothing left over', disk('auto.md').endsWith('more') && litter().length === 0 && !(await h.page.evaluate(() => window.__lampnote.active().dirty)));

  // --- another program rewrites the file again and again while I type on another line ---
  await h.open('race.md');
  await h.caret('Line A.');
  let stop = false;
  let writes = 0;
  const writer = (async () => {
    while (!stop) {
      await wait(180);
      try {
        // what an AI coding tool does: read the file, change its own line, write it back
        const cur = fs.readFileSync(h.file('race.md'), 'utf8');
        writes++;
        fs.writeFileSync(h.file('race.md'), cur.replace(/Line D\.( \(agent \d+\))?/, `Line D. (agent ${writes})`));
      } catch {}
    }
  })();
  await h.page.keyboard.type('MINE-0123456789-ABCDEFGHIJ-KLMNOPQRST ', { delay: 45 });
  stop = true;
  await writer;
  await wait(1800);
  const final = await h.text();
  const st = await h.page.evaluate(() => { const d = window.__lampnote.active(); return { dirty: d.dirty, conflict: d.conflict != null }; });
  const mineOk = final.includes('MINE-0123456789-ABCDEFGHIJ-KLMNOPQRST Line A.');
  r.note(`another program rewrote the file ${writes} times while I typed: my typing is whole and in order`, mineOk, JSON.stringify(final.split('\n')[2]));
  r.note('…its changes are there too, or the app says there is a clash; nothing is silently dropped', st.conflict || /Line D\. \(agent \d+\)/.test(final), { st, lineD: final.split('\n')[8] });
  await wait(1200);
  if (!st.conflict) r.note('…and the file on disk ends up equal to what the screen shows', disk('race.md') === (await h.text()), { disk: disk('race.md').split('\n')[2].slice(0, 30), dirty: await h.page.evaluate(() => window.__lampnote.active().dirty) });

  // --- a file replaced the way many editors save: delete, then write anew ---
  await h.open('d5.md');
  for (let i = 0; i < 5; i++) {
    fs.unlinkSync(h.file('d5.md'));
    fs.writeFileSync(h.file('d5.md'), body(5).replace('End 5.', `End 5, version ${i}.`));
    await wait(140);
  }
  await wait(1500);
  const d5 = await h.page.evaluate(() => { const d = window.__lampnote.active(); return { text: d.view.state.doc.toString(), deleted: !!d.deletedOnDisk, dirty: d.dirty }; });
  r.note('a file deleted and written again five times quickly ends up showing the last version, not "deleted"', d5.text.includes('End 5, version 4.') && !d5.deleted && !d5.dirty, { deleted: d5.deleted, dirty: d5.dirty, tail: d5.text.slice(-24) });

  // --- switching views quickly ---
  await h.open('d1.md');
  const before = await h.text();
  for (let i = 0; i < 36; i++) await h.page.evaluate((m) => window.__lampnote.run('view.mode', m), ['live', 'read', 'source'][i % 3]);
  await wait(900);
  await h.run('view.mode', 'live');
  await wait(400);
  r.note('switching between the three views 36 times without a pause: no errors, text unchanged', h.errors.length === 0 && (await h.text()) === before, h.errors.slice(0, 2));
  // typing straight after a switch
  await h.run('view.mode', 'source');
  await h.run('view.mode', 'live');
  await h.caret('Paragraph of document 1.');
  await h.page.keyboard.type('Z');
  r.note('typing right after switching views goes into the document', (await h.text()).includes('ZParagraph of document 1.'));
  await key('Control+z');

  // --- switching tabs quickly, then typing ---
  for (let i = 0; i < 6; i++) await h.open(`d${i}.md`);
  for (let i = 0; i < 40; i++) await key('Control+Tab');
  await wait(500);
  const cur = await h.page.evaluate(() => window.__lampnote.active().title);
  await h.page.evaluate(() => window.__lampnote.active().view.focus());
  await key('Control+End');
  await h.page.keyboard.type('TABTEST');
  await wait(300);
  const where = await h.page.evaluate(() => window.__lampnote.docs.filter((d) => d.view.state.doc.toString().includes('TABTEST')).map((d) => d.title));
  r.note('after 40 quick tab switches, typing lands only in the tab that is in front', where.length === 1 && where[0] === cur, { cur, where });
  await key('Control+z');
  await wait(700);

  // --- opening the same file many times at once ---
  await h.page.evaluate((f) => Promise.all(Array.from({ length: 12 }, () => window.__lampnote.openFile(f))), h.file('d3.md'));
  await wait(400);
  r.note('the same file asked for twelve times at once is one tab', (await h.page.evaluate(() => window.__lampnote.docs.filter((d) => d.title === 'd3.md').length)) === 1);

  // --- undo and redo many times ---
  await h.open('d2.md');
  const orig = await h.text();
  await h.caret('Paragraph of document 2.');
  for (let i = 0; i < 30; i++) { await h.page.keyboard.type(String(i % 10)); await wait(i % 5 === 0 ? 520 : 5); }
  const full = await h.text();
  for (let i = 0; i < 40; i++) await key('Control+z');
  await wait(200);
  const undone = (await h.text()) === orig;
  for (let i = 0; i < 40; i++) await key('Control+y');
  await wait(200);
  r.note('40 undos return to the original and 40 redos return to the typed text', undone && (await h.text()) === full, { undone, redone: (await h.text()) === full });
  for (let i = 0; i < 40; i++) await key('Control+z');
  await wait(900);

  // --- closing a document while the AI is still answering ---
  let finishStream = () => {};
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'slow-chat' }] })); }
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        let i = 0;
        const t = setInterval(() => {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `word${i++} ` } }] })}\n\n`);
          if (i > 60) { clearInterval(t); res.write('data: [DONE]\n\n'); res.end(); }
        }, 80);
        finishStream = () => { clearInterval(t); try { res.end(); } catch {} };
        req.on('close', () => clearInterval(t));
        return;
      }
      res.writeHead(404); res.end();
    });
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  try {
    await h.open('ai.md');
    await h.page.evaluate(async (address) => {
      const L = window.__lampnote;
      await L.backend.setAiKey('custom', 'made-up-key-for-the-test');
      L.setSetting('aiCustomUrl', address);
      L.setSetting('aiProvider', 'custom');
      L.setSetting('aiModel', 'slow-chat');
      L.run('ai.panel');
    }, `http://127.0.0.1:${server.address().port}/v1`);
    await wait(700);
    await h.page.fill('.right-panel .chat-input textarea', 'Tell me a long story');
    await h.page.press('.right-panel .chat-input textarea', 'Enter');
    await wait(1200);
    const streaming = await h.page.evaluate(() => document.querySelector('.right-panel')?.textContent.includes('word3'));
    // close the document it is about, and switch to another one, while words still arrive
    await h.page.evaluate(() => window.__lampnote.run('file.close'));
    await wait(300);
    await h.open('d4.md');
    const d4 = await h.text();
    await wait(2500);
    r.note('closing the document while the AI is still answering: no errors, and no other document is touched', h.errors.length === 0 && (await h.text()) === d4, { streaming, errors: h.errors.slice(0, 2) }); // whether words really arrive is checked in p7c-ai-close.mjs
    // ask again and change the model/provider mid-answer
    await h.page.fill('.right-panel .chat-input textarea', 'Again');
    await h.page.press('.right-panel .chat-input textarea', 'Enter');
    await wait(600);
    await h.page.evaluate(() => window.__lampnote.setSetting('aiProvider', 'off'));
    await wait(1200);
    r.note('turning AI off in the middle of an answer: no errors', h.errors.length === 0, h.errors.slice(0, 2));
  } finally {
    finishStream();
    server.close();
  }

  // --- changing the zoom and the window size while typing ---
  await h.open('d0.md');
  await h.caret('Paragraph of document 0.');
  const resize = (async () => { for (let i = 0; i < 10; i++) { await h.app.evaluate(({ BrowserWindow }, i) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(900 + (i % 2) * 300, 640 + (i % 3) * 60); }, i); await h.page.evaluate((z) => window.__lampnote.setSetting('zoom', z), [90, 110, 125, 100][i % 4]); await wait(90); } })();
  await h.page.keyboard.type('resizing while typing ', { delay: 30 });
  await resize;
  await h.page.evaluate(() => window.__lampnote.setSetting('zoom', 100));
  await wait(400);
  r.note('typing while the window is resized and zoomed: every letter arrives in order', (await h.text()).includes('resizing while typing Paragraph of document 0.'), (await h.text()).split('\n')[2]);
  r.note('no errors in the console at the end', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
