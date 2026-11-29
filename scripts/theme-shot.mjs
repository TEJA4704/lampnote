// Opens one document (read-only: nothing is typed or saved) and saves a picture
// of it in every built-in theme, plus one of the end of the document.
//   node scripts/theme-shot.mjs "F:/path/to/file.md"
// Pictures land in scripts/out/theme-<id>.png and scripts/out/end-of-document.png.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Give the path of a Markdown file.');
  process.exit(1);
}
const before = fs.readFileSync(file);
const exe = process.env.LAMPNOTE_EXE;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-theme-'));
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ textWidth: 'wide', sidebar: false }));
const app = await electron.launch({
  executablePath: exe || electronPath,
  args: exe ? [file] : [root, file],
  cwd: root,
  env: { ...process.env, LAMPNOTE_USER_DATA: userData },
});
try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!window.__lampnote.active(), null, { timeout: 60000 });
  await page.waitForTimeout(900);
  const themes = await page.evaluate(() => window.__lampnote.themes.map((t) => t.id));
  for (const id of themes) {
    await page.evaluate((t) => window.__lampnote.run('theme.' + t.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase())), id);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(root, 'scripts', 'out', `theme-${id}.png`) });
  }
  await page.evaluate(() => {
    window.__lampnote.run('theme.paper');
    const s = window.__lampnote.active().view.scrollDOM;
    s.scrollTop = s.scrollHeight;
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(root, 'scripts', 'out', 'end-of-document.png') });
  console.log(JSON.stringify({ file, themes, unchangedOnDisk: fs.readFileSync(file).equals(before) }));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
}
