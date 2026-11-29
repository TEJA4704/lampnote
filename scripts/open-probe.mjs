// Opens one real document in the desktop app (read-only: nothing is typed or
// saved) and reports how long it takes to appear and to scroll.
//   node scripts/open-probe.mjs "F:/path/to/file.md"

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
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-probe-'));
const before = fs.readFileSync(file);
const exe = process.env.LAMPNOTE_EXE;
const t0 = Date.now();
const app = await electron.launch({
  executablePath: exe || electronPath,
  args: exe ? [file] : [root, file],
  cwd: root,
  env: { ...process.env, LAMPNOTE_USER_DATA: userData },
});
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!window.__lampnote.active(), null, { timeout: 60000 });
  const ready = Date.now() - t0;
  const info = await page.evaluate(async () => {
    const d = window.__lampnote.active();
    const v = d.view;
    const s = v.scrollDOM;
    const frames = [];
    let last = performance.now();
    const steps = 40;
    for (let i = 1; i <= steps; i++) {
      s.scrollTop = (s.scrollHeight * i) / steps;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const now = performance.now();
      frames.push(now - last);
      last = now;
    }
    frames.sort((a, b) => a - b);
    return {
      title: d.title,
      lines: v.state.doc.lines,
      chars: v.state.doc.length,
      dirty: d.dirty,
      medianStep: Math.round(frames[Math.floor(frames.length / 2)]),
      worstStep: Math.round(frames[frames.length - 1]),
    };
  });
  await page.screenshot({ path: path.join(root, 'scripts', 'out', 'probe.png') });
  console.log(JSON.stringify({ file, startToReadyMs: ready, ...info, unchangedOnDisk: fs.readFileSync(file).equals(before) }, null, 1));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
}
