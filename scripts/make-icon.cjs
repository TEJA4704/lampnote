// Draws the app icon (build/icon.png, 512 x 512) and the Microsoft Store tiles
// (build/appx/*.png) from the SVG below.
//   npx electron scripts/make-icon.cjs
// The mark is a page with lines of text: it does not depend on the app's name.

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect x="24" y="24" width="464" height="464" rx="108" fill="#b4532a"/>
  <path d="M158 104h140l72 72v216a20 20 0 0 1-20 20H158a20 20 0 0 1-20-20V124a20 20 0 0 1 20-20z" fill="#f7f2e8"/>
  <path d="M298 104l72 72h-52a20 20 0 0 1-20-20z" fill="#e3d6c0"/>
  <rect x="178" y="214" width="104" height="22" rx="11" fill="#b4532a"/>
  <rect x="178" y="262" width="156" height="16" rx="8" fill="#c9b9a0"/>
  <rect x="178" y="300" width="156" height="16" rx="8" fill="#c9b9a0"/>
  <rect x="178" y="338" width="108" height="16" rx="8" fill="#c9b9a0"/>
</svg>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 500));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  const out = path.join(__dirname, '..', 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon.png'), image.resize({ width: 512, height: 512, quality: 'best' }).toPNG());
  console.log('icon written:', path.join(out, 'icon.png'), image.getSize());

  // The tiles the Microsoft Store package needs (build/appx). The same mark, centred on a clear background.
  const tiles = [
    ['StoreLogo.png', 50, 50],
    ['Square44x44Logo.png', 44, 44],
    ['Square150x150Logo.png', 150, 150],
    ['Wide310x150Logo.png', 310, 150],
    ['SmallTile.png', 71, 71],
    ['LargeTile.png', 310, 310],
  ];
  const appx = path.join(out, 'appx');
  fs.mkdirSync(appx, { recursive: true });
  for (const [name, w, h] of tiles) {
    // Drawn four times too large, then shrunk, so small tiles stay crisp.
    const k = 4;
    const side = Math.min(w, h) * k;
    win.setContentSize(w * k, h * k);
    const page = `<html><body style="margin:0;background:transparent;overflow:hidden;width:${w * k}px;height:${h * k}px;display:flex;align-items:center;justify-content:center">${svg.replace('width="512" height="512"', `width="${side}" height="${side}"`)}</body></html>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
    await new Promise((r) => setTimeout(r, 300));
    const shot = await win.webContents.capturePage({ x: 0, y: 0, width: w * k, height: h * k });
    fs.writeFileSync(path.join(appx, name), shot.resize({ width: w, height: h, quality: 'best' }).toPNG());
  }
  console.log('store tiles written:', tiles.map((t) => t[0]).join(', '));
  app.quit();
});
