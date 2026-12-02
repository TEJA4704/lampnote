// Typing speed in big files that are not Markdown (under the 24 MB "very large" line): a plain
// text file, a CSV in its Source view and a log in its Text view. Writes down open time and the
// time from a key press to the letter on screen.
//   npm run build && node scripts/perf-text.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, wait } from './lib/launch.mjs';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-perftext-'));
const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n';
// Both just under the line (24 MiB) past which a file is read in parts by the Rust core instead.
fs.writeFileSync(path.join(work, 'notes.txt'), lines(225_000, (i) => `Line ${i}: plain notes with no Markdown in them, just words to read and keep, about eighty letters.`));
fs.writeFileSync(path.join(work, 'table.csv'), 'id,name,value,note\n' + lines(370_000, (i) => `${i},name ${i},${(i * 37) % 100000},"note for row ${i}, with a comma"`));
fs.writeFileSync(path.join(work, 'server.log'), lines(300_000, (i) => `2026-12-02T09:${String(Math.floor(i / 6000) % 60).padStart(2, '0')}:00Z ${i % 100 ? 'INFO' : 'ERROR'} request ${i} handled in ${i % 400} ms`));
fs.writeFileSync(path.join(work, 'small.md'), '# Small\n');

const h = await launch({ work, open: 'small.md', scale: 1.25, settings: { autosave: false } });
// Two screen frames; a covered window draws no frames, so this gives up after a second.
const frame = () => h.page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 1000); }));
try {
  // small.md first: what one letter costs in a tiny file (two screen frames, about 33 ms, are part of every figure).
  for (const [name, mode] of [['small.md', null], ['notes.txt', null], ['table.csv', 'source'], ['server.log', 'source']]) {
    const size = fs.statSync(path.join(work, name)).size;
    const t0 = Date.now();
    await h.open(name);
    const openMs = Date.now() - t0;
    if (await h.page.evaluate(() => !!window.__lampnote.places.largeInfo(window.__lampnote.active()))) throw new Error(`${name} opened as a very large file; make it smaller`);
    if (mode) await h.run('view.mode', mode);
    await wait(500);
    await h.page.evaluate(() => {
      const v = window.__lampnote.active().view;
      const at = Math.floor(v.state.doc.length / 2);
      const line = v.state.doc.lineAt(at);
      v.dispatch({ selection: { anchor: line.to }, scrollIntoView: true });
      v.focus();
    });
    await wait(400);
    const times = [];
    for (let i = 0; i < 15; i++) {
      const s = Date.now();
      await h.page.keyboard.type('x');
      await frame();
      times.push(Date.now() - s);
    }
    for (let i = 0; i < 15; i++) await h.page.keyboard.press('Backspace');
    times.sort((a, b) => a - b);
    // At a person's pace: work that waits for a pause in typing runs in the gaps, and a letter
    // typed while it runs waits for it.
    const paced = [];
    for (let i = 0; i < 10; i++) {
      await wait(i % 2 ? 300 : 1100);
      const s = Date.now();
      await h.page.keyboard.type('y');
      await frame();
      paced.push(Date.now() - s);
    }
    for (let i = 0; i < 10; i++) await h.page.keyboard.press('Backspace');
    // The longest the page stood still in those gaps (a frozen page also freezes scrolling).
    const stall = await h.page.evaluate(async () => {
      let last = performance.now();
      let worst = 0;
      const end = last + 2500;
      const v = window.__lampnote.active().view;
      v.dispatch(v.state.replaceSelection('z'));
      while (performance.now() < end) {
        await new Promise((r) => setTimeout(r, 10));
        const now = performance.now();
        worst = Math.max(worst, now - last);
        last = now;
      }
      return Math.round(worst);
    });
    await h.page.keyboard.press('Backspace');
    const kind = await h.page.evaluate(() => window.__lampnote.active().kind.id);
    console.log(`${name.padEnd(11)} ${(size / 1048576).toFixed(1)} MB as ${kind}: opened in ${openMs} ms; a letter ${times[7]} ms (median), ${times[14]} ms at worst; at a person's pace ${Math.max(...paced)} ms at worst; longest freeze after a pause ${stall} ms`);
  }
  console.log('errors:', JSON.stringify(h.errors.slice(0, 3)));
  // The files are this script's own copies; saving them means closing asks nothing.
  await h.run('file.saveAll');
  await wait(1500);
  const left = await h.page.evaluate(() => ({
    dirty: window.__lampnote.docs.filter((d) => d.dirty).map((d) => d.title ?? d.path),
    modal: document.querySelector('.modal, [role="dialog"]')?.textContent?.slice(0, 200) ?? null,
  }));
  if (left.dirty.length || left.modal) console.log('before closing:', JSON.stringify(left));
} finally {
  await h.close();
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
