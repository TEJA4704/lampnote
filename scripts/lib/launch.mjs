// Starts the real app for a probe or a picture, with its own throwaway settings
// folder and work folder, and hands back a few helpers that use a real mouse
// and real keys. scripts/app-smoke.mjs has its own start-up (it is older and
// checks more); the probe scripts share this one.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const outDir = path.join(root, 'scripts', 'out');
export const fwd = (p) => p.replace(/\\/g, '/');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{ files?: Record<string, string | Buffer>, open?: string, settings?: object, scale?: string | number, userData?: string, work?: string, keep?: boolean, args?: string[], env?: Record<string, string> }} o
 */
export async function launch(o = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const userData = o.userData ?? fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-probe-data-'));
  const work = o.work ?? fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-probe-work-'));
  for (const [name, body] of Object.entries(o.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), body);
  }
  if (o.settings !== undefined) fs.writeFileSync(path.join(userData, 'settings.json'), typeof o.settings === 'string' ? o.settings : JSON.stringify(o.settings));
  // LAMPNOTE_TEST_WIDTH=1000 runs a probe in a small window, the way a build machine with a 1024 px screen does.
  if (process.env.LAMPNOTE_TEST_WIDTH && !fs.existsSync(path.join(userData, 'window.json'))) {
    fs.writeFileSync(path.join(userData, 'window.json'), JSON.stringify({ x: 0, y: 0, width: Number(process.env.LAMPNOTE_TEST_WIDTH), height: 740, maximized: false }));
  }
  const scale = o.scale ?? process.env.LAMPNOTE_TEST_SCALE;
  const packaged = process.env.LAMPNOTE_EXE;
  const extra = [...(scale ? [`--force-device-scale-factor=${scale}`] : []), ...(o.args ?? []), ...(o.open ? [fwd(path.isAbsolute(o.open) ? o.open : path.join(work, o.open))] : [])];
  const app = await electron.launch({
    executablePath: packaged || electronPath,
    args: packaged ? extra : [root, ...extra],
    cwd: root,
    // Out of sight and never taking the keyboard from the person at the computer (electron/background.cjs);
    // LAMPNOTE_SHOW=1 puts the window on the screen, to watch a probe.
    env: { ...process.env, LAMPNOTE_BACKGROUND: process.env.LAMPNOTE_SHOW ? '' : '1', ...(o.env ?? {}), LAMPNOTE_USER_DATA: userData },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  // LAMPNOTE_TEST_SLOW=4 runs the page four times slower, as on a build machine, to find a probe
  // step that only works on a fast computer (it clicks what is not drawn yet).
  if (Number(process.env.LAMPNOTE_TEST_SLOW) > 1) {
    const cdp = await page.context().newCDPSession(page).catch(() => null);
    await cdp?.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.LAMPNOTE_TEST_SLOW) }).catch(() => {});
  }
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 40000 });
  await wait(500);

  // Windows' own dialogs cannot be clicked from here, so they are answered: the first button, and the path in __pick.
  await app.evaluate(({ dialog }) => {
    globalThis.__asked = [];
    dialog.showMessageBox = async (_w, opt) => {
      globalThis.__asked.push(opt?.message ?? opt?.title ?? '');
      return { response: globalThis.__answer ?? 0 };
    };
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.__pick, filePath: globalThis.__pick });
    dialog.showOpenDialog = async () => ({ canceled: !globalThis.__pick, filePaths: globalThis.__pick ? [globalThis.__pick] : [] });
  });

  // The person at this computer may move the real mouse over the test window. A real move arrives with
  // "no button held", and the editor then ends the drag in progress, which looks exactly like a selection
  // fault. So such moves are counted, and drag() repeats a drag that was disturbed.
  await page.evaluate(() => {
    window.__stray = 0;
    window.addEventListener('mousemove', (e) => { if (window.__dragging && e.buttons === 0) window.__stray++; }, true);
  });

  const h = {
    app,
    page,
    work,
    userData,
    errors,
    file: (name) => fwd(path.join(work, name)),
    async open(name) {
      const full = path.isAbsolute(name) ? fwd(name) : fwd(path.join(work, name));
      await page.evaluate((f) => window.__lampnote.openFile(f).then(() => true), full); // not the document itself: it is too deep to send across
      await page.waitForFunction((t) => window.__lampnote.active()?.title === t, path.basename(full), { timeout: 10000 }).catch(() => {});
      await wait(400);
    },
    run: (id, ...args) => page.evaluate(([id, args]) => window.__lampnote.run(id, ...args), [id, args]),
    text: () => page.evaluate(() => window.__lampnote.active().view.state.doc.toString()),
    sel: () =>
      page.evaluate(() => {
        const v = window.__lampnote.active().view;
        const s = v.state.selection.main;
        return { from: s.from, to: s.to, text: v.state.sliceDoc(s.from, s.to) };
      }),
    caret: (pos) =>
      page.evaluate((pos) => {
        const v = window.__lampnote.active().view;
        const at = typeof pos === 'string' ? v.state.doc.toString().indexOf(pos) : pos;
        v.dispatch({ selection: { anchor: Math.max(0, at) }, scrollIntoView: true });
        v.focus();
        return at;
      }, pos),
    /** Screen place of the start (or end) of a piece of text. */
    placeOf: (text, atEnd = false) =>
      page.evaluate(
        ([text, atEnd]) => {
          const v = window.__lampnote.active().view;
          const i = v.state.doc.toString().indexOf(text);
          if (i < 0) return null;
          const c = v.coordsAtPos(atEnd ? i + text.length : i, atEnd ? -1 : 1);
          return c ? { x: (c.left + c.right) / 2, y: (c.top + c.bottom) / 2, pos: atEnd ? i + text.length : i } : null;
        },
        [text, atEnd],
      ),
    /** A real drag from a to b. Returns how many times it had to be repeated because the real mouse got in the way. */
    async drag(a, b, steps = 8, settle = 400) {
      for (let again = 0; ; again++) {
        await page.mouse.move(a.x, a.y);
        await page.evaluate(() => { window.__stray = 0; window.__dragging = true; });
        await page.mouse.down();
        await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps });
        await page.mouse.move(b.x, b.y, { steps });
        await page.mouse.up();
        const stray = await page.evaluate(() => { window.__dragging = false; return window.__stray; });
        await wait(settle);
        if (!stray || again >= 4) return again;
        console.log('   (the real mouse moved over the window during a drag; repeating it)');
        await page.mouse.click(a.x, a.y);
        await wait(350);
      }
    },
    async shot(name) {
      await wait(300);
      const file = path.join(outDir, `${name}.png`);
      await page.screenshot({ path: file });
      return file;
    },
    asked: () => app.evaluate(() => globalThis.__asked.splice(0)),
    async close() {
      await app.close().catch(() => {});
      if (!o.keep) {
        if (!o.userData) fs.rmSync(userData, { recursive: true, force: true });
        if (!o.work) fs.rmSync(work, { recursive: true, force: true });
      }
    },
  };
  return h;
}

/** A tiny result list for probes: prints as it goes, and a summary at the end. */
export function report(title) {
  const rows = [];
  return {
    note(name, ok, detail = '') {
      rows.push({ name, ok });
      console.log(`${ok === true ? 'ok  ' : ok === false ? 'BAD ' : 'info'}  ${name}${detail ? '  — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
    },
    done() {
      const bad = rows.filter((r) => r.ok === false);
      console.log(`\n${title}: ${rows.filter((r) => r.ok === true).length} ok, ${bad.length} bad`);
      for (const b of bad) console.log('  BAD: ' + b.name);
      return bad.length;
    },
  };
}
