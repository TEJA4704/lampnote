// Probe: close the document, switch documents, or turn AI off while an answer is still arriving.
// A stand-in server on this computer plays the AI service and answers slowly; no real service or key is used.
import http from 'node:http';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('AI answer in progress');
let open = 0;
let aborted = 0;
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'slow-chat' }] })); }
    if (req.url === '/v1/chat/completions') {
      open++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      let i = 0;
      // A question with SLOWSTART in it gets its first word only after 5.5 seconds, as a model that is still loading does.
      const startAt = Date.now() + (/SLOWSTART/.test(b) ? 5500 : 0);
      const t = setInterval(() => {
        if (Date.now() < startAt) return;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `word${i++} ` } }] })}\n\n`);
        if (i > 70) { clearInterval(t); res.write('data: [DONE]\n\n'); res.end(); open--; }
      }, 70);
      res.on('close', () => { if (i <= 70) { aborted++; open--; } clearInterval(t); });
      return;
    }
    res.writeHead(404); res.end();
  });
});
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const h = await launch({ files: { 'ai.md': '# AI\n\nAsk about this.\n', 'other.md': '# Other\n\nUntouched text.\n' }, open: 'ai.md', scale: 1.25 });
const panel = () => h.page.evaluate(() => document.querySelector('.right-panel')?.innerText ?? '');
const ask = async (q) => {
  await h.page.fill('.right-panel .chat-input textarea', q);
  await h.page.press('.right-panel .chat-input textarea', 'Enter');
};
try {
  await h.page.evaluate(async (address) => {
    const L = window.__lampnote;
    await L.backend.setAiKey('custom', 'made-up-key-for-the-test');
    L.setSetting('aiCustomUrl', address);
    L.setSetting('aiProvider', 'custom');
    L.setSetting('aiModel', 'slow-chat');
    L.run('ai.panel');
  }, `http://127.0.0.1:${server.address().port}/v1`);
  await wait(900);
  // the waiting sign, before the first word
  await ask('SLOWSTART please');
  await wait(1200);
  const w1 = await h.page.evaluate(() => { const w = document.querySelector('.right-panel .chat-wait'); const d = w?.querySelector('.chat-wait-dots i'); return w ? { text: w.querySelector('.chat-wait-text').textContent, dots: w.querySelectorAll('.chat-wait-dots i').length, moving: getComputedStyle(d).animationName, y1: d.getBoundingClientRect().top } : null; });
  await wait(330);
  const y2 = await h.page.evaluate(() => document.querySelector('.right-panel .chat-wait-dots i')?.getBoundingClientRect().top);
  r.note('while waiting for the first word: three dots that move, and the word "Thinking"', !!w1 && w1.dots === 3 && w1.text === 'Thinking' && w1.moving === 'chat-wait-bounce', { ...w1, y2 });
  await h.shot('p7c-waiting');
  await wait(3300);
  const w2 = await h.page.evaluate(() => document.querySelector('.right-panel .chat-wait-text')?.textContent);
  r.note('after a few seconds it says how long it has been', /^Thinking · [4-8] s$/.test(w2 ?? ''), w2);
  await wait(2600);
  const w3 = await h.page.evaluate(() => ({ wait: !!document.querySelector('.right-panel .chat-wait'), text: document.querySelector('.right-panel .chat')?.innerText.slice(0, 80) }));
  r.note('the waiting sign goes when the first word arrives', !w3.wait && /word0/.test(w3.text ?? ''), w3);
  await wait(6500);
  await h.page.evaluate(() => [...document.querySelectorAll('.right-panel .chat-foot button')].find((x) => /New chat/.test(x.textContent))?.click());
  await wait(300);
  await ask('Tell me a long story');
  await wait(1500);
  let text = await panel();
  r.note('the answer arrives word by word', /word5 /.test(text) && !/word60 /.test(text), text.replace(/\s+/g, ' ').slice(-120));
  // close the document it is about
  await h.run('file.close');
  await wait(400);
  await h.open('other.md');
  const other = await h.text();
  await wait(2500);
  text = await panel();
  r.note('closing the document while the answer arrives: no errors, the other document is untouched', h.errors.length === 0 && (await h.text()) === other, { errors: h.errors.slice(0, 2), tail: text.replace(/\s+/g, ' ').slice(-80) });
  await wait(3000);
  // stop button
  await ask('Another long one');
  await wait(900);
  const stop = await h.page.evaluate(() => { const b = [...document.querySelectorAll('.right-panel button')].find((x) => /stop/i.test(x.textContent + ' ' + (x.title ?? '') + ' ' + (x.getAttribute('aria-label') ?? ''))); if (b) b.click(); return !!b; });
  await wait(900);
  const a1 = await panel();
  await wait(1200);
  const a2 = await panel();
  r.note('Stop ends the answer: no more words arrive, and the service is told to stop', stop && a1 === a2 && aborted >= 1, { stop, aborted, still: a1 !== a2 });
  // turn AI off mid-answer
  await ask('Third');
  await wait(700);
  await h.page.evaluate(() => window.__lampnote.setSetting('aiProvider', 'off'));
  await wait(1500);
  r.note('turning AI off in the middle of an answer: no errors', h.errors.length === 0, h.errors.slice(0, 2));
  // close the panel mid-answer, and quit-like: close all documents
  await h.page.evaluate(() => { const L = window.__lampnote; L.setSetting('aiProvider', 'custom'); });
  await wait(400);
  await ask('Fourth');
  await wait(600);
  await h.run('ai.panel');
  await wait(1200);
  r.note('hiding the AI panel in the middle of an answer: no errors', h.errors.length === 0, h.errors.slice(0, 2));
  r.note('answers left running on the stand-in service at the end (info)', null, { open, aborted });
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 400));
} finally {
  await Promise.race([h.close(), wait(8000)]);
  server.close();
}
r.done();
process.exit(0);
