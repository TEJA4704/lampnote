// Opens one document (read-only: nothing is typed or saved), opens a menu and
// saves a picture, so the look of the menu bar can be checked.
//   node scripts/menu-shot.mjs "F:/path/to/file.md" [theme] [menu]
// The picture lands in scripts/out/menu.png.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
const theme = process.argv[3] || 'paper';
const menu = process.argv[4] || 'View';
if (!file || !fs.existsSync(file)) {
  console.error('Give the path of a Markdown file.');
  process.exit(1);
}
const before = fs.readFileSync(file);
const exe = process.env.LAMPNOTE_EXE;
const dark = /dark|ink/.test(theme);
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-menu-'));
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ appearance: dark ? 'dark' : 'light', [dark ? 'darkTheme' : 'lightTheme']: theme, textWidth: 'wide', sidebar: false }));
const app = await electron.launch({
  executablePath: exe || electronPath,
  args: exe ? [file] : [root, file],
  cwd: root,
  env: { ...process.env, LAMPNOTE_USER_DATA: userData },
});
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!window.__lampnote.active(), null, { timeout: 60000 });
  await page.waitForTimeout(900);
  await page.evaluate((l) => [...document.querySelectorAll('.menubar-btn')].find((b) => b.textContent === l).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), menu);
  await page.evaluate(() => [...document.querySelectorAll('.menubar-drop .menu-item')].find((r) => r.getAttribute('aria-haspopup'))?.dispatchEvent(new MouseEvent('mouseenter')));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(root, 'scripts', 'out', 'menu.png') });
  console.log(JSON.stringify({ file, theme, menu, title: await page.title(), unchangedOnDisk: fs.readFileSync(file).equals(before) }));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
}
