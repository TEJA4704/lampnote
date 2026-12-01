// Probe: does the window come back exactly as large as it was left, over several restarts, at 100% and 125% screens?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('window size across restarts');
for (const scale of [1, 1.25, 1.5]) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p5b-data-'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p5b-work-'));
  fs.writeFileSync(path.join(work, 'a.md'), '# A\n');
  const sizes = [];
  const seen = [];
  const written = [];
  let h = await launch({ userData, work, open: 'a.md', scale });
  await h.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setBounds({ x: 120, y: 90, width: 1010, height: 720 }); });
  await wait(1000);
  sizes.push(await h.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return [w.getBounds(), w.getNormalBounds(), w.getContentBounds()].map((b) => `${b.x},${b.y} ${b.width}x${b.height}`).join(' / '); }));
  await h.app.close();
  for (let i = 0; i < 3; i++) {
    const saved = fs.readFileSync(path.join(userData, 'window.json'), 'utf8');
    written.push(saved);
    h = await launch({ userData, work, scale });
    await wait(900);
    seen.push(await h.app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0].getBounds(); return `${b.width}x${b.height}`; }));
    sizes.push(`saved ${saved}  →  ` + (await h.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return [w.getBounds(), w.getNormalBounds()].map((b) => `${b.x},${b.y} ${b.width}x${b.height}`).join(' / '); })));
    // Make the app write the size down again, as it does when the window is moved by hand. (Moving it through
    // Electron instead makes Windows itself enlarge the window by two pixels on a scaled screen, which a hand never does.)
    await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('move')); // the app's own 'window moved' handler, without asking Windows to move anything
    await wait(800);
    await h.app.close();
  }
  r.note(`screen at ${scale * 100}%: over three restarts the window keeps one size and the size written down does not creep`, new Set(seen).size === 1 && new Set(written).size === 1, { seen, written: [...new Set(written)] });
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
}
r.done();
process.exit(0);
