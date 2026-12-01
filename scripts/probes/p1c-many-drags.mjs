// Probe: repeat a plain drag many times in one session; print what happened around any drag that came out short.
import { launch, report, wait } from '../lib/launch.mjs';
const doc = '---\ntitle: Selection\n---\n\n# A heading to select\n\nFirst paragraph with **bold words** and a [link](https://example.com) in it, long enough to wrap around to a second line when the window is not very wide at all.\n\nShort line.\n\n> [!NOTE]\n> A note box with its own background.\n\n```js\nconst a = 1;\n\tconst tabbed = 2;\n```\n\n- one item\n- two item\n\nLast line of the file.\n';
const r = report('drag loop');
const h = await launch({ files: { 'sel.md': doc }, open: 'sel.md', settings: { lightTheme: 'journal', textWidth: 'full' }, scale: 1.25 });
try {
  await h.page.evaluate(() => {
    const log = (window.__trace = []);
    const t0 = performance.now();
    const stamp = () => Math.round(performance.now() - t0);
    for (const type of ['mousedown', 'mouseup', 'mousemove', 'dragstart', 'blur', 'focus', 'pointercancel']) {
      window.addEventListener(type, (e) => {
        const v = window.__lampnote.active().view;
        const s = v.state.selection.main;
        log.push(`${stamp()} ${type} b=${e.buttons ?? ''} xy=${Math.round(e.clientX ?? 0)},${Math.round(e.clientY ?? 0)} target=${(e.target?.className ?? e.target?.nodeName ?? '').toString().slice(0, 30)} ms=${!!v.inputState?.mouseSelection} drag=${v.inputState?.mouseSelection?.dragging} sel=${s.from}-${s.to} prevented=${e.defaultPrevented}`);
        if (log.length > 400) log.splice(0, 200);
      }, true);
    }
  });
  let bad = 0;
  let disturbed = 0;
  const pairs = [['First paragraph', 'Short line'], ['A heading', 'bold words'], ['Short line', 'one item'], ['bold words', 'tabbed = 2'], ['two item', 'Last line of the file']];
  for (let i = 0; i < Number(process.env.N ?? 60); i++) {
    const [from, to] = pairs[i % pairs.length];
    await h.caret(0);
    await wait(i % 3 === 0 ? 30 : i % 3 === 1 ? 300 : 120);
    await h.page.evaluate(() => (window.__trace.length = 0));
    const a = await h.placeOf(from);
    const b = await h.placeOf(to, true);
    await h.page.mouse.move(a.x, a.y);
    await h.page.evaluate(() => { window.__stray = 0; window.__dragging = true; });
    await h.page.mouse.down();
    await h.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 2 + (i % 7) });
    await h.page.mouse.move(b.x, b.y, { steps: 2 + (i % 5) });
    await h.page.mouse.up();
    const stray = await h.page.evaluate(() => { window.__dragging = false; return window.__stray; });
    if (stray) { disturbed++; continue; }
    await wait(60);
    const s = await h.sel();
    const good = Math.abs(s.from - a.pos) <= 2 && s.to === b.pos;
    if (!good) {
      bad++;
      r.note(`drag ${i} "${from}" → "${to}"`, false, { got: [s.from, s.to], want: [a.pos, b.pos] });
      if (bad <= 2) console.log((await h.page.evaluate(() => window.__trace)).join('\n'));
    }
  }
  r.note('drags that selected what was dragged over', bad === 0, `${bad} short, ${disturbed} set aside because the real mouse moved over the window`);
} finally { await h.close(); }
r.done();
