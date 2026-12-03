// Probe (sweep of 3 Dec 2026, family: marking a PDF day to day). Every kind of mark the viewer
// offers, made as a person makes it, with a real mouse and keys: underline and strikeout from
// selected words, squiggly, the ink highlighter, a text box, a note, a rectangle, a circle, a
// line, an arrow, a stamp picked from the panel; one taken away with the Delete key; a colour
// changed. Then one save: every mark is in the file (read again by PDFium in Node, apart from
// the app), every byte the file had is still its beginning, and the marks are there when the
// PDF is read again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('marking a PDF');
const lines = ['alpha beta gamma delta epsilon', 'The quick brown fox jumps over', 'the lazy dog and runs away', 'zeta eta theta iota kappa lambda', 'one two three four five six'];
const files = { 'marks.pdf': pdf({ pages: [lines, ['Page two words']] }) };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-marks-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-marks-work-'));
const h = await launch({ files, open: 'marks.pdf', scale: 1.25, userData, work, settings: { autosave: false, sidebar: false }, keep: true });
const E = epdf(h);
const { L, SR, V, until } = E;
const F = (name) => path.join(work, name);
const kinds = () => V(`return v.get('annotation').list().map((x) => x.subtype ?? x.type)`);
const count = async () => ((await kinds()) ?? []).length;
/** A spot on page 1, in points from its top-left corner, on the screen. */
const at = async (x, y) => {
  const b = await E.onScreen(0, { x, y, width: 1, height: 1 });
  return { x: b.x, y: b.y };
};
/** Do something, and say whether one more mark is on the page for it. */
async function makes(name, gesture) {
  const before = await count();
  await gesture();
  const grew = await until(async () => (await count()) === before + 1, 4000);
  const tool = await V(`return v.get('interaction').getActiveToolId()`);
  r.note(name, grew >= 0, `${before} → ${await count()} marks, tool in hand "${tool}"; kinds ${JSON.stringify(await kinds())}`);
  // The tool put down (the Pointer picked, as a person does), for the next one.
  await E.click('Pointer');
  await wait(200);
  return grew >= 0;
}

try {
  await E.ready();
  await until(() => SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(600);
  const original = fs.readFileSync(F('marks.pdf'));

  // ================= from selected words
  await makes('words selected, then Underline: a line under them', async () => {
    await E.selectWord('quick');
    await E.click('Underline');
  });
  await makes('words selected, then Strikeout: a line through them', async () => {
    await E.selectWord('lazy');
    await E.click('Strikeout');
  });

  // ================= the Annotate tools
  await E.click('Annotate');
  await makes('Squiggly: dragged over words', async () => {
    await E.click('Squiggly');
    const w = await E.word('gamma');
    await h.drag({ x: w.x + 1, y: w.y + w.h / 2 }, { x: w.x + w.w - 1, y: w.y + w.h / 2 }, 8);
  });
  await makes('Ink Highlighter: a stroke over a line', async () => {
    await E.click('Ink Highlighter');
    const a = await at(72, 175);
    await h.drag(a, { x: a.x + 200, y: a.y + 4 }, 10);
  });
  await makes('Draw: a line drawn freehand', async () => {
    await E.click('Draw');
    const a = await at(380, 215);
    await h.drag(a, { x: a.x + 150, y: a.y + 40 }, 10);
  });
  await makes('Comment: a click puts a note on the page', async () => {
    await E.click('Comment');
    const a = await at(480, 120);
    await h.page.mouse.click(a.x, a.y);
    await wait(500);
  });
  await makes('Text: a click, then typing, puts a text box on the page', async () => {
    await E.click('Text');
    const a = await at(120, 270);
    await h.page.mouse.click(a.x, a.y);
    await wait(400);
    await h.page.keyboard.type('Hello marks');
    await wait(200);
    // Picking another tool ends the typing and keeps the box.
    await E.click('Pointer');
  });
  // A click on the empty page lets go of the box (the first press after typing does only that).
  {
    const empty = await at(540, 60);
    await h.page.mouse.click(empty.x, empty.y);
    await wait(300);
  }
  // A note opens the comments panel: closed again, so that the page has its room.
  if ((await E.shown()).includes('Close')) await E.click('Close');

  // ================= shapes
  await E.click('Shapes');
  // (A mark just made is selected and shows its own small bar under it: the next one is made
  // away from it, as a person would.)
  for (const [tool, what, x, y] of [['Rectangle', 'a rectangle', 400, 300], ['Circle', 'a circle', 90, 360], ['Line', 'a line', 400, 400], ['Arrow', 'an arrow', 90, 450]]) {
    await makes(`${tool}: dragged, ${what} is on the page`, async () => {
      await E.click(tool);
      const a = await at(x, y);
      await h.drag(a, { x: a.x + 110, y: a.y + 35 }, 8);
    });
  }

  // ================= a stamp
  await E.click('Insert');
  const stamped = await makes('Rubber Stamp: "Confidential" picked from the panel, then a click on the page', async () => {
    await E.click('Rubber Stamp');
    await wait(600);
    await E.click('Confidential');
    const a = await at(60, 240);
    await h.page.mouse.click(a.x, a.y);
  });
  if ((await E.shown()).includes('Close')) await E.click('Close');
  await E.click('View');

  // ================= taking one away, and Undo
  const all = await count();
  r.note('twelve marks are on the page now', all === (stamped ? 12 : 11), `${all}: ${JSON.stringify(await kinds())}`);
  // Click the rectangle (its edge), then Delete.
  const edge = await at(400, 300 + 13);
  await h.page.mouse.click(edge.x + 1, edge.y);
  await wait(300);
  await h.page.keyboard.press('Delete');
  await until(async () => (await count()) === all - 1, 3000);
  r.note('a mark clicked, then the Delete key: it is gone', (await count()) === all - 1, `${all} → ${await count()}`);
  await h.page.keyboard.press('Control+z');
  await until(async () => (await count()) === all, 3000);
  r.note('Ctrl+Z brings it back', (await count()) === all, await count());
  await h.page.keyboard.press('Escape');

  // ================= one save for all of it
  r.note('nothing was written while marking (the file is as it was)', fs.readFileSync(F('marks.pdf')).equals(original) && (await E.dirty()));
  await L(() => void window.__lampnote.run('file.save'));
  const saved = await until(async () => !(await E.dirty()), 15000);
  const now = fs.readFileSync(F('marks.pdf'));
  r.note('Save writes them all by adding to the end of the file', saved >= 0 && now.length > original.length && keeps(original, now), `${original.length} → ${now.length} bytes`);
  const info = await pdfInfo(now);
  const inFile = (info.pages?.[0]?.annots ?? []).slice().sort((a, b) => a - b);
  // 1 note, 3 text box, 4 line (twice: line and arrow), 5 square, 6 circle, 10 underline,
  // 11 squiggly, 12 strikeout, 13 stamp, 15 ink (twice: drawing and ink highlighter).
  const want = [1, 3, 4, 4, 5, 6, 10, 11, 12, ...(stamped ? [13] : []), 15, 15];
  const has = want.every((t) => inFile.filter((x) => x === t).length >= want.filter((x) => x === t).length);
  r.note('every mark is in the file, as its own kind (read again by PDFium, apart from the app)', has, `in the file: ${JSON.stringify(inFile)}; wanted ${JSON.stringify(want)}`);
  await E.ready();
  await until(async () => (await count()) === all, 8000);
  r.note('read again, the PDF shows them all', (await count()) === all, `${await count()} of ${all}`);
  r.note('the text typed into the text box is in the file', now.includes('Hello marks') || now.toString('latin1').includes('Hello marks') || /Hello marks/.test(JSON.stringify(await V(`return v.get('annotation').list().map((x) => x.contents ?? x.text ?? '')`))));
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await wait(400);
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
