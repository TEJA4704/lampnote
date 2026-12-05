// Probe (5 Dec 2026, the owner's report on his own book: "selection is selecting the background
// watermark also and it is not continues"). A PDF keeps its text in the order it was drawn: a
// browser that prints a page draws a watermark first and the boxes (a note, a code block) after
// the text around them. A drag that followed that order took in the watermark's letters and
// skipped a box. Now a selection covers what lies between its ends in reading order, and a
// diagonal watermark is never hit, highlighted or copied.
//
// Checked with the real mouse on a page made the same way, and on the owner's sample book (page
// 16, a copy in the probe's own folder). The text is read from the viewer, not the clipboard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('selecting a PDF\'s text in reading order');

/** A PDF written object by object. */
function rawPdf(objects) {
  let out = '%PDF-1.7\n';
  const offsets = {};
  const size = Math.max(...Object.keys(objects).map(Number)) + 1;
  for (const [n, body] of Object.entries(objects)) {
    offsets[n] = Buffer.byteLength(out, 'latin1');
    out += `${n} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) out += `${String(offsets[n] ?? 0).padStart(10, '0')} 00000 ${offsets[n] !== undefined ? 'n' : 'f'} \n`;
  out += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const T = (x, y, s, size = 14) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;
// Drawn in this order: the watermark (turned 32 degrees, across the first paragraph), the title
// and a paragraph, the text below the box, and last the box between them.
const content = [
  `q 0.8 g BT /F1 60 Tf 0.848 -0.53 0.53 0.848 120 770 Tm (ProServIQ) Tj ET Q`,
  T(72, 740, 'Hash maps find things fast', 18),
  T(72, 712, 'First paragraph line one'),
  T(72, 694, 'First paragraph line two'),
  T(72, 560, 'What it is'),
  T(72, 540, 'A key gives back its value'),
  `0.5 G 64 600 300 60 re S`,
  T(80, 640, 'After this topic you can'),
  T(80, 622, 'explain how a key works'),
].join('\n');
const madePdf = rawPdf({
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  5: `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
});
// The owner's sample book, where it was saved (LAMPNOTE_SAMPLE_PDF names another place); skipped when absent.
const SAMPLE = process.env.LAMPNOTE_SAMPLE_PDF ?? path.join(os.homedir(), 'Downloads', 'Think-in-Patterns-sample.pdf');
const files = { 'made.pdf': madePdf };
const haveSample = fs.existsSync(SAMPLE);
if (haveSample) files['sample.pdf'] = fs.readFileSync(SAMPLE); // a copy, in the probe's folder

const h = await launch({ files, open: 'made.pdf', scale: 1.25, settings: { autosave: false, sidebar: false } });
const E = epdf(h);
const L = (fn, a) => h.page.evaluate(fn, a);
const flat = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
/** The selection's text and how many line boxes it shows on a page, from the viewer. */
const selected = (page = 0) => E.V(`return (async () => { const s = v.get('selection'); return { has: s.hasSelection(), text: await s.readText(), rects: s.listRects(a).length }; })()`, page);
const clearSel = () => E.V(`v.get('selection').clear(); return true`);
/** Drag with the real mouse from the start of one word to the end of another. */
async function dragWords(fromWord, toWord, page, backward = false) {
  const a = await E.word(fromWord, page);
  const b = await E.word(toWord, page);
  if (!a || !b) return { missing: !a ? fromWord : toWord };
  // Forward: from the first word's start to the last word's end; backward: from the end of the
  // last word back to the start of the first (as a person drags up the page).
  if (backward) await h.drag({ x: a.x + a.w - 1, y: a.y + a.h / 2 }, { x: b.x + 1, y: b.y + b.h / 2 }, 14);
  else await h.drag({ x: a.x + 1, y: a.y + a.h / 2 }, { x: b.x + b.w - 1, y: b.y + b.h / 2 }, 14);
  await wait(300);
  return selected(page);
}

try {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
  await wait(600);

  // ================= a box drawn after the text around it
  let s = await dragWords('After', 'value', 0);
  r.note('a drag from a box down into the text below it takes the box, then that text, in reading order', flat(s.text) === 'After this topic you can explain how a key works What it is A key gives back its value', s);
  r.note('…and draws a line box for each of those four lines (nothing for the title or the watermark)', s.rects === 4, s.rects);
  await clearSel();

  s = await dragWords('Hash', 'value', 0);
  r.note('a drag over the whole page goes title, paragraph, box, text below: as it is read, the watermark left out', flat(s.text) === 'Hash maps find things fast First paragraph line one First paragraph line two After this topic you can explain how a key works What it is A key gives back its value', flat(s.text));
  await clearSel();

  // a drag the other way (from the bottom up) selects the same
  s = await dragWords('value', 'After', 0, true);
  r.note('…a drag from the bottom up selects the same lines', flat(s.text) === 'After this topic you can explain how a key works What it is A key gives back its value', flat(s.text));
  await clearSel();

  // ================= the watermark
  // Its "Q" lies far from any text: a press there starts no selection.
  const q = await E.onScreen(0, { x: 320, y: 792 - 610, width: 4, height: 4 });
  await h.drag({ x: q.x, y: q.y }, { x: q.x + 60, y: q.y + 4 }, 6);
  await wait(300);
  s = await selected(0);
  r.note('a drag that starts on the watermark alone selects nothing', !s.has || !flat(s.text), s);
  await clearSel();
  // Where the watermark crosses a line, the line's words are taken.
  s = await dragWords('First', 'two', 0);
  r.note('a drag across words that the watermark crosses takes the words only', flat(s.text) === 'First paragraph line one First paragraph line two', flat(s.text));
  await clearSel();
  // Select all in the page: the watermark is not copied.
  const all = await E.V(`return (async () => { const s = v.get('selection'); s.selectPage(0); const t = await s.readText(); s.clear(); return t; })()`);
  r.note('select the whole page: every line in reading order, without the watermark', flat(all) === 'Hash maps find things fast First paragraph line one First paragraph line two After this topic you can explain how a key works What it is A key gives back its value', flat(all));

  // ================= the owner's sample book, page 16
  if (haveSample) {
    await h.open('sample.pdf');
    await E.ready(30000);
    await E.V(`v.get('stage').goToPage(15, { behavior: 'instant' }); return true`);
    await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 15000);
    await wait(1200);
    s = await dragWords('After this topic', 'pair has a key', 15);
    const t = flat(s.text);
    r.note('your book, page 16: from "After this topic" to "key": the box, then "What it is" and on, in order', /^After this topic you can explain how a key jumps/.test(t) && t.indexOf('turn a list into one') < t.indexOf('What it is') && /Each pair has a key$/.test(t), t.slice(0, 120) + ' … ' + t.slice(-60));
    r.note('…without the watermark, the page header or the tip at the foot', !/ProServIQ|Pr\s?o\s?S|Think in Patterns|Tip When/.test(s.text ?? ''), t.slice(0, 80));
    await clearSel();
    s = await dragWords('Hash Maps', 'hash map is the', 15);
    const u = flat(s.text);
    r.note('your book, page 16: from the title to "the": the box comes between the first paragraph and "What it is"', u.indexOf('real software.') >= 0 && u.indexOf('real software.') < u.indexOf('After this topic') && u.indexOf('After this topic') < u.indexOf('What it is') && !/ProServIQ|Think in Patterns/.test(u), u.slice(0, 80) + ' … ' + u.slice(-50));
    await clearSel();
  } else r.note('the owner\'s sample book is here to check (skipped)', true);

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
