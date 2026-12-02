// How large a text file does the app handle today? Opens CSV files of growing size as plain
// documents and writes down open time, memory, and typing delay.
//   node scripts/perf-bigfile.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, wait } from './lib/launch.mjs';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-big-'));
const make = (name, rows) => {
  const out = fs.createWriteStream(path.join(work, name));
  out.write('id,name,value,date,note\n');
  let chunk = '';
  for (let i = 1; i <= rows; i++) {
    chunk += `${i},name ${i},${(i * 37) % 100000},2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')},"note for row ${i}, with a comma"\n`;
    if (i % 20000 === 0) { out.write(chunk); chunk = ''; }
  }
  out.write(chunk);
  return new Promise((res) => out.end(res));
};
const sizes = { 'rows-100k.csv': 100000, 'rows-300k.csv': 300000, 'rows-600k.csv': 600000, 'rows-900k.csv': 900000 };
for (const [name, rows] of Object.entries(sizes)) await make(name, rows);
fs.writeFileSync(path.join(work, 'small.md'), '# Small\n');

const h = await launch({ work, open: 'small.md', scale: 1.25, settings: { autosave: false } });
const mem = async () => Math.round((await h.app.evaluate(({ app }) => app.getAppMetrics().reduce((n, p) => n + (p.memory?.workingSetSize ?? 0), 0))) / 1024);
const frame = () => h.page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
try {
  console.log(`start: ${await mem()} MB`);
  for (const name of Object.keys(sizes)) {
    const mb = (fs.statSync(path.join(work, name)).size / 1048576).toFixed(1);
    const t0 = Date.now();
    let opened = 'ok';
    try {
      await Promise.race([
        h.page.evaluate((f) => window.__lampnote.openFile(f).then((d) => (d ? 'ok' : 'refused')), h.file(name)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('no answer after 90 s')), 90000)),
      ]).then((r) => (opened = r));
    } catch (e) {
      opened = String(e.message).slice(0, 80);
    }
    const openMs = Date.now() - t0;
    const said = await h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.slice(0, 90))).catch(() => []);
    if (opened !== 'ok' || (await h.page.evaluate((n) => window.__lampnote.active()?.title !== n, name))) {
      console.log(`${name} (${mb} MB, ${sizes[name].toLocaleString()} rows): NOT OPENED after ${openMs} ms — ${opened} ${JSON.stringify(said)}`);
      continue;
    }
    await frame();
    const shownMs = Date.now() - t0;
    await h.caret(Math.floor(fs.statSync(path.join(work, name)).size / 2));
    await frame();
    const times = [];
    for (let i = 0; i < 10; i++) { const t = Date.now(); await h.page.keyboard.type('x'); await frame(); times.push(Date.now() - t); }
    times.sort((a, b) => a - b);
    const endMs = await (async () => { const t = Date.now(); await h.page.keyboard.press('Control+End'); await frame(); return Date.now() - t; })();
    const findMs = await (async () => { const t = Date.now(); const n = await h.page.evaluate(() => { const s = window.__lampnote.active().view.state.doc.toString(); return s.indexOf('name 99999,'); }); return [Date.now() - t, n > 0]; })();
    console.log(`${name} (${mb} MB, ${sizes[name].toLocaleString()} rows): on screen after ${shownMs} ms; typing ${times[5]} ms a letter (worst ${times[9]}); jump to end ${endMs} ms; a plain search ${findMs[0]} ms; memory ${await mem()} MB`);
    await h.page.evaluate(() => window.__lampnote.run('file.close'));
    await wait(300);
    await h.page.evaluate(() => [...document.querySelectorAll('.dialog button, .modal button, .overlay button')].find((b) => /Don.t save/.test(b.textContent))?.click());
    await wait(800);
  }
} finally {
  await Promise.race([h.close(), wait(10000)]);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
}
process.exit(0);
