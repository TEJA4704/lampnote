// Opens one document (read-only: nothing is typed or saved) once for each text
// width and saves a picture of the top of it, so the layout can be compared.
//   node scripts/layout-shot.mjs "F:/path/to/file.md" [theme]
// Pictures land in scripts/out/layout-<width>.png.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
const theme = process.argv[3] || 'github-dark';
if (!file || !fs.existsSync(file)) {
  console.error('Give the path of a Markdown file.');
  process.exit(1);
}
const before = fs.readFileSync(file);
const exe = process.env.LAMPNOTE_EXE;
const dark = /dark|ink/.test(theme);
const out = [];

for (const width of ['full', 'wide', 'column']) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-layout-'));
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify({ appearance: dark ? 'dark' : 'light', [dark ? 'darkTheme' : 'lightTheme']: theme, textWidth: width, sidebar: false }),
  );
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
    const facts = await page.evaluate(() => {
      const t = document.querySelector('.cm-table');
      const c = document.querySelector('.cm-content');
      const cs = getComputedStyle(c);
      return {
        window: innerWidth,
        textWidth: Math.round(c.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)),
        tableWidth: t ? Math.round(t.getBoundingClientRect().width) : null,
        tableColumns: t ? t.querySelectorAll('thead th').length : null,
        dirty: window.__lampnote.active().dirty,
      };
    });
    const shot = path.join(root, 'scripts', 'out', `layout-${width}.png`);
    await page.screenshot({ path: shot });
    out.push({ width, ...facts });
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
}
console.log(JSON.stringify({ file, theme, unchangedOnDisk: fs.readFileSync(file).equals(before), out }, null, 1));
