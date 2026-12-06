// Probe: the UI/UX sweep of 6 Dec 2026 (the owner: "do one more UI and UX bug sweep"), after the
// hover sweep (p48) found that nothing showed under the mouse in the PDF view. Four families of
// what a person sees, none of them checked before:
//
//  1. Keyboard: Tab through a PDF tab; every place the keyboard stops shows that it is there
//     (the window's pixels around it change when it comes, and change back when it leaves).
//  2. Contrast: the words of the bars, the tabs, the status bar, the menus, the command palette,
//     Settings and the PDF bar against what is behind them, in all fifteen themes (4.5:1 for
//     ordinary text, 3:1 for large; what is turned off is left out, as the rule allows).
//  3. Scale and size: at 150% and 175% and in a narrow window, nothing in the bars runs off the
//     window, lies over something else, or has its words cut off.
//  4. Names: every button that shows only an icon has a name (its tooltip, and what a screen
//     reader says).
import { launch, report, wait } from '../lib/launch.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('the UI sweep of 6 Dec 2026: keyboard focus, contrast, scale, names');

const T = (x, y, s) => `BT /F1 14 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;
const content = Array.from({ length: 12 }, (_, k) => T(72, 740 - k * 22, `Line ${k + 1} of a page`)).join('\n');
const objs = {
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  5: `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
};
let pdf = '%PDF-1.7\n';
const off = {};
for (let n = 1; n <= 5; n++) {
  off[n] = pdf.length;
  pdf += `${n} 0 obj\n${objs[n]}\nendobj\n`;
}
const xref = pdf.length;
pdf += `xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(off[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
const FILES = { 'page.pdf': Buffer.from(pdf, 'latin1'), 'notes.md': '# Notes\n\nA second tab, with **words**.\n' };
const THEMES = ['paper', 'mist', 'github', 'chalk', 'journal', 'gazette', 'sepia', 'blossom', 'typewriter', 'ink', 'github-dark', 'midnight', 'charcoal', 'forest', 'dusk'];
const only = (process.env.P50_PARTS ?? 'focus,contrast,scale,names').split(',');
const themeCmd = (id) => 'theme.' + id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase());

/** Code run in the page: the element the keyboard is on, through shadow roots. */
const DEEP = `(() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; })()`;
/** Code run in the page: a CSS colour as [r, g, b, a] (any notation the browser knows). */
const RGBA = `const __c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (css) => { __c.clearRect(0, 0, 1, 1); __c.fillStyle = '#000'; __c.fillStyle = css; __c.fillRect(0, 0, 1, 1); const d = __c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };`;

async function themed(h, theme) {
  await h.page.evaluate((c) => window.__lampnote.run(c), themeCmd(theme));
  await wait(900);
}

try {
  // ================= 1. keyboard focus
  if (only.includes('focus')) {
    for (const theme of ['paper', 'github-dark']) {
      const h = await launch({ files: FILES, open: 'page.pdf', scale: 1.25, settings: { autosave: false } });
      const E = epdf(h);
      try {
        await E.ready();
        await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
        await h.open('notes.md');
        await h.open('page.pdf');
        await E.ready();
        await themed(h, theme);
        await E.ready(20000);
        await wait(600);
        await h.page.mouse.move(2, 2); // the mouse away from everything
        /** Pixels of a box of the window, as bytes of RGBA. */
        const grab = async (b) => {
          const vw = await h.page.evaluate(() => [innerWidth, innerHeight]);
          const x = Math.max(0, Math.floor(b.x - 4));
          const y = Math.max(0, Math.floor(b.y - 4));
          const clip = { x, y, width: Math.max(1, Math.min(vw[0] - x, Math.ceil(b.w + 8))), height: Math.max(1, Math.min(vw[1] - y, Math.ceil(b.h + 8))) };
          const png = (await h.page.screenshot({ clip })).toString('base64');
          return h.page.evaluate(async (b64) => {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' })); // (the page may not fetch, even a data: address)
            const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
            c.drawImage(img, 0, 0);
            return Array.from(c.getImageData(0, 0, img.width, img.height).data);
          }, png);
        };
        const changed = (a, b) => {
          let n = 0;
          for (let i = 0; i < Math.min(a.length, b.length); i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 40) n++;
          return n;
        };
        // From the start of the window: the first Tab goes to the first stop.
        await h.page.evaluate(() => { document.activeElement?.blur?.(); document.body.focus(); });
        const stops = [];
        let prev = null;
        const seen = new Set();
        // A bar of buttons (role toolbar) is one Tab stop, walked with the arrow keys: each of its
        // buttons is a stop too.
        let walking = null; // the key of the bar's first stop, while its buttons are walked
        for (let i = 0; i < 160; i++) {
          // Out of a text field in a bar: to its end, then on (the arrows move its caret first).
          if (walking && prev?.tag === 'INPUT') await h.page.keyboard.press('End');
          await h.page.keyboard.press(walking ? 'ArrowRight' : 'Tab');
          await wait(160);
          const now = await h.page.evaluate(`(() => { const a = ${DEEP}; if (!a || a === document.body) return null; const q = a.getBoundingClientRect(); const name = (a.getAttribute('aria-label') || a.title || a.textContent || a.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40); const bar = !!a.closest('[role="toolbar"]'); return { x: q.x, y: q.y, w: q.width, h: q.height, name, tag: a.tagName, bar, key: a.tagName + '|' + name + '|' + Math.round(q.x) + ',' + Math.round(q.y) }; })()`);
          if (walking && (!now || !now.bar || seen.has(now.key))) walking = null; // round the bar: on with Tab
          else if (!walking && now?.bar && !seen.has(now.key)) walking = now.key;
          if (prev) {
            // The place just left, now that the keyboard is gone from it.
            prev.after = await grab(prev);
            const n = changed(prev.focused, prev.after);
            stops.push({ name: prev.name, tag: prev.tag, w: Math.round(prev.w), h: Math.round(prev.h), changed: n });
          }
          if (!now || now.w < 2 || now.h < 2 || seen.has(now.key)) {
            if (now && seen.has(now.key) && !now.bar) break; // round the whole window once
            prev = null;
            continue;
          }
          seen.add(now.key);
          now.focused = await grab(now);
          prev = now;
        }
        // A stop shows when a fair number of pixels around it change (a ring of 1px around a
        // 24px button is about 100).
        if (process.env.P50_LIST) console.log('STOPS', stops.map((x) => `${x.tag}:${x.name}`).join(' | '));
        const unseen = stops.filter((s) => s.changed < Math.max(12, Math.min(60, (s.w + s.h) / 2)));
        r.note(`keyboard (${theme}): every place Tab stops shows it (${stops.length} stops)`, stops.length > 10 && unseen.length === 0, unseen.slice(0, 12).map((s) => `${s.tag} "${s.name}" ${s.w}x${s.h} (${s.changed} px)`));
      } finally {
        await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      }
    }
  }

  // ================= 2. contrast, in every theme
  if (only.includes('contrast')) {
    const h = await launch({ files: FILES, open: 'page.pdf', scale: 1.25, settings: { autosave: false } });
    const E = epdf(h);
    try {
      await E.ready();
      await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
      await h.open('notes.md');
      await h.open('page.pdf');
      await E.ready();
      /** The words in `roots` (selectors; "viewer" is the PDF view's own) with too little contrast. */
      const lowContrast = (where) =>
        h.page.evaluate(`(() => { ${RGBA}
          const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
          const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
          const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
          const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } } let base = rgba(getComputedStyle(document.body).backgroundColor); if (base[3] < 1) base = [255, 255, 255, 1]; for (let i = layers.length - 1; i >= 0; i--) base = [...over(layers[i], base), 1]; return base; };
          const opacityOf = (el) => { let o = 1; for (let e = el; e; e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null) o *= Number(getComputedStyle(e).opacity); return o; };
          const roots = ${JSON.stringify(where)}.flatMap((s) => s === 'viewer' ? [document.querySelector('.editor-host.active embedpdf-viewer')?.shadowRoot].filter(Boolean) : [...document.querySelectorAll(s)]);
          const out = [];
          const seen = new Set();
          for (const root of roots) {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            for (let t = walker.nextNode(); t; t = walker.nextNode()) {
              const el = t.parentElement;
              if (!el || !t.textContent.trim() || seen.has(el)) continue;
              seen.add(el);
              const q = el.getBoundingClientRect();
              if (q.width < 2 || q.height < 2 || q.bottom < 0 || q.top > innerHeight || q.right < 0 || q.left > innerWidth) continue;
              const cs = getComputedStyle(el);
              if (cs.visibility === 'hidden' || cs.display === 'none') continue;
              if (el.closest('[disabled], [aria-disabled="true"], .off, .disabled') ) continue; // turned off: exempt
              if (el.closest('.cm-content, .cm-editor .cm-line, svg, canvas')) continue; // the document itself
              const bg = bgOf(el);
              const fg0 = rgba(cs.color);
              const op = opacityOf(el) * fg0[3];
              if (op < 0.2) continue; // hidden by fading (a placeholder, an animation)
              const fg = [0, 1, 2].map((i) => fg0[i] * op + bg[i] * (1 - op));
              const size = parseFloat(cs.fontSize);
              const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
              const need = large ? 3 : 4.5;
              const got = ratio(fg, bg);
              if (got < need) out.push(t.textContent.trim().slice(0, 30) + ' ' + got.toFixed(2));
            }
          }
          return out;
        })()`);
      const per = {};
      for (const theme of process.env.P50_THEMES ? process.env.P50_THEMES.split(',') : THEMES) {
        await themed(h, theme);
        await E.ready(20000);
        await wait(500);
        const bad = [];
        bad.push(...(await lowContrast(['.menubar', '.tabs, .tab-row, .tab', '.status', '.rail', 'viewer'])).map((x) => 'bars: ' + x));
        // A menu of the menu bar, the right-click menu, the command palette.
        const top = await h.page.evaluate(() => { const b = [...document.querySelectorAll('.menubar > button, .menubar [role="menuitem"]')].find((x) => /View/.test(x.textContent)); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; });
        if (top) {
          await h.page.mouse.click(top.x, top.y);
          await wait(300);
          bad.push(...(await lowContrast(['.menubar-drop'])).map((x) => 'menu: ' + x));
          await h.page.keyboard.press('Escape');
          await h.page.keyboard.press('Escape');
        }
        if (await E.click('More tools')) {
          await wait(300);
          bad.push(...(await lowContrast(['viewer'])).map((x) => 'PDF menu: ' + x));
          await h.page.keyboard.press('Escape');
        }
        await h.page.evaluate(() => window.__lampnote.run('palette.commands'));
        await wait(400);
        bad.push(...(await lowContrast(['.palette'])).map((x) => 'palette: ' + x));
        await h.page.keyboard.press('Escape');
        await h.page.evaluate(() => window.__lampnote.run('app.settings'));
        await wait(700);
        bad.push(...(await lowContrast(['.settings, .settings-view, .overlay'])).map((x) => 'settings: ' + x));
        await h.page.keyboard.press('Escape');
        await wait(300);
        per[theme] = [...new Set(bad)];
      }
      if (process.env.P50_LIST) for (const [t, b] of Object.entries(per)) console.log('CONTRAST', t, '::', b.join(' | '));
      const failing = Object.entries(per).filter(([, b]) => b.length);
      r.note(`contrast: the words of bars, menus, palette, Settings and the PDF bar are readable, in ${THEMES.length} themes`, failing.length === 0, failing.slice(0, 6).map(([t, b]) => `${t}: ${b.slice(0, 5).join('; ')}${b.length > 5 ? ` (+${b.length - 5})` : ''}`));
    } finally {
      await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    }
  }

  // ================= 3. scale and size, and 4. names
  if (only.includes('scale') || only.includes('names')) {
    for (const [scale, width] of [[1.5, 1280], [1.75, 1280], [1, 860]]) {
      process.env.LAMPNOTE_TEST_WIDTH = String(width);
      const h = await launch({ files: FILES, open: 'page.pdf', scale, settings: { autosave: false } });
      const E = epdf(h);
      try {
        await E.ready();
        await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 10000);
        await h.open('notes.md');
        await h.open('page.pdf');
        await E.ready();
        await wait(800);
        const layout = await h.page.evaluate(`(() => {
          const vw = innerWidth;
          const sr = document.querySelector('.editor-host.active embedpdf-viewer')?.shadowRoot;
          const pick = (root, sel) => [...root.querySelectorAll(sel)].filter((b) => { const q = b.getBoundingClientRect(); const cs = getComputedStyle(b); return q.width > 1 && q.height > 1 && cs.visibility !== 'hidden' && b.offsetParent !== null; });
          const all = [...pick(document, '.menubar > *, .tab, .status > *, .rail .icon-btn, .icon-btn, .btn'), ...(sr ? pick(sr, 'button, input, [role="button"]') : [])];
          const off = [], overlap = [], cut = [], unnamed = [];
          const name = (b) => (b.getAttribute('aria-label') || b.getAttribute('title') || b.getAttribute('aria-labelledby') || b.textContent || '').trim();
          const boxes = all.map((b) => ({ b, q: b.getBoundingClientRect() }));
          for (const { b, q } of boxes) {
            const n = name(b).slice(0, 24) || b.tagName;
            if (q.left < -1 || q.right > vw + 1) off.push(n);
            if (!name(b) && b.tagName !== 'INPUT') unnamed.push(b.outerHTML.slice(0, 60));
            if (b.tagName === 'INPUT' && !b.getAttribute('aria-label') && !b.getAttribute('placeholder') && !b.labels?.length) unnamed.push('input ' + (b.name || ''));
            const cs = getComputedStyle(b);
            if (b.children.length === 0 && b.textContent.trim() && b.scrollWidth > b.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && cs.overflow !== 'visible') cut.push(n);
          }
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i], c = boxes[j];
            if (a.b.contains(c.b) || c.b.contains(a.b)) continue;
            const w = Math.min(a.q.right, c.q.right) - Math.max(a.q.left, c.q.left);
            const hh = Math.min(a.q.bottom, c.q.bottom) - Math.max(a.q.top, c.q.top);
            if (w > 3 && hh > 3) overlap.push(name(a.b).slice(0, 18) + ' / ' + name(c.b).slice(0, 18));
          }
          return { count: all.length, off, overlap, cut, unnamed, vw };
        })()`);
        const tag = `${scale * 100}%, ${width} wide`;
        if (only.includes('scale')) {
          r.note(`scale ${tag}: nothing in the bars runs off the window (${layout.count} controls, ${layout.vw}px)`, layout.off.length === 0, layout.off.slice(0, 8));
          r.note(`scale ${tag}: nothing lies over anything else`, layout.overlap.length === 0, layout.overlap.slice(0, 8));
          r.note(`scale ${tag}: no words are cut off`, layout.cut.length === 0, layout.cut.slice(0, 8));
          // A menu opened from the bar stays inside the window.
          if (await E.click('Layout')) {
            await wait(300);
            const m = await E.SR(`const m = [...sr.querySelectorAll('[role="menu"]')].find((x) => { const q = x.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(x).visibility !== 'hidden'; }); /* (a fixed menu has no offsetParent) */ if (!m) return null; const q = m.getBoundingClientRect(); return { l: q.left, r: q.right, t: q.top, b: q.bottom, vw: innerWidth, vh: innerHeight };`);
            r.note(`scale ${tag}: the Layout menu stays inside the window`, !!m && m.l >= 0 && m.r <= m.vw && m.b <= m.vh + 1, m);
            await h.page.keyboard.press('Escape');
          }
        }
        if (only.includes('names') && scale === 1.5) r.note('every button and field has a name (its tooltip, and what a screen reader says)', layout.unnamed.length === 0, layout.unnamed.slice(0, 8));
        r.note(`no errors in the window (${tag})`, h.errors.length === 0, h.errors.slice(0, 3));
      } finally {
        delete process.env.LAMPNOTE_TEST_WIDTH;
        await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      }
    }
  }
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
}
process.exit(r.done() ? 1 : 0);
