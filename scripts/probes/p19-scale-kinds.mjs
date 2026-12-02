// Probe: big files of each kind, under the 24 MB line where the Rust core takes over. How long
// each takes to open, and the longest the window stands still while it is scrolled, filtered,
// unfolded or edited. A view that is right but freezes for seconds is a fault too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('big files of each kind');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-scale-'));
const w = (name, text) => fs.writeFileSync(path.join(work, name), text);
const rep = (n, f) => { const out = new Array(n); for (let i = 0; i < n; i++) out[i] = f(i); return out.join(''); };

w('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rep(50000, (i) => `  <url>\n    <loc>https://example.org/page/${i}</loc>\n    <lastmod>2026-12-02</lastmod>\n    <priority>0.${i % 10}</priority>\n  </url>\n`) + '</urlset>\n');
w('big.yaml', rep(800, (s) => `section${s}:\n` + rep(50, (k) => `  key_${k}: value ${s}-${k}  # note\n`)));
w('big.json', '[\n' + rep(120000, (i) => `  {"id": ${i}, "name": "Name ${i}", "tags": ["a", "b"], "nested": {"x": ${i % 7}, "ok": ${i % 2 === 0}}}${i === 119999 ? '' : ','}\n`) + ']\n');
w('big.diff', rep(300, (f) => `diff --git a/src/file${f}.ts b/src/file${f}.ts\n--- a/src/file${f}.ts\n+++ b/src/file${f}.ts\n` + rep(8, (k) => `@@ -${k * 40 + 1},12 +${k * 40 + 1},13 @@ function part${k}()\n` + rep(6, (x) => `   const same${x} = ${x};\n`) + `-  const old = ${k};\n+  const now = ${k + 1};\n+  const added = true;\n` + rep(5, (x) => `   return same${x};\n`))));
w('big.html', '<html><head><title>Big page</title></head><body>\n' + rep(4000, (i) => `<h2>Section ${i}</h2>\n<p>Paragraph ${i} with some words in it, and <b>bold</b> and <i>italic</i> and a <a href="#s${i}">link</a>.</p>\n<ul><li>one</li><li>two</li></ul>\n`) + '</body></html>\n');
w('big.csv', 'id,name,city,score,note\n' + rep(330000, (i) => `${i},Name ${i},${['Pune', 'Leeds', 'Cork', 'Oslo'][i % 4]},${(i * 37) % 100000},"note for row ${i}, with a comma"\n`));
w('big.log', rep(280000, (i) => `2026-12-02T${String(9 + Math.floor(i / 60000)).padStart(2, '0')}:${String(Math.floor(i / 1000) % 60).padStart(2, '0')}:00Z ${i % 100 ? (i % 7 ? 'INFO' : 'DEBUG') : 'ERROR'} request ${i} handled in ${i % 400} ms\n`));
const sizes = Object.fromEntries(fs.readdirSync(work).map((f) => [f, (fs.statSync(path.join(work, f)).size / 1048576).toFixed(1) + ' MB']));
console.log('files:', JSON.stringify(sizes));

const h = await launch({ work, files: { 'small.md': '# Small\n' }, open: 'small.md', scale: 1.25, settings: { autosave: false } });
const t = rich(h);
// Do something, and say how long the window stood still at worst in the time after it.
const stall = async (act, watch = 2500) => {
  await h.page.evaluate((watch) => {
    window.__stall = { worst: 0, done: false };
    let last = performance.now();
    const end = last + watch;
    const tick = () => {
      const now = performance.now();
      window.__stall.worst = Math.max(window.__stall.worst, now - last);
      last = now;
      if (now < end) setTimeout(tick, 8);
      else window.__stall.done = true;
    };
    setTimeout(tick, 8);
  }, watch);
  const t0 = Date.now();
  await act();
  for (let i = 0; i < 400; i++) {
    const s = await Promise.race([h.page.evaluate(() => window.__stall), wait(20000).then(() => null)]);
    if (!s) return { worst: 20000, frozen: true };
    if (s.done) return { worst: Math.round(s.worst), took: Date.now() - t0 };
    await wait(100);
  }
  return { worst: -1 };
};
const openTimed = async (name, sel, ready) => {
  const t0 = Date.now();
  const done = await Promise.race([
    (async () => {
      await h.page.evaluate((f) => window.__lampnote.openFile(f).then(() => true), h.file(name));
      for (let i = 0; i < 600; i++) {
        if (await h.page.evaluate(([sel, ready]) => !!document.querySelector('.editor-host.active ' + sel) && (!ready || !!document.querySelector('.editor-host.active ' + ready)), [sel, ready])) return true;
        await wait(50);
      }
      return false;
    })(),
    wait(60000).then(() => false),
  ]);
  return { done, ms: Date.now() - t0 };
};
const mid = (sel) => t.L((sel) => { const b = document.querySelector('.editor-host.active ' + sel).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, sel);
const OPEN = 6000;
const STALL = 700;
try {
  // ---------------- XML: fifty thousand entries of one tag
  let o = await openTimed('sitemap.xml', '.tree', '.tree-row');
  r.note(`sitemap.xml (${sizes['sitemap.xml']}, 50,000 entries of one tag) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  let p = await mid('.tree-scroller');
  await h.page.mouse.move(p.x, p.y);
  let s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 900); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);
  s = await stall(async () => { await t.click(await t.center('.tv-filter', null)); await t.type('page/4999'); }, 4000);
  r.note('…a filter over it', s.worst < 1500, s);
  r.note('…finds its entries (11 of them hold "page/4999")', /· 11 found/.test(await t.status()), await t.status());
  await t.key('Escape');
  s = await stall(async () => { await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((b) => b.textContent === 'Unfold all').click()); }, 5000);
  r.note('…"Unfold all" over 200,000 parts', s.worst < 3000, s);

  // ---------------- YAML: forty thousand settings
  o = await openTimed('big.yaml', '.sheet', '.sheet-row');
  r.note(`big.yaml (${sizes['big.yaml']}, 40,000 settings) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  p = await mid('.sheet-scroller');
  await h.page.mouse.move(p.x, p.y);
  s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 1500); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);
  s = await stall(async () => {
    const v = await t.L(() => { const rows = document.querySelectorAll('.editor-host.active .sheet-row'); const b = [...rows].find((x) => x.getBoundingClientRect().top > 300)?.querySelector('.sheet-val').getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2 }; });
    await t.dbl(v);
    await t.type('changed');
    await t.key('Enter');
  }, 4000);
  r.note('…changing one setting', s.worst < 1500, s);
  const topAfter = await t.L(() => document.querySelector('.editor-host.active .sheet-scroller').scrollTop);
  r.note('…leaves the sheet where it was scrolled to', topAfter > 1000, topAfter);

  // ---------------- JSON: a hundred and twenty thousand objects
  o = await openTimed('big.json', '.tree', '.tree-row');
  r.note(`big.json (${sizes['big.json']}) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  p = await mid('.tree-scroller');
  await h.page.mouse.move(p.x, p.y);
  s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 900); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);
  await t.key('Home');
  await wait(300);
  s = await stall(async () => {
    await t.dbl(await t.center('.tree-val', 'Name 0', true));
    await t.type('Changed');
    await t.key('Enter');
  }, 5000);
  r.note('…changing one value in it', s.worst < 2500, s);
  r.note('…and the change is the only one', (await t.text()).startsWith('[\n  {"id": 0, "name": "Changed", "tags"'), (await t.text()).slice(0, 60));

  // ---------------- changes: 2,400 hunks in 300 files
  o = await openTimed('big.diff', '.diff-scroller', '.diff-row');
  r.note(`big.diff (${sizes['big.diff']}, 300 files) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  p = await mid('.diff-scroller');
  await h.page.mouse.move(p.x, p.y);
  s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 1500); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);

  // ---------------- a web page of 4,000 sections
  o = await openTimed('big.html', '.page-scroller', '.page-content h2');
  r.note(`big.html (${sizes['big.html']}) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  p = await mid('.page-scroller');
  await h.page.mouse.move(p.x, p.y);
  s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 1500); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);

  // ---------------- a table of 330,000 rows
  o = await openTimed('big.csv', '.tv', '.tv-row');
  r.note(`big.csv (${sizes['big.csv']}, 330,000 rows) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  p = await mid('.tv-scroller');
  await h.page.mouse.move(p.x, p.y);
  s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 3000); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);
  s = await stall(async () => { await t.dbl(await t.cellAt(await t.L(() => Number([...document.querySelectorAll('.editor-host.active .tv-row')].filter((x) => !x.hidden)[4].dataset.at)), 1)); await t.type('Changed'); await t.key('Enter'); }, 5000);
  r.note('…changing one cell in it', s.worst < 2000, s);
  s = await stall(async () => { await t.click(await t.center('.tv-filter', null)); await t.type('Name 3299'); }, 6000);
  r.note('…a filter over it, typed letter by letter', s.worst < 2500, s);
  r.note('…finds its rows', /of 330,000 rows shown/.test(await t.status()), await t.status());
  await t.key('Escape');
  await wait(600);
  s = await stall(async () => { await t.L(() => [...document.querySelectorAll('.editor-host.active .tv-h')].find((x) => x.textContent.includes('score')).click()); await wait(250); await t.menu('Largest first'); }, 8000);
  r.note('…sorting it by a number', s.worst < 4000, s);

  // ---------------- a log of 280,000 lines
  o = await openTimed('big.log', '.lv', '.lv-row');
  r.note(`big.log (${sizes['big.log']}, 280,000 lines) opens within ${OPEN / 1000} s`, o.done && o.ms < OPEN, `${o.ms} ms`);
  p = await mid('.lv-scroller');
  await h.page.mouse.move(p.x, p.y);
  s = await stall(async () => { for (let i = 0; i < 12; i++) { await h.page.mouse.wheel(0, 3000); await wait(40); } });
  r.note('…scrolling it never stops the window for long', s.worst < STALL, s);
  s = await stall(async () => { await t.click(await t.center('.lv-btn.lv-info', null)); }, 4000);
  r.note('…hiding a level', s.worst < 1500, s);
  s = await stall(async () => { await t.click(await t.center('.tv-filter', null)); await t.type('request 2799'); }, 6000);
  r.note('…a filter over it, typed letter by letter', s.worst < 2500, s);

  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await Promise.race([h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {}), wait(3000)]);
  const kill = setTimeout(() => process.exit(r.done() ? 1 : 0), 15000);
  await h.close();
  clearTimeout(kill);
  fs.rmSync(work, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
