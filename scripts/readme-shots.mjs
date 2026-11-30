// Takes the pictures used in README.md, from the demo document in docs/demo.
// Uses a throwaway profile; the demo document is not changed.
//   npm run build && node scripts/readme-shots.mjs
// Pictures land in docs/screenshots/.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'docs', 'demo', 'welcome.md');
// The Microsoft Store wants pictures of at least 1366 x 768. For those:
//   LAMPNOTE_SHOT_SIZE=1600x900 LAMPNOTE_SHOT_DIR=docs/store-screenshots node scripts/readme-shots.mjs
const [shotW, shotH] = (process.env.LAMPNOTE_SHOT_SIZE || '1360x860').split('x').map(Number);
const out = path.resolve(root, process.env.LAMPNOTE_SHOT_DIR || path.join('docs', 'screenshots'));
fs.mkdirSync(out, { recursive: true });
const before = fs.readFileSync(file);
const exe = process.env.LAMPNOTE_EXE;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-readme-'));
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ appearance: 'light', lightTheme: 'paper', textWidth: 'wide', sidebar: false, aiProvider: 'off' }));
fs.writeFileSync(path.join(userData, 'window.json'), JSON.stringify({ x: 20, y: 20, width: shotW, height: shotH, maximized: false }));
const app = await electron.launch({
  executablePath: exe || electronPath,
  args: exe ? [file] : [root, file],
  cwd: root,
  env: { ...process.env, LAMPNOTE_USER_DATA: userData },
});
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!window.__lampnote.active(), null, { timeout: 60000 });
  const run = (id, arg) => page.evaluate(([i, a]) => window.__lampnote.run(i, a), [id, arg]);
  const shot = (name) => page.screenshot({ path: path.join(out, name) });
  const theme = async (id) => {
    await run('theme.' + id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase()));
    await page.waitForTimeout(1500); // diagrams are redrawn in the new colours
  };
  // Park the cursor at the very end so no Markdown symbols show in the pictures.
  await page.evaluate(() => {
    const v = window.__lampnote.active().view;
    v.dispatch({ selection: { anchor: v.state.doc.length } });
    v.scrollDOM.scrollTop = 0;
  });
  await page.waitForTimeout(2500);

  await shot('editor-paper.png');
  await theme('midnight');
  await shot('editor-midnight.png');
  await theme('gazette');
  await shot('editor-gazette.png');

  await theme('paper');
  await page.evaluate(() => [...document.querySelectorAll('.menubar-btn')].find((b) => b.textContent === 'Themes').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  await page.waitForTimeout(300);
  await shot('menu-themes.png');
  await page.keyboard.press('Escape');

  await run('app.settings', 'ai');
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const sel = [...document.querySelectorAll('.modal select')].find((s) => [...s.options].some((o) => o.value === 'ollama'));
    sel.value = 'groq';
    sel.dispatchEvent(new Event('change'));
    document.getElementById('set-ai')?.scrollIntoView();
  });
  await page.waitForTimeout(900);
  await shot('settings-ai.png');
  console.log(JSON.stringify({ pictures: fs.readdirSync(out), demoUnchanged: fs.readFileSync(file).equals(before) }));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
}
