// Probe (6 Dec 2026, the owner: "Can we have select and copy option for the letters or contents or
// diagrams whatever we have?"). "Select an area" in the PDF bar: drag a box on a page, then Copy
// picture (the box as it looks), Copy text (the words in it, in reading order, the watermark left
// out) or Save image. With the real mouse; the clipboard is a stand-in, so nothing here reaches the
// clipboard of the person at this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('selecting an area of a PDF, and copying it');

const T = (x, y, s, size = 14) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;
// Two columns of words, a diagonal watermark across them, and a filled square (a "diagram").
const content = [
  `q 0.85 g BT /F1 60 Tf 0.848 -0.53 0.53 0.848 140 700 Tm (WATERMARK) Tj ET Q`,
  T(72, 740, 'Left one alpha'),
  T(72, 718, 'Left two beta'),
  T(72, 696, 'Left three gamma'),
  T(330, 740, 'Right one delta'),
  T(330, 718, 'Right two epsilon'),
  `0.2 0.4 0.8 rg 330 520 120 120 re f`,
].join('\n');
const objs = {
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  5: `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
};
let pdf = '%PDF-1.7\n';
const off = {};
for (let n = 1; n <= 5; n++) {
  off[n] = pdf.length;
  pdf += `${n} 0 obj\n${objs[n]}\nendobj\n`;
}
const xref = pdf.length;
pdf += `xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(off[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

const SAMPLE = process.env.LAMPNOTE_SAMPLE_PDF ?? path.join(os.homedir(), 'Downloads', 'Think-in-Patterns-sample.pdf');
const files = { 'area.pdf': Buffer.from(pdf, 'latin1') };
const haveSample = fs.existsSync(SAMPLE);
if (haveSample) files['sample.pdf'] = fs.readFileSync(SAMPLE);

const h = await launch({ files, open: 'area.pdf', scale: 1.25, settings: { autosave: false, sidebar: false } });
const E = epdf(h);
await h.page.evaluate(() => {
  window.__copied = [];
  const stand = {
    writeText: (t) => (window.__copied.push({ text: String(t) }), Promise.resolve()),
    write: async (items) => {
      for (const it of items) for (const type of it.types) window.__copied.push({ type, size: (await it.getType(type)).size });
    },
    readText: () => Promise.resolve(''),
    read: () => Promise.resolve([]),
  };
  Object.defineProperty(navigator, 'clipboard', { value: stand, configurable: true });
});
const flat = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const copied = () => h.page.evaluate(() => window.__copied);
const toasts = () => h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()).join(' | '));
const mouse = h.page.mouse;
/** Drag a box on page `i` between two points in page space (points from the top-left). */
async function box(i, a, b) {
  const p = await E.onScreen(i, { x: a.x, y: a.y, width: 1, height: 1 });
  const q = await E.onScreen(i, { x: b.x, y: b.y, width: 1, height: 1 });
  await h.drag({ x: p.x, y: p.y }, { x: q.x, y: q.y }, 10);
  await wait(500);
}
const snapshot = () => E.V(`const s = v.get('render').getSnapshot(); return s && { rect: s.rect };`);

try {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
  await wait(600);

  // The button is in the bar, by its name.
  r.note('"Select an area" is in the PDF bar', !!(await E.control('Select an area (copy it as a picture, or its text)')));
  await E.click('Select an area (copy it as a picture, or its text)');
  await wait(300);
  r.note('…a click takes it up (the tool in hand)', (await E.V(`return v.get('interaction').getActiveToolId()`)) === 'snapshot');

  // A box around the left column, across the watermark.
  await box(0, { x: 60, y: 40 }, { x: 300, y: 104 });
  r.note('a box dragged on the page is held', !!(await snapshot()), await snapshot());
  const shown = await E.shown();
  r.note('…and under it: Copy picture, Copy text, Save picture', ['Copy picture', 'Copy text', 'Save picture'].every((n) => shown.includes(n)), shown.filter((n) => /Copy|Save/.test(n)));
  await h.page.evaluate(() => (window.__copied = []));
  await E.click('Copy text');
  await E.until(async () => (await copied()).length > 0, 4000);
  let c = await copied();
  r.note('Copy text: the words in the box, line by line, without the watermark or the other column', flat(c[0]?.text) === 'Left one alpha Left two beta Left three gamma' && !/WATERMARK|Right/.test(c[0]?.text ?? ''), c[0]);
  r.note('…and it says so', /Copied the text in the area \(9 words\)/.test(await toasts()), await toasts());
  await h.page.evaluate(() => (window.__copied = []));
  await E.click('Copy picture');
  await E.until(async () => (await copied()).length > 0, 6000);
  c = await copied();
  r.note('Copy picture: a PNG of the box, and it says so', c[0]?.type === 'image/png' && c[0].size > 500 && /Copied the area as a picture/.test(await toasts()), c);

  // A box over the square alone: no words in it.
  await box(0, { x: 320, y: 145 }, { x: 460, y: 280 });
  await h.page.evaluate(() => (window.__copied = []));
  await E.click('Copy text');
  await wait(600);
  r.note('a box over a picture alone: Copy text copies nothing and says why', (await copied()).length === 0 && /no words in this area/.test(await toasts()), await toasts());

  // Esc lets the box go (the tool stays in hand); a second click on the button puts the tool down.
  await h.page.keyboard.press('Escape');
  await wait(300);
  r.note('Esc lets the box go, and the tool stays in hand for the next box', !(await snapshot()) && (await E.V(`return v.get('interaction').getActiveToolId()`)) === 'snapshot');
  await E.click('Select an area (copy it as a picture, or its text)');
  await wait(300);
  r.note('a second click on the button puts the tool down', (await E.V(`return v.get('interaction').getActiveToolId()`)) !== 'snapshot');

  // The owner's book: the "Meet the crew" page, the robot Bit's picture and its name.
  if (haveSample) {
    await h.open('sample.pdf');
    await E.ready(30000);
    await E.V(`v.get('stage').goToPage(5, { behavior: 'instant' }); return true`);
    await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 15000);
    await wait(1000);
    const bit = await E.V(`return (async () => { const s = v.get('search'); await s.search({ text: 'Bit', matchCase: true, wholeWord: true }); const hs = s.listHits().filter((x) => x.pageIndex === 5); s.clear(); return hs.map((x) => x.bounds); })()`);
    const name = (bit ?? []).find((q) => q.y > 200);
    if (name) {
      await E.click('Select an area (copy it as a picture, or its text)');
      await wait(300);
      // From above-left of the picture to below its name.
      await box(5, { x: name.x - 40, y: name.y - 66 }, { x: name.x + name.width + 40, y: name.y + name.height + 6 }); // the picture's top is about 64 points above its name
      await h.page.evaluate(() => (window.__copied = []));
      await E.click('Copy picture');
      await E.until(async () => (await copied()).length > 0, 6000);
      c = await copied();
      r.note('your book: a box around the robot Bit copies it as a picture', c[0]?.type === 'image/png' && c[0].size > 1000, c);
      const still = await snapshot();
      r.note('…and the box is still there after Copy picture (for Copy text or Save picture too)', !!still, { still, shown: (await E.shown()).filter((n) => /Copy|Save/.test(n)) });
      await h.page.evaluate(() => (window.__copied = []));
      await E.click('Copy text');
      await E.until(async () => (await copied()).length > 0, 4000);
      c = await copied();
      r.note('…and Copy text gives its name', flat(c[0]?.text) === 'Bit', c[0]);
      await h.page.keyboard.press('Escape');
    } else r.note('your book: Bit is found on its page', false, bit);
  } else r.note('the owner\'s sample book is here to check (skipped)', true);

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
