// Probe: Zoom, driven the way a person would (keys, wheel, status bar, menu), and what it does to the page.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('zoom');
const doc = '# Zoom\n\nA paragraph of text to look at while the size changes.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-zoom-data-'));
let h = await launch({ files: { 'z.md': doc }, open: 'z.md', scale: 1.25, userData });
const factor = () => h.app.evaluate(({ BrowserWindow }) => Math.round(BrowserWindow.getAllWindows()[0].webContents.getZoomFactor() * 100));
const shown = () => h.page.evaluate(() => document.querySelector('.status-zoom')?.textContent);
const state = async () => ({ setting: await h.page.evaluate(() => window.__lampnote.settings.zoom), factor: await factor(), shown: await shown() });
try {
  r.note('starts at 100%', (await state()).factor === 100 && (await shown()) === '100%', await state());
  await h.caret('A paragraph');
  await h.page.keyboard.press('Control+Shift+=');
  await wait(300);
  let s = await state();
  r.note('Ctrl+Shift+= zooms in one step', s.setting === 110 && s.factor === 110 && s.shown === '110%', s);
  await h.page.keyboard.press('Control+Shift+=');
  await wait(300);
  s = await state();
  r.note('again: 125%', s.setting === 125 && s.factor === 125, s);
  r.note('typing the shortcut wrote nothing into the document', (await h.text()) === doc);
  await h.shot('zoom-125');
  await h.page.keyboard.press('Control+Shift+-');
  await wait(300);
  s = await state();
  r.note('Ctrl+Shift+- zooms out', s.setting === 110, s);
  await h.page.keyboard.press('Control+Shift+9');
  await wait(300);
  s = await state();
  r.note('Ctrl+Shift+9 goes back to 100%', s.setting === 100 && s.factor === 100, s);
  // Ctrl + wheel
  await h.page.mouse.move(600, 300);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, -120);
  await wait(300);
  await h.page.keyboard.up('Control');
  s = await state();
  r.note('Ctrl + wheel up zooms in', s.setting === 110 && s.factor === 110, s);
  await h.page.keyboard.down('Control');
  await h.page.mouse.wheel(0, 120);
  await wait(250);
  await h.page.mouse.wheel(0, 120);
  await wait(300);
  await h.page.keyboard.up('Control');
  s = await state();
  r.note('Ctrl + wheel down twice: 90%', s.setting === 90 && s.factor === 90, s);
  // status bar button
  await h.page.hover('footer.status');
  await h.page.click('.status-zoom');
  await wait(300);
  const items = await h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item, .menu [role="menuitem"]')].map((e) => e.textContent.trim()));
  const menuBox = await h.page.evaluate(() => { const m = [...document.querySelectorAll('.menu')].pop(); if (!m) return null; const b = m.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), win: [innerWidth, innerHeight] }; });
  r.note('status bar opens a list of sizes that fits in the window', items.some((t) => t.startsWith('125%')) && items.some((t) => t.startsWith('Custom')) && menuBox && menuBox.top >= 0 && menuBox.bottom <= menuBox.win[1] && menuBox.right <= menuBox.win[0], { items, menuBox });
  await h.shot('zoom-menu');
  await h.page.evaluate(() => [...document.querySelectorAll('.menu .menu-item, .menu [role="menuitem"]')].find((e) => e.textContent.trim().startsWith('150%'))?.click());
  await wait(400);
  s = await state();
  r.note('picking 150% sets it', s.setting === 150 && s.factor === 150, s);
  // title bar strip follows the zoom, and the window buttons do not cover the app's own buttons
  const strip = await h.page.evaluate(() => { const t = document.querySelector('.titlebar, .topbar, header'); const b = t?.getBoundingClientRect(); const last = [...(t?.querySelectorAll('button') ?? [])].pop()?.getBoundingClientRect(); return { h: b && Math.round(b.height), lastRight: last && Math.round(last.right), win: innerWidth, cls: t?.className }; });
  r.note('top strip at 150% (info)', null, strip);
  await h.shot('zoom-150');
  // custom
  await h.run('view.zoomCustom');
  await wait(400);
  const input = await h.page.$('.dialog input, .modal input, input.field');
  if (input) { await input.fill('133'); await h.page.keyboard.press('Enter'); }
  await wait(400);
  s = await state();
  r.note('custom 133% is accepted', s.setting === 133 && s.factor === 133 && s.shown === '133%', s);
  await h.run('view.zoomCustom');
  await wait(300);
  const input2 = await h.page.$('.dialog input, .modal input, input.field');
  if (input2) { await input2.fill('900'); await h.page.keyboard.press('Enter'); }
  await wait(400);
  s = await state();
  r.note('custom 900% is held at 300%', s.setting === 300 && s.factor === 300, s);
  await h.shot('zoom-300');
  const over = await h.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight }));
  r.note('at 300% the window does not get its own scroll bars', over.sw <= over.iw + 1 && over.sh <= over.ih + 1, over);
  await h.run('view.zoom25');
  await wait(400);
  s = await state();
  r.note('25% from the menu command', s.setting === 25 && s.factor === 25, s);
  await h.page.keyboard.press('Control+Shift+-');
  await wait(300);
  s = await state();
  r.note('zoom out stops at 25%', s.setting === 25 && s.factor === 25, s);
  await h.run('view.zoom200');
  await wait(400);
  await h.page.hover('footer.status');
  await h.page.click('.status-zoom');
  await wait(300);
  const tall = await h.page.evaluate(() => { const m = [...document.querySelectorAll('.menu')].pop(); const b = m?.getBoundingClientRect(); return b && { top: Math.round(b.top), bottom: Math.round(b.bottom), win: innerHeight }; });
  r.note('at 200% the list of sizes stays inside the window', !!tall && tall.top >= 0 && tall.bottom <= tall.win, tall);
  await h.page.keyboard.press('Escape');
  await h.run('view.zoom75');
  await wait(400);
  s = await state();
  r.note('75% from the menu command', s.setting === 75 && s.factor === 75, s);
  // a click still lands on the right line at 75%
  const p = await h.placeOf('paragraph of text');
  await h.page.mouse.click(p.x, p.y);
  await wait(300);
  const c = await h.sel();
  r.note('a click lands where it was aimed at 75%', Math.abs(c.from - p.pos) <= 1, { got: c.from, want: p.pos });
  await h.app.close();
  // kept after a restart
  h = await launch({ open: path.join(h.work, 'z.md'), scale: 1.25, userData, work: h.work });
  s = await state();
  r.note('the zoom is kept after closing and opening the app', s.setting === 75 && s.factor === 75 && s.shown === '75%', s);
  await h.run('view.zoomReset');
  await wait(300);
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} finally {
  await h.close();
  fs.rmSync(userData, { recursive: true, force: true });
}
r.done();
