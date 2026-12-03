// Probe: the "never lost" tools, driven the way a person would: the map beside the text,
// "you are here", the trail with Back, pins, "Where was that?", marker pens, side by side,
// "Show as…", and a table and a tree opening where they were left.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, report, wait } from '../lib/launch.mjs';

const r = report('never lost');
const para = (s, i) => `${s} paragraph ${i}: the quick brown fox jumps over the lazy dog, and then it rests a while by the river.`;
const md = ['# Guide', '', 'Intro text.', '', '## Alpha', '', ...Array.from({ length: 70 }, (_, i) => para('Alpha', i) + '\n'), '## Beta', '', ...Array.from({ length: 70 }, (_, i) => para('Beta', i) + '\n'), '### Beta details', '', ...Array.from({ length: 40 }, (_, i) => para('Detail', i) + '\n'), '## Gamma', '', ...Array.from({ length: 70 }, (_, i) => para('Gamma', i) + '\n')].join('\n');
const csv = 'id,name,city\n' + Array.from({ length: 2000 }, (_, i) => `${i + 1},Person ${i + 1},${['Pune', 'Leeds', 'Cork'][i % 3]}`).join('\n') + '\n';
const json = JSON.stringify({ shop: 'x', orders: Array.from({ length: 120 }, (_, i) => ({ id: i, customer: { name: 'N' + i, city: 'C' } })) }, null, 2) + '\n';
const files = { 'guide.md': md, 'people.csv': csv, 'orders.json': json, 'notes.txt': '# Not a heading in plain text\n\nJust notes.\n' };

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-lost-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-lost-work-'));
const settings = { textWidth: 'full', autosave: false };
let h = await launch({ files, open: 'guide.md', scale: 1.25, userData, work, settings, keep: true });

const L = (fn, arg) => h.page.evaluate(fn, arg);
const scrollTextTo = (needle) =>
  L((needle) => {
    const d = window.__lampnote.active();
    const at = d.view.state.doc.toString().indexOf(needle);
    const top = d.view.lineBlockAt(at).top;
    d.view.scrollDOM.scrollTop = top;
    d.view.scrollDOM.dispatchEvent(new Event('scroll'));
    return at;
  }, needle);
const chip = () => L(() => {
  const c = window.__lampnote.active().host.querySelector('.way-here');
  return c && !c.hidden ? [...c.querySelectorAll('.way-part')].map((x) => x.textContent) : [];
});
// The first line with words at the top of the text (paragraphs have blank lines between them).
const topLineText = () => L(() => {
  const v = window.__lampnote.active().view;
  const r = v.scrollDOM.getBoundingClientRect();
  let n = v.state.doc.lineAt(v.lineBlockAtHeight(r.top + 30 - v.documentTop).from).number;
  while (n < v.state.doc.lines && !v.state.doc.line(n).text.trim()) n++;
  return v.state.doc.line(n).text;
});
const placesNow = () => L(() => {
  const p = window.__lampnote.places.placesOf(window.__lampnote.active());
  return { trail: p.trail.map((x) => x.label + '|' + x.text.slice(0, 30)), pins: p.pins.map((x) => x.label + '|' + x.text.slice(0, 30)) };
});
const toastText = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' / '));

try {
  // ---- the map beside the text
  const map = await L(() => {
    const d = window.__lampnote.active();
    const m = d.host.querySelector('.way-map');
    const sc = getComputedStyle(d.view.scrollDOM).scrollbarWidth;
    return { has: d.host.classList.contains('has-map'), shown: !!m && !m.hidden && m.getBoundingClientRect().height > 100, scrollbar: sc };
  });
  r.note('a Markdown file has the map beside its text, in place of the scroll bar', map.has && map.shown && map.scrollbar === 'none', map);

  // A click low on the map scrolls there.
  const box = await L(() => {
    const m = window.__lampnote.active().host.querySelector('.way-map').getBoundingClientRect();
    return { x: m.left + m.width / 2, y: m.top + m.height * 0.85 };
  });
  await h.page.mouse.click(box.x, box.y);
  await wait(300);
  const afterClick = await topLineText();
  r.note('a click on the map goes to that part of the file', /Gamma|Detail/.test(afterClick), afterClick.slice(0, 40));

  // ---- you are here
  await scrollTextTo('Beta paragraph 30');
  await wait(400);
  let c = await chip();
  r.note('"you are here" names the headings above, once they are out of sight', c.join(' › ') === 'Guide › Beta', c);
  await scrollTextTo('Detail paragraph 20');
  await wait(400);
  c = await chip();
  r.note('…and goes one deeper inside a sub-section', c.join(' › ') === 'Guide › Beta › Beta details', c);
  // A click on "Beta" goes to its heading.
  const part = await L(() => {
    const b = [...window.__lampnote.active().host.querySelectorAll('.way-part')].find((x) => x.textContent === 'Beta');
    const rr = b.getBoundingClientRect();
    return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
  });
  await h.page.mouse.click(part.x, part.y);
  await wait(500);
  const headTop = await L(() => {
    const v = window.__lampnote.active().view;
    return v.state.doc.lineAt(v.state.selection.main.head).text;
  });
  r.note('a click on a part of "you are here" goes to where that part starts', headTop === '## Beta', headTop);

  // ---- the trail and Back
  await scrollTextTo('Alpha paragraph 10');
  await h.page.mouse.move(600, 500);
  await h.page.mouse.wheel(0, 1);
  await wait(2600);
  await scrollTextTo('Gamma paragraph 40');
  await h.page.mouse.wheel(0, 1);
  await wait(2600);
  const trail = await placesNow();
  r.note('the trail keeps the places where you stopped to read', trail.trail.some((t) => t.startsWith('Guide › Alpha')) && trail.trail.some((t) => t.startsWith('Guide › Gamma')), trail.trail);
  await h.page.keyboard.press('Alt+ArrowLeft');
  await wait(600);
  const back = await topLineText();
  r.note('Back (Alt+Left) goes to the place you stopped at before', /Alpha paragraph/.test(back), back.slice(0, 40));
  await h.page.keyboard.press('Alt+ArrowRight');
  await wait(600);
  const fwd = await topLineText();
  r.note('Forward (Alt+Right) comes back again', /Gamma paragraph/.test(fwd), fwd.slice(0, 40));

  // ---- pins and "Where was that?"
  await h.caret('Beta paragraph 5');
  await wait(200);
  await h.page.keyboard.press('Control+F2');
  await wait(300);
  let pl = await placesNow();
  r.note('Ctrl+F2 pins the line with the cursor', pl.pins.length === 1 && pl.pins[0].includes('Beta paragraph 5'), pl.pins);
  r.note('…and says so', /Pinned/.test(await toastText()));
  await h.page.keyboard.press('Control+Alt+l');
  await wait(400);
  const list = await L(() => [...document.querySelectorAll('.palette-list > *')].map((x) => x.textContent));
  r.note('"Where was that?" lists the pin first, then the places you stopped at', list.length >= 3 && /Beta paragraph 5/.test(list[0] ?? ''), list.slice(0, 4).map((x) => x.slice(0, 50)));
  await h.page.keyboard.press('Escape');
  await wait(200);
  // Pressing Ctrl+F2 on the same line takes the pin away; pin it again for the restart check.
  await h.caret('Beta paragraph 5');
  await h.page.keyboard.press('Control+F2');
  await wait(200);
  pl = await placesNow();
  r.note('Ctrl+F2 on a pinned line takes the pin away', pl.pins.length === 0, pl.pins);
  await h.page.keyboard.press('Control+F2');
  await wait(200);

  // ---- marker pens
  await h.caret('river');
  await h.page.keyboard.press('Control+Alt+h');
  await wait(500);
  const pen = await L(() => ({ size: CSS.highlights.get('pen-0')?.size ?? -1, status: [...document.querySelectorAll('.status-pen')].map((x) => x.textContent) }));
  r.note('a marker pen lights up the word wherever it is on screen', pen.size >= 5 && pen.status.includes('river'), pen);
  r.note('the pen did not change the file', (await h.text()) === md);
  await scrollTextTo('Gamma paragraph 60');
  await wait(400);
  const penAfterScroll = await L(() => CSS.highlights.get('pen-0')?.size ?? -1);
  r.note('…also in the part scrolled to', penAfterScroll >= 5, penAfterScroll);
  await L(() => document.querySelector('.status-pen').click());
  await wait(300);
  const penGone = await L(() => ({ size: CSS.highlights.get('pen-0')?.size ?? -1, n: window.__lampnote.places.pens.length }));
  r.note('a click on the pen in the status bar puts it away', penGone.size === 0 && penGone.n === 0, penGone);

  // ---- side by side
  await h.page.keyboard.press('Control+Alt+\\');
  await wait(500);
  const split = await L(() => {
    const d = window.__lampnote.active();
    const pane = d.host.querySelector('.split-pane');
    const a = d.view.dom.getBoundingClientRect();
    const b = pane?.getBoundingClientRect();
    return { pane: !!pane?.querySelector('.cm-editor'), sideBySide: !!b && b.left >= a.right - 2 && b.width > 200 };
  });
  r.note('Ctrl+Alt+\\ shows the same file twice, side by side', split.pane && split.sideBySide, split);
  // Its close button covers nothing of the second view (it once sat over the end of the first
  // line, where a click to type there closed the view instead; seen on GitHub's machine).
  const clear = await L(() => {
    const pane = window.__lampnote.active().host.querySelector('.split-pane');
    const x = pane.querySelector('.split-close').getBoundingClientRect();
    const view = pane.querySelector('.cm-editor').getBoundingClientRect();
    return { buttonBottom: Math.round(x.bottom), viewTop: Math.round(view.top) };
  });
  r.note('…its close button sits above the second view, covering none of it', clear.buttonBottom <= clear.viewTop, clear);
  // Typing in the second view goes into the document; Ctrl+Z there takes it back.
  await L(() => {
    const pane = window.__lampnote.active().host.querySelector('.split-pane .cm-scroller');
    pane.scrollTop = 0;
  });
  await wait(200);
  const firstLine = await L(() => {
    const line = window.__lampnote.active().host.querySelector('.split-pane .cm-line');
    const rr = line.getBoundingClientRect();
    return { x: rr.right - 2, y: rr.top + rr.height / 2 };
  });
  await h.page.mouse.click(firstLine.x, firstLine.y);
  await h.page.keyboard.press('End');
  await h.page.keyboard.type(' (two)');
  await wait(300);
  let text = await h.text();
  r.note('typing in the second view changes the document', text.startsWith('# Guide (two)\n'), text.slice(0, 30));
  await h.page.keyboard.press('Control+z');
  await wait(300);
  text = await h.text();
  r.note('Ctrl+Z in the second view takes it back', text === md, text.slice(0, 30));
  await h.page.keyboard.press('Control+Alt+\\');
  await wait(300);
  const closed = await L(() => !window.__lampnote.active().host.querySelector('.split-pane') && !window.__lampnote.active().host.classList.contains('split'));
  r.note('Ctrl+Alt+\\ again closes it', closed);

  // ---- a table: pin a row, go elsewhere, come back from the list
  await h.open('people.csv');
  await wait(600);
  const tableBox = await L(() => window.__lampnote.active().host.querySelector('.tv-scroller').getBoundingClientRect().toJSON());
  await h.page.mouse.move(tableBox.left + 200, tableBox.top + 200);
  for (let i = 0; i < 12; i++) await h.page.mouse.wheel(0, 900);
  await wait(400);
  const tableTop = await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active()).here());
  await h.page.keyboard.press('Control+F2');
  await wait(300);
  const tpins = await placesNow();
  r.note('a row of a table can be pinned', tpins.pins.length === 1 && /Person/.test(tpins.pins[0]), tpins.pins);
  await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active()).reveal(0));
  await wait(300);
  await h.page.keyboard.press('Control+Alt+l');
  await wait(400);
  await h.page.keyboard.press('Enter');
  await wait(500);
  const back2 = await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active()).here());
  r.note('choosing the pin in "Where was that?" shows that row again', Math.abs(back2 - tableTop) < 200, { tableTop, back2 });
  const status = await L(() => document.querySelector('.status-kind')?.textContent);
  r.note('the status bar says what kind of file it is', status === 'Table', status);
  await wait(2600); // a stop, for "same place next time"

  // ---- a tree: "you are here" names the keys above the top row
  await h.open('orders.json');
  await wait(600);
  const treeBox = await L(() => window.__lampnote.active().host.querySelector('.tree-scroller').getBoundingClientRect().toJSON());
  await h.page.mouse.move(treeBox.left + 200, treeBox.top + 200);
  for (let i = 0; i < 8; i++) await h.page.mouse.wheel(0, 600);
  await wait(500);
  c = await chip();
  const topKey = await L(() => document.querySelector('.editor-host.active .tree-row:not([hidden])')?.textContent ?? '');
  r.note('in a JSON tree, "you are here" names the keys holding the top row', c[0] === 'orders' && (c.length === 1 || /^\[\d+\]$/.test(c[1])), { chip: c, top: topKey.slice(0, 30) });
  // Unfolded, the top row is inside an order: its number joins the chip.
  const unfold = await L(() => {
    const b = [...document.querySelectorAll('.editor-host.active .tv-bar button')].find((x) => x.textContent === 'Unfold all');
    const rr = b.getBoundingClientRect();
    return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
  });
  await h.page.mouse.click(unfold.x, unfold.y);
  await wait(300);
  await h.page.mouse.move(treeBox.left + 200, treeBox.top + 200);
  for (let i = 0; i < 4; i++) await h.page.mouse.wheel(0, 700);
  await wait(300);
  for (let i = 0; i < 6 && (await chip()).length < 2; i++) {
    await h.page.mouse.wheel(0, 26);
    await wait(150);
  }
  c = await chip();
  r.note('…inside an order, the chip names the order too', c[0] === 'orders' && /^\[\d+\]$/.test(c[1] ?? ''), c);

  // ---- Show as…
  await h.open('notes.txt');
  await wait(400);
  let kind = await L(() => window.__lampnote.active().kind.id);
  r.note('a .txt file opens as plain text', kind === 'text', kind);
  await L(() => window.__lampnote.run('view.showAs', { x: 300, y: 900 }));
  await wait(300);
  const item = await L(() => {
    const it = [...document.querySelectorAll('.menu [role=menuitem], .menu button, .menu .menu-item')].find((x) => x.textContent.startsWith('Markdown'));
    if (!it) return null;
    const rr = it.getBoundingClientRect();
    return { x: rr.left + 20, y: rr.top + rr.height / 2 };
  });
  if (item) await h.page.mouse.click(item.x, item.y);
  await wait(500);
  kind = await L(() => window.__lampnote.active().kind.id);
  r.note('"Show as…" Markdown shows it as Markdown', kind === 'markdown', kind);
  r.note('…without changing the file', (await h.text()) === files['notes.txt']);
  await wait(1200); // the choice is written to the private store
  r.note('no errors in the page', h.errors.length === 0, h.errors.slice(0, 3));
} finally {
  await h.close();
}

// ---- after a restart: pins, the trail, "Show as…", and the table where it was left
h = await launch({ files: {}, open: 'people.csv', scale: 1.25, userData, work, settings, keep: true });
try {
  await wait(1200);
  const at = await L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.here());
  r.note('a table opens where it was left', at > 3000, at);
  await h.open('guide.md');
  await wait(400);
  const pl = await placesNow();
  r.note('pins are kept after a restart (not in the file)', pl.pins.length === 1 && pl.pins[0].includes('Beta paragraph 5'), pl.pins);
  r.note('the file itself holds no pin', !(await h.text()).includes('pin'));
  await h.open('notes.txt');
  await wait(400);
  const kind = await L(() => window.__lampnote.active().kind.id);
  r.note('"Show as…" is remembered for that file', kind === 'markdown', kind);
  r.note('no errors after the restart', h.errors.length === 0, h.errors.slice(0, 3));
} finally {
  await h.close();
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
}
// A failed check fails the run (CI runs this probe on its own).
process.exit(r.done() ? 1 : 0);
