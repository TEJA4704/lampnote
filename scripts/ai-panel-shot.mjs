// Opens the demo document with the AI panel and its model switcher open, and
// saves a picture (scripts/out/ai-panel.png). Uses a throwaway profile.
//   node scripts/ai-panel-shot.mjs [theme]
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'docs', 'demo', 'welcome.md');
const theme = process.argv[2] || 'paper';
const dark = /dark|ink|midnight|charcoal|forest|dusk/.test(theme);
const exe = process.env.LAMPNOTE_EXE;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-aipanel-'));
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ appearance: dark ? 'dark' : 'light', [dark ? 'darkTheme' : 'lightTheme']: theme, textWidth: 'wide', sidebar: false, aiProvider: 'ollama', aiModel: '', rightPanel: 'ai', aiRecent: ['groq|llama-3.3-70b-versatile', 'gemini|models/gemini-flash-latest'] }),
);
fs.writeFileSync(path.join(userData, 'window.json'), JSON.stringify({ x: 20, y: 20, width: 1500, height: 900, maximized: false }));
const app = await electron.launch({ executablePath: exe || electronPath, args: exe ? [file] : [root, file], cwd: root, env: { ...process.env, LAMPNOTE_USER_DATA: userData } });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!window.__lampnote.active(), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(root, 'scripts', 'out', 'ai-panel-closed.png') });
  await page.click('.right-panel .ai-model-btn');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(root, 'scripts', 'out', 'ai-panel.png') });
  console.log(await page.evaluate(() => ({ button: document.querySelector('.right-panel .ai-model-btn')?.textContent, services: document.querySelectorAll('.ai-picker-service').length, models: document.querySelectorAll('.ai-picker-model').length })));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
}
