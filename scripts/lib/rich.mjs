// Helpers for probes of the views that are not Markdown (tables, trees, settings sheets, logs).
// Everything here uses the real mouse and the real keyboard; nothing reaches into the views.

import fs from 'node:fs';
import path from 'node:path';
import { wait } from './launch.mjs';

export function rich(h) {
  const L = (fn, arg) => h.page.evaluate(fn, arg);
  const center = (sel, text, exact = true) =>
    L(
      ([sel, text, exact]) => {
        const all = [...document.querySelectorAll('.editor-host.active ' + sel)].filter((e) => !e.closest('[hidden]'));
        const el = text === null ? all[0] : all.find((e) => (exact ? e.textContent === text : e.textContent.includes(text)));
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top };
      },
      [sel, text, exact],
    );
  const api = {
    L,
    center,
    /** Text of the document as the editor holds it (line ends as \n). */
    text: () => L(() => window.__lampnote.active().view.state.doc.toString()),
    /** Save, then the file's bytes as a binary string (so a BOM and \r\n can be compared exactly). */
    async saved(name) {
      await h.run('file.save');
      await wait(450);
      return fs.readFileSync(path.join(h.work, name)).toString('latin1');
    },
    bytes: (name) => fs.readFileSync(path.join(h.work, name)).toString('latin1'),
    toasts: () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent)),
    async clearToasts() {
      await L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    },
    /** A table cell by its text. */
    cell: (text, exact = true) => center('.tv-c', text, exact),
    /** A table cell by shown row and column. */
    cellAt: (at, col) =>
      L(
        ([at, col]) => {
          const row = [...document.querySelectorAll('.editor-host.active .tv-row')].find((r) => !r.hidden && r.dataset.at === String(at));
          const el = row?.querySelector(`.tv-c[data-col="${col}"]`);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: el.textContent };
        },
        [at, col],
      ),
    rowNumber: (at) =>
      L((at) => {
        const row = [...document.querySelectorAll('.editor-host.active .tv-row')].find((r) => !r.hidden && r.dataset.at === String(at));
        const el = row?.querySelector('.tv-num');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, at),
    /** What the table shows: its visible rows as arrays of cell text. */
    grid: () =>
      L(() =>
        [...document.querySelectorAll('.editor-host.active .tv-row')]
          .filter((r) => !r.hidden)
          .sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at))
          .map((r) => [...r.querySelectorAll('.tv-c')].map((c) => c.textContent)),
      ),
    header: () => L(() => [...document.querySelectorAll('.editor-host.active .tv-h .tv-hname')].map((x) => x.textContent)),
    status: () => L(() => document.querySelector('.editor-host.active .tv-status')?.textContent ?? ''),
    async click(p, opt) {
      await h.page.mouse.click(p.x, p.y, opt);
      await wait(180);
    },
    /** A double-click at a person's speed (the two presses a tenth of a second apart). */
    async dbl(p) {
      await h.page.mouse.click(p.x, p.y);
      await wait(110);
      await h.page.mouse.click(p.x, p.y, { clickCount: 2 });
      await wait(220);
    },
    /** A double-click as fast as the machine can make it (both presses within one screen frame). */
    async dblFast(p) {
      await h.page.mouse.dblclick(p.x, p.y);
      await wait(220);
    },
    /** Click an entry of the menu that is open. */
    async menu(label) {
      const p = await L((label) => {
        const it = [...document.querySelectorAll('.menu *')].find((x) => x.children.length === 0 && x.textContent.trim() === label);
        if (!it) return null;
        const r = (it.closest('button, [role=menuitem], .menu-item') ?? it).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, label);
      if (!p) return false;
      await h.page.mouse.click(p.x, p.y);
      await wait(250);
      return true;
    },
    menuLabels: () => L(() => [...document.querySelectorAll('.menu button, .menu [role=menuitem], .menu .menu-item')].map((x) => x.textContent.trim())),
    async type(text) {
      await h.page.keyboard.type(text);
      await wait(120);
    },
    async key(k, n = 1) {
      for (let i = 0; i < n; i++) await h.page.keyboard.press(k);
      await wait(200);
    },
    /** Open a file and wait for its rich view. */
    async open(name, sel = '.tv') {
      await h.open(name);
      for (let i = 0; i < 60; i++) {
        if (await L((sel) => !!document.querySelector('.editor-host.active ' + sel), sel)) break;
        await wait(100);
      }
      await wait(350);
    },
    focused: () => L(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}.${String(a.className).split(' ')[0]}` : ''; }),
  };
  return api;
}
