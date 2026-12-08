// Takes the PDF pictures used in README.md, from a PDF that Lampnote itself makes out of
// docs/demo/garden.md (so no private document is ever shown). Runs out of sight, like the probes.
//   npm run build && node scripts/readme-pdf-shots.mjs
// Writes docs/demo/garden.pdf, and docs/screenshots/pdf-*.png and pdf-tour.gif (the animation
// needs ffmpeg on PATH, or FFMPEG naming it).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, wait } from './lib/launch.mjs';
import { epdf } from './lib/epdf.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs', 'screenshots');
const [W, H] = (process.env.LAMPNOTE_SHOT_SIZE || '1360x860').split('x').map(Number);
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pdfshots-'));
fs.writeFileSync(path.join(userData, 'window.json'), JSON.stringify({ x: 20, y: 20, width: W, height: H, maximized: false }));
const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-frames-'));

const h = await launch({
  files: { 'garden.md': fs.readFileSync(path.join(root, 'docs', 'demo', 'garden.md')) },
  open: 'garden.md',
  userData,
  settings: { appearance: 'light', lightTheme: 'paper', textWidth: 'wide', sidebar: false, aiProvider: 'off', autosave: false },
});
const E = epdf(h);
const mouse = h.page.mouse;
const run = (id) => h.page.evaluate((i) => window.__lampnote.run(i), id);
/** A picture of the window, without notes ("PDF saved.") in it. */
const shot = async (name) => {
  await h.page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await h.page.screenshot({ path: path.join(out, name) });
};
const theme = async (id) => {
  await run('theme.' + id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase()));
  await wait(1200);
  await E.ready(20000);
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 15000);
  await wait(1500);
};
/** Every place a word is drawn on a page: its box on the screen. */
const hits = async (text, pageIndex = 0) => {
  const boxes = await E.V(`return (async () => { const s = v.get('search'); await s.search({ text: a[0], matchCase: true }); const hs = s.listHits().filter((x) => x.pageIndex === a[1]); s.clear(); return hs.map((x) => x.bounds); })()`, [text, pageIndex]);
  const onScreen = [];
  for (const b of boxes ?? []) onScreen.push(await E.onScreen(pageIndex, b));
  return onScreen.filter(Boolean);
};
// A pointer drawn into the page for the animation (a screenshot has none).
const pointer = (x, y, kind = 'arrow') =>
  h.page.evaluate(([x, y, kind]) => {
    let p = document.getElementById('__shot-pointer');
    if (!p) {
      p = document.createElement('div');
      p.id = '__shot-pointer';
      Object.assign(p.style, { position: 'fixed', zIndex: 99999, pointerEvents: 'none', width: '18px', height: '26px' });
      document.body.append(p);
    }
    p.innerHTML =
      kind === 'beam'
        ? '<svg width="12" height="22" viewBox="0 0 12 22"><path d="M2 1h3l1 1 1-1h3M6 2v18M2 21h3l1-1 1 1h3" fill="none" stroke="#fff" stroke-width="3"/><path d="M2 1h3l1 1 1-1h3M6 2v18M2 21h3l1-1 1 1h3" fill="none" stroke="#000" stroke-width="1.3"/></svg>'
        : kind === 'cross'
          ? '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M11 1v20M1 11h20" stroke="#fff" stroke-width="3.5"/><path d="M11 1v20M1 11h20" stroke="#000" stroke-width="1.4"/></svg>'
          : '<svg width="18" height="26" viewBox="0 0 18 26"><path d="M1 1v20l5-5 3.5 8 3-1.4L9 15h7z" fill="#000" stroke="#fff" stroke-width="1.4"/></svg>';
    const dx = kind === 'arrow' ? 1 : kind === 'beam' ? 6 : 11;
    const dy = kind === 'arrow' ? 1 : 11;
    p.style.left = `${x - dx}px`;
    p.style.top = `${y - dy}px`;
    p.style.display = '';
  }, [x, y, kind]);
const hidePointer = () => h.page.evaluate(() => document.getElementById('__shot-pointer')?.remove());
let n = 0;
const frame = async (times = 1) => {
  await h.page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  const buf = await h.page.screenshot();
  for (let i = 0; i < times; i++) fs.writeFileSync(path.join(frames, `f${String(n++).padStart(4, '0')}.png`), buf);
};
/** A drag drawn frame by frame, with the pointer. */
async function dragFrames(a, b, steps, kind) {
  await mouse.move(a.x, a.y);
  await pointer(a.x, a.y, kind);
  await frame(3);
  await mouse.down();
  for (let i = 1; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const y = a.y + ((b.y - a.y) * i) / steps;
    await mouse.move(x, y);
    await pointer(x, y, kind);
    await wait(60);
    await frame();
  }
  await mouse.up();
  await wait(400);
}

try {
  await h.page.waitForFunction(() => !!window.__lampnote.active(), null, { timeout: 60000 });
  await wait(2500); // the diagram and the maths are drawn
  // Lampnote makes the PDF itself.
  const pdf = path.join(h.work, 'garden.pdf');
  await h.app.evaluate((_e, f) => (globalThis.__pick = f), pdf);
  await run('share.pdf');
  for (let i = 0; i < 60 && !(fs.existsSync(pdf) && fs.statSync(pdf).size > 1000); i++) await wait(500);
  await wait(800);
  fs.copyFileSync(pdf, path.join(root, 'docs', 'demo', 'garden.pdf'));
  await h.open('garden.pdf');
  await E.ready(30000);
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 15000);
  await wait(1500);
  await mouse.move(5, H - 5);

  await shot('pdf-reading.png');

  // A drag from the tip box into the table: the box, the line under it, the heading, then the
  // table row by row, as it is read.
  const from = (await hits('Four'))[0];
  const toRow = (await hits('Often')).sort((p, q) => p.y - q.y)[1]; // the lettuce row
  const start = { x: from.x + 1, y: from.y + from.h / 2 };
  const end = { x: toRow.x + toRow.w - 1, y: toRow.y + toRow.h / 2 };
  await dragFrames(start, end, 18, 'beam');
  await frame(14);
  await hidePointer();
  await shot('pdf-select.png');
  await E.V(`v.get('selection').clear(); return true`);

  // Select an area around the diagram (lower on page 1): Copy picture, Copy text, Save
  // picture under it.
  const o0 = await E.origin();
  const heading = (await hits('A season at a glance'))[0];
  if (!heading) throw new Error('the heading above the diagram was not found');
  await E.V(`v.get('stage').scrollBy({ top: a, behavior: 'instant' }); return true`, heading.y - o0.y - 70);
  await wait(1200);
  const head = (await hits('A season at a glance'))[0];
  const below = (await hits('How much water'))[0];
  const table = (await hits('Plant'))[0] ?? head;
  if (!head || !below) throw new Error('the diagram was not found on the screen');
  const box = { left: table.x - 6, top: head.y + head.h + 14, right: table.x + 668, bottom: below.y - 16 };
  await E.click('Select an area (copy it as a picture, or its text)');
  await wait(400);
  await dragFrames({ x: box.left, y: box.top }, { x: box.right, y: box.bottom }, 14, 'cross');
  await hidePointer();
  await wait(500);
  await frame(16);
  await shot('pdf-area.png');
  await h.page.keyboard.press('Escape');
  await h.page.keyboard.press('Escape');
  await wait(400);

  // The pages in a dark theme's colours, from the top (the diagram's labels are small pictures
  // in a PDF Lampnote exports, and pictures keep their colours).
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await theme('midnight');
  await E.V(`v.get('stage').goToPage(0, { behavior: 'instant' }); return true`);
  await wait(800);
  await shot('pdf-midnight.png');
  await frame(14);

  // The animation: the frames, joined.
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  const o = await E.origin();
  const crop = `crop=${Math.round(Math.min(W, o.w))}:${Math.round(Math.min(H - o.y, o.h))}:${Math.round(o.x)}:${Math.round(o.y)}`;
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-framerate', '8', '-i', path.join(frames, 'f%04d.png'), '-vf', `${crop},scale=900:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=96:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0', path.join(out, 'pdf-tour.gif')], { stdio: 'inherit' });
  console.log('pictures written to', out);
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  fs.rmSync(frames, { recursive: true, force: true });
}
