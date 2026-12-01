// Pictures of the selection highlight, taken from the real app with a real mouse.
// Used to look at how a selection is drawn across a line end, an empty line,
// a code block and a note box, in both views.
//   node scripts/sel-shot.mjs [file.md]
// LAMPNOTE_TEST_SCALE=1.25 gives the 125% screen most Windows laptops use.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'scripts', 'out');
fs.mkdirSync(outDir, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-sel-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-sel-work-'));
const fwd = (p) => p.replace(/\\/g, '/');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const given = process.argv[2];
const file = path.join(work, 'sel.md');
fs.writeFileSync(
  file,
  given
    ? fs.readFileSync(given)
    : '---\ntitle: Selection\n---\n\n# A heading to select\n\nFirst paragraph with **bold words** and a [link](https://example.com) in it, long enough to wrap around to a second line when the window is not very wide at all.\n\nShort line.\n\n> [!NOTE]\n> A note box with its own background.\n\n```js\nconst a = 1;\n\tconst tabbed = 2;\n```\n\n- one item\n- two item\n\nLast line of the file.\n',
);
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ lightTheme: 'journal', textWidth: 'full', sidebar: true }));

const scale = process.env.LAMPNOTE_TEST_SCALE;
const app = await electron.launch({
  executablePath: electronPath,
  args: [root, ...(scale ? [`--force-device-scale-factor=${scale}`] : []), fwd(file)],
  cwd: root,
  env: { ...process.env, LAMPNOTE_USER_DATA: userData },
});
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 40000 });
  await wait(800);
  const shot = async (name) => {
    await wait(350);
    await page.screenshot({ path: path.join(outDir, `sel-${name}.png`) });
  };
  /** Screen place of the start (or end) of a piece of text in the document. */
  const placeOf = (text, atEnd = false) =>
    page.evaluate(
      ([text, atEnd]) => {
        const v = window.__lampnote.active().view;
        const i = v.state.doc.toString().indexOf(text);
        if (i < 0) return null;
        const pos = atEnd ? i + text.length : i;
        v.dispatch({ effects: [] });
        const c = v.coordsAtPos(pos, atEnd ? -1 : 1);
        return c ? { x: (c.left + c.right) / 2, y: (c.top + c.bottom) / 2 } : null;
      },
      [text, atEnd],
    );
  const drag = async (fromText, toText, toEnd = true) => {
    const a = await placeOf(fromText);
    const b = await placeOf(toText, toEnd);
    if (!a || !b) throw new Error(`not on screen: ${fromText} / ${toText}`);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
    if (process.env.SEL_TRACE) console.log('  mid-drag', JSON.stringify(await page.evaluate(() => { const v = window.__lampnote.active().view; const s = v.state.selection.main; return [s.from, s.to, document.activeElement?.className]; })));
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    await wait(400);
  };
  /** What the highlight covers, against where the text is. */
  const facts = () =>
    page.evaluate(() => {
      const v = window.__lampnote.active().view;
      const content = v.contentDOM.getBoundingClientRect();
      const boxes = [...v.dom.querySelectorAll('.cm-tight-sel')].map((e) => e.getBoundingClientRect()).map((r) => ({ l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }));
      const sel = v.state.selection.main;
      return { from: sel.from, to: sel.to, text: v.state.sliceDoc(sel.from, sel.to).slice(0, 80), content: { l: Math.round(content.left), r: Math.round(content.right) }, boxes };
    });

  if (!given) {
    await drag('First paragraph', 'Short line');
    console.log('write, across paragraph + empty line:', JSON.stringify(await facts()));
    await shot('write-para');
    await drag('A note box', 'tabbed = 2');
    console.log('write, note box into code:', JSON.stringify(await facts()));
    await shot('write-code');
    await drag('one item', 'Last line of the file');
    console.log('write, list to last line:', JSON.stringify(await facts()));
    await shot('write-last');
    await page.keyboard.press('Control+a');
    console.log('write, select all:', JSON.stringify((await facts()).boxes.length));
    await shot('write-all');
    await page.evaluate(() => window.__lampnote.run('view.read'));
    await wait(600);
    await drag('First paragraph', 'tabbed = 2');
    console.log('read, paragraph into code:', JSON.stringify(await facts()));
    await shot('read-code');
  } else {
    const a = process.argv[3];
    const b = process.argv[4];
    if (a && b) await drag(a, b);
    console.log(JSON.stringify(await facts()));
    await shot('file');
  }
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
}
