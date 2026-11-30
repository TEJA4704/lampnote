// Draws the two optional pictures the Microsoft Store listing shows as the
// app's main logo: "9:16 Poster art" (720 x 1080) and "1:1 Box art" (1080 x 1080).
//   npx electron scripts/store-art.cjs
// They land in docs/store-screenshots/.

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const mark = (size) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect x="24" y="24" width="464" height="464" rx="108" fill="#b4532a"/>
  <path d="M158 104h140l72 72v216a20 20 0 0 1-20 20H158a20 20 0 0 1-20-20V124a20 20 0 0 1 20-20z" fill="#f7f2e8"/>
  <path d="M298 104l72 72h-52a20 20 0 0 1-20-20z" fill="#e3d6c0"/>
  <rect x="178" y="214" width="104" height="22" rx="11" fill="#b4532a"/>
  <rect x="178" y="262" width="156" height="16" rx="8" fill="#c9b9a0"/>
  <rect x="178" y="300" width="156" height="16" rx="8" fill="#c9b9a0"/>
  <rect x="178" y="338" width="108" height="16" rx="8" fill="#c9b9a0"/>
</svg>`;

const page = (w, h, icon, title, gap) => `<html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;background:#f7f2e8;
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${gap}px;font-family:Georgia,'Times New Roman',serif;color:#2a2622">
  ${mark(icon)}
  <div style="font-size:${title}px;font-weight:600;letter-spacing:-0.01em">Lampnote</div>
  <div style="font-size:${Math.round(title * 0.3)}px;color:#6e665a;font-family:'Segoe UI',sans-serif;margin-top:-${Math.round(gap * 0.5)}px">A calm Markdown editor</div>
</body></html>`;

const pictures = [
  ['poster-art-720x1080.png', 720, 1080, 380, 96, 44],
  ['box-art-1080x1080.png', 1080, 1080, 520, 124, 48],
];

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const out = path.join(__dirname, '..', 'docs', 'store-screenshots');
  fs.mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({ width: 1080, height: 1080, show: false, frame: false, webPreferences: { offscreen: true } });
  for (const [name, w, h, icon, title, gap] of pictures) {
    win.setContentSize(w, h);
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page(w, h, icon, title, gap)));
    await new Promise((r) => setTimeout(r, 500));
    const shot = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
    fs.writeFileSync(path.join(out, name), shot.resize({ width: w, height: h, quality: 'best' }).toPNG());
    console.log('written:', name, `${w} x ${h}`);
  }
  app.quit();
});
