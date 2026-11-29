// Opens the Settings screen at the AI helper section with one service chosen
// and saves a picture (scripts/out/settings-ai.png). Uses a throwaway profile.
//   node scripts/settings-shot.mjs [service-id] [theme]
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const service = process.argv[2] || 'gemini';
const theme = process.argv[3] || 'paper';
const exe = process.env.LAMPNOTE_EXE;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-settings-'));
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ appearance: 'light', lightTheme: theme, sidebar: false }));
const app = await electron.launch({ executablePath: exe || electronPath, args: exe ? [] : [root], cwd: root, env: { ...process.env, LAMPNOTE_USER_DATA: userData } });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await page.evaluate(() => window.__lampnote.run('app.settings', 'ai'));
  await page.waitForTimeout(900);
  const groups = await page.evaluate((id) => {
    const sel = [...document.querySelectorAll('.modal select')].find((s) => [...s.options].some((o) => o.value === 'ollama'));
    const out = [...sel.querySelectorAll('optgroup')].map((g) => g.label + ': ' + [...g.querySelectorAll('option')].map((o) => o.textContent).join(' | '));
    sel.value = id;
    sel.dispatchEvent(new Event('change'));
    document.getElementById('set-ai')?.scrollIntoView();
    return out;
  }, service);
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(root, 'scripts', 'out', 'settings-ai.png') });
  console.log(groups.join('\n'));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
}
