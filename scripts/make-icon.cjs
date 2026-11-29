// Draws the app icon (build/icon.png, 512 x 512) from the SVG below.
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
  app.quit();
});
