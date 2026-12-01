// Where does the time go? Records the page's own profile while typing in a large document and
// while editing one cell of a large table, and prints the functions that took the most time.
//   npx vite build --minify false && node scripts/perf-profile.mjs      (readable function names)
//   npm run build                                                        (afterwards: the normal build again)
// With the normal (minified) build the timings are right but the names are single letters.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, wait } from './lib/launch.mjs';

const para = 'Lorem ipsum dolor sit amet, **consectetur** adipiscing elit, sed do [eiusmod](https://example.com) tempor incididunt ut labore et dolore magna aliqua. ';
const book = '# Book\n\n' + Array.from({ length: 900 }, (_, s) => `## Section ${s + 1}\n\n` + Array.from({ length: 12 }, (_, p) => para.repeat(3) + `(${s + 1}.${p + 1})`).join('\n\n')).join('\n\n') + '\n';
const table = '# Table\n\n| # | Name | Value | Note |\n| --- | --- | --- | --- |\n' + Array.from({ length: 3000 }, (_, i) => `| ${i + 1} | name ${i + 1} | ${(i * 37) % 1000} | note for row ${i + 1} |`).join('\n') + '\n\nAfter the table.\n';
const which = process.argv[2] ?? 'both';
const h = await launch({ files: { 'book.md': book, 'table.md': table }, open: 'book.md', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
const client = await h.page.context().newCDPSession(h.page);
await client.send('Profiler.enable');
await client.send('Profiler.setSamplingInterval', { interval: 200 });
const frame = () => h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));

async function profiled(label, fn) {
  await client.send('Profiler.start');
  const t0 = Date.now();
  await fn();
  const ms = Date.now() - t0;
  const { profile } = await client.send('Profiler.stop');
  const dt = profile.timeDeltas;
  const self = new Map();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const total = new Map();
  profile.samples.forEach((id, i) => {
    const n = byId.get(id);
    const f = n.callFrame;
    const key = `${f.functionName || '(anonymous)'}  ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + dt[i] / 1000);
    // time including everything called from it, counted once per sample for each function on the stack
    const seen = new Set();
    for (let p = id; p !== undefined; p = parent.get(p)) {
      const pf = byId.get(p).callFrame;
      const k = `${pf.functionName || '(anonymous)'}  ${pf.url.split('/').pop()}:${pf.lineNumber + 1}`;
      if (seen.has(k)) continue;
      seen.add(k);
      total.set(k, (total.get(k) ?? 0) + dt[i] / 1000);
    }
  });
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${String(Math.round(v)).padStart(6)} ms  ${k}`);
  console.log(`\n===== ${label}: ${ms} ms in all =====\n-- own time --\n${top(self, 22).join('\n')}\n-- time including what it calls (app code only) --\n${top(new Map([...total].filter(([k]) => /index-|\.ts:|\.js:/.test(k) && !/^\(root\)|^\(program\)|^\(idle\)/.test(k))), 34).join('\n')}`);
}

try {
  if (which !== 'table') {
    await h.caret(Math.floor(book.length / 2));
    await frame();
    await wait(Number(process.env.SETTLE ?? 7000)); // let the background reading of the document finish first
    await profiled('typing 15 letters in the middle of a 4.8 MB document', async () => {
      for (let i = 0; i < 15; i++) {
        await h.page.keyboard.type('x');
        await frame();
      }
    });
  }
  if (which !== 'book') {
    await h.open('table.md');
    await wait(1500);
    const at = await h.page.evaluate(() => { const cells = document.querySelectorAll('.cm-table-wrap td'); const td = cells[cells.length - 6]; td?.scrollIntoView({ block: 'center' }); const b = td?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; });
    await wait(500);
    await profiled('editing one cell near the end of a 3,000-row table', async () => {
      await h.page.mouse.click(at.x, at.y);
      await wait(300);
      await h.page.keyboard.press('End');
      await h.page.keyboard.type('!');
      await h.page.keyboard.press('Tab');
      await frame();
    });
    await h.page.keyboard.press('Escape');
    await h.page.keyboard.press('Control+End');
    await frame();
    await profiled('typing 10 letters after the 3,000-row table', async () => {
      for (let i = 0; i < 10; i++) {
        await h.page.keyboard.type('x');
        await frame();
      }
    });
  }
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
process.exit(0);
