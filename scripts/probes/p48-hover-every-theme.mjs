// Probe (6 Dec 2026, the owner's report: "in More tools … when I hover the mouse to that options in
// the menu I can't find if it is selected or not"). Lampnote gave the viewer the colour of its
// menus and bars as the colour of a thing under the mouse, so nothing changed under the mouse in
// any of the viewer's menus or bars, in any theme. This probe looks, in all fifteen themes, at
// every kind of row and button a person points at — the PDF bar, its menus, Lampnote's menu bar
// and its menus, the right-click menu, the command palette, the tabs, the side rail, the status
// bar — and checks that the spot under the mouse changes colour visibly when the mouse comes.
//
// It reads the window's own pixels (what a person sees), at a spot inside each row or button
// away from its words: a hover counts when one of red, green and blue moves by 10 or more.
import fs from 'node:fs';
import { launch, report, wait } from '../lib/launch.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('what is under the mouse shows, in every theme');

const T = (x, y, s) => `BT /F1 14 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;
const content = Array.from({ length: 12 }, (_, k) => T(72, 740 - k * 22, `Line ${k + 1} of a page to point at`)).join('\n');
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

const h = await launch({
  files: { 'page.pdf': Buffer.from(pdf, 'latin1'), 'notes.md': '# Notes\n\nA second tab.\n' },
  open: 'page.pdf',
  scale: 1.25,
  settings: { autosave: false },
});
const E = epdf(h);
const L = (fn, a) => h.page.evaluate(fn, a);
const mouse = h.page.mouse;
const THEMES = ['paper', 'mist', 'github', 'chalk', 'journal', 'gazette', 'sepia', 'blossom', 'typewriter', 'ink', 'github-dark', 'midnight', 'charcoal', 'forest', 'dusk'];
const only = process.env.P48_THEMES ? process.env.P48_THEMES.split(',') : THEMES;

/** The colour of one point of the window as drawn, [r, g, b]. */
const px = async (x, y) => (await E.pixel(x, y)).split(',').map(Number);
const moved = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
/** Somewhere to rest the mouse that hovers nothing: the middle of the page's left margin. */
async function park() {
  const o = await E.origin();
  await mouse.move(o.x + 6, o.y + o.h - 6);
  await wait(220);
}
/** Hover each place and say which showed no change. `spot` is where inside it to look. */
async function check(items, spot = 'end') {
  const none = [];
  for (const it of items) {
    const at = spot === 'start' ? { x: it.x + 4, y: it.y + it.h / 2 } : spot === 'corner' ? { x: it.x + 6, y: it.y + 4 } : { x: it.x + it.w - 6, y: it.y + it.h / 2 };
    // Inside, and just outside the left edge (a ring drawn around a button shows there).
    const edge = { x: it.x - 2, y: it.y + it.h / 2 };
    const before = await px(at.x, at.y);
    const beforeEdge = await px(edge.x, edge.y);
    await mouse.move(it.x + it.w / 2, it.y + it.h / 2);
    await wait(300); // colour changes fade in
    const after = await px(at.x, at.y);
    const afterEdge = await px(edge.x, edge.y);
    if (Math.max(moved(before, after), moved(beforeEdge, afterEdge)) < 10) none.push(`${it.name} (${before}→${after})`);
  }
  return none;
}
/** Visible rows or buttons of the viewer (in its shadow root) that match `sel`. */
const viewerItems = (sel, filter = '') =>
  E.SR(
    `return [...sr.querySelectorAll(a.sel)].filter((b) => b.offsetParent && !b.disabled && b.getAttribute('aria-disabled') !== 'true').map((b) => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, name: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30) }; }).filter((b) => b.w > 8 && b.h > 8 ${filter});`,
    { sel },
  );
/** Visible elements of Lampnote's own window that match `sel`. */
const appItems = (sel) =>
  L((sel) => [...document.querySelectorAll(sel)].filter((b) => b.offsetParent).map((b) => { const q = b.getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height, name: (b.getAttribute('aria-label') || b.title || b.textContent || '').trim().slice(0, 30) }; }).filter((b) => b.w > 8 && b.h > 8), sel);

const results = {}; // group -> theme -> list of rows that showed nothing
const note = (group, theme, none) => ((results[group] ??= {})[theme] = none);

try {
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
  await h.open('notes.md'); // a second tab, to point at
  await h.open('page.pdf');
  await E.ready();
  for (const theme of only) {
    await L((id) => window.__lampnote.run('theme.' + id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase())), theme);
    await wait(900);
    await E.ready(20000);
    await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
    await wait(500);
    const o = await E.origin();
    await park();

    // The PDF bar: its buttons above the pages (the first ten).
    const bar = (await viewerItems('button[aria-label]', `&& b.y + b.h < ${o.y}`)).slice(0, 10);
    note('the PDF bar\'s buttons', theme, bar.length ? await check(bar, 'start') : ['(none found)']);
    await park();

    // Its menus: More tools and Layout.
    for (const name of ['More tools', 'Layout']) {
      if (!(await E.click(name))) {
        note(`the ${name} menu`, theme, ['(could not open it)']);
        continue;
      }
      await wait(300);
      const rows = (await viewerItems('[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]')).slice(0, 6);
      note(`the ${name} menu`, theme, rows.length ? await check(rows) : ['(no rows)']);
      await h.page.keyboard.press('Escape');
      await wait(250);
      await park();
    }

    // Lampnote's menu bar, and the rows of its Edit menu.
    const tops = (await appItems('.menubar > button, .menubar [role="menuitem"]')).slice(0, 5);
    note('the menu bar', theme, tops.length ? await check(tops, 'corner') : ['(none found)']);
    await park();
    const view = tops.find((t) => /^View$/.test(t.name)) ?? tops[0];
    if (view) {
      await mouse.click(view.x + view.w / 2, view.y + view.h / 2);
      await wait(300);
      const rows = (await appItems('.menubar-drop .menu-item:not(.off)')).slice(0, 6);
      note('a menu of the menu bar', theme, rows.length ? await check(rows) : ['(no rows)']);
      await h.page.keyboard.press('Escape');
      await h.page.keyboard.press('Escape');
      await wait(250);
    }
    await park();

    // The right-click menu on a page.
    await mouse.click(o.x + o.w / 2, o.y + o.h / 2, { button: 'right' });
    await wait(400);
    const ctx = (await appItems('.menu .menu-item')).concat(await viewerItems('[role="menuitem"]')).slice(0, 6);
    note('the right-click menu', theme, ctx.length ? await check(ctx) : ['(no menu)']);
    await h.page.keyboard.press('Escape');
    await wait(250);
    await park();

    // The command palette's rows (not the one already chosen).
    await L(() => window.__lampnote.run('palette.commands'));
    await wait(400);
    const pal = (await appItems('.palette-item:not(.sel)')).slice(0, 5);
    note('the command palette', theme, pal.length ? await check(pal) : ['(no rows)']);
    await h.page.keyboard.press('Escape');
    await wait(250);
    await park();

    // The tabs (the one not in front), the side rail, the status bar.
    note('a tab not in front', theme, await check((await appItems('.tab:not(.active)')).slice(0, 2), 'corner'));
    await park();
    note('the side rail', theme, await check((await appItems('.rail .icon-btn:not(.on)')).slice(0, 4), 'start')); // the section shown is marked already
    await park();
    note('the status bar', theme, await check((await appItems('.status span[role="button"], .status button')).slice(0, 4), 'corner'));
    await park();
  }
  for (const [group, byTheme] of Object.entries(results)) {
    const bad = Object.entries(byTheme).filter(([, none]) => none.length);
    r.note(`${group}: a row or button under the mouse looks different, in ${only.length} themes`, bad.length === 0, bad.slice(0, 4).map(([t, n]) => `${t}: ${n.slice(0, 3).join('; ')}`));
  }
  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
