// Helpers for probes of the PDF view drawn by EmbedPDF's viewer. The viewer lives in a shadow
// root (`<embedpdf-viewer>`), so its buttons and pages are found there; everything is then done
// with the real mouse and the real keyboard.
import { wait } from './launch.mjs';

const KINDS = ['Annotate', 'Shapes', 'Insert', 'Form', 'Redact', 'Measure'];

export function epdf(h) {
  const L = (fn, a) => h.page.evaluate(fn, a);
  /** Run `body` (a function body; `sr` is the viewer's shadow root, `a` the argument). */
  const SR = (body, a) =>
    L(
      ([body, a]) => {
        const el = document.querySelector('.editor-host.active embedpdf-viewer');
        if (!el?.shadowRoot) return null;
        return new Function('sr', 'a', body)(el.shadowRoot, a);
      },
      [body, a],
    );
  /** Run `body` with the viewer's own handle as `v` (reading what it knows; never to act for a person). */
  const V = (body, a) =>
    L(
      ([body, a]) => {
        const v = document.querySelector('.editor-host.active embedpdf-viewer')?.viewer;
        if (!v) return null;
        return new Function('v', 'a', body)(v, a);
      },
      [body, a],
    );
  const status = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
  const view = (body, a) =>
    L(
      ([body, a]) => {
        const v = window.__lampnote.places.richViewOf(window.__lampnote.active());
        return v ? new Function('v', 'a', body)(v, a) : null;
      },
      [body, a],
    );
  async function until(fn, limit = 10000, step = 100) {
    const t0 = Date.now();
    for (;;) {
      if (await fn()) return Date.now() - t0;
      if (Date.now() - t0 > limit) return -1;
      await wait(step);
    }
  }
  // (The viewer keeps an invisible copy of each bar to measure what fits: aria-hidden, inert,
  // visibility hidden. Its buttons are never the ones a person sees, so they are left out.)
  const NAME = `(b) => (b.getAttribute('aria-label') || b.title || b.textContent.trim())`;
  /** The middle of a button, tab or menu row of the viewer, by its name (or the start of its words). */
  const control = (label) =>
    SR(
      `const name = ${NAME}; const all = [...sr.querySelectorAll('button, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="option"]')].filter((b) => b.offsetParent && !b.closest('[aria-hidden="true"], [inert]') && getComputedStyle(b).visibility !== 'hidden' && !b.disabled && b.getAttribute('aria-disabled') !== 'true');
       const b = all.find((b) => name(b) === a) ?? all.find((b) => b.textContent.trim().startsWith(a)); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`,
      label,
    );
  const api = {
    L,
    SR,
    V,
    view,
    status,
    until,
    control,
    /** The PDF is open: the status bar says its page. */
    ready: (limit = 20000) => until(async () => /^Page /.test(await status()), limit),
    dirty: () => L(() => !!window.__lampnote.active()?.dirty),
    /** Click a button, tab or menu row of the viewer with the real mouse. False when there is none. */
    async click(label, settle = 350) {
      let p = null;
      // As a person finds them: the kinds of tools are in the Edit menu, and "View" (back to
      // reading) is the Done button at the end of a row of tools.
      // (Since 4 Dec 2026 the six kinds are under More tools, on the main bar.)
      if (KINDS.includes(label) && !(await control(label))) await api.click('More tools');
      if (label === 'View' && !(await control('View'))) label = 'Done';
      await until(async () => (p = await control(label)) !== null, 2500);
      if (!p) return false;
      // A panel that is still sliding in moves its buttons: wait until this one stands still.
      for (let i = 0; i < 12; i++) {
        await wait(90);
        const q = await control(label);
        if (!q) return false;
        const still = Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5;
        p = q;
        if (still) break;
      }
      // As a hand does it: the pointer travels there, rests, presses, lets go. (A pointer that
      // jumps and clicks in the same instant is not what the viewer's lists are made for: a tool
      // pressed that way after a thumbnail acted on another page.)
      await h.page.mouse.move(p.x - 24, p.y - 12, { steps: 3 });
      await h.page.mouse.move(p.x, p.y, { steps: 4 });
      await wait(70);
      await h.page.mouse.down();
      await wait(50);
      await h.page.mouse.up();
      await wait(settle);
      return true;
    },
    /** Open a menu by its button, then click one of its rows. */
    async menu(button, row) {
      if (!(await api.click(button))) return false;
      const ok = await api.click(row);
      if (!ok) await h.page.keyboard.press('Escape');
      return ok;
    },
    /** The names of the viewer's buttons, tabs and menu rows on screen now. */
    shown: () => SR(`const name = ${NAME}; return [...sr.querySelectorAll('button, [role="menuitem"], [role="tab"]')].filter((b) => b.offsetParent && !b.closest('[aria-hidden="true"], [inert]') && getComputedStyle(b).visibility !== 'hidden').map(name).filter(Boolean)`),
    /**
     * Where the pages' own viewport is on the screen: of the clipped boxes holding a page picture,
     * the one the size the stage says its viewport is (the first picture alone is a thumbnail
     * when the Thumbnails panel is open).
     */
    origin: () =>
      SR(`let size = null; try { size = sr.host.viewer.get('stage').getViewportSize(); } catch {}
          const host = sr.host.getBoundingClientRect(); const seen = new Set(); let best = null, area = 0;
          for (const img of sr.querySelectorAll('img[src^="blob:"]')) for (let e = img.parentElement; e && !seen.has(e); e = e.parentElement) {
            seen.add(e); if (!/(auto|scroll|hidden)/.test(getComputedStyle(e).overflowY)) continue; const r = e.getBoundingClientRect();
            if (size && Math.abs(e.clientWidth - size.width) <= 2 && Math.abs(e.clientHeight - size.height) <= 2) return { x: r.left, y: r.top, w: r.width, h: r.height };
            if (r.width > host.width * 0.4 && r.height > host.height * 0.4 && r.width * r.height > area) { best = r; area = r.width * r.height; } }
          return best && { x: best.left, y: best.top, w: best.width, h: best.height };`),
    /** Where a page rectangle (PDF points from the page's top-left) is on the screen. */
    async onScreen(pageIndex, rect) {
      const o = await api.origin();
      const q = await V(`const q = v.get('stage').pageRectToViewport(a[0], a[1]); return q && { x: q.x, y: q.y, w: q.width, h: q.height };`, [pageIndex, rect]);
      return o && q ? { x: o.x + q.x, y: o.y + q.y, w: q.w, h: q.h } : null;
    },
    /** Where a word is drawn on the screen: its first match in the document, or on `pageIndex`. */
    async word(text, pageIndex = null) {
      const hit = await V(
        `return (async () => { const s = v.get('search'); await s.search({ text: a[0] }); const hits = s.listHits(); const h0 = a[1] === null ? hits[0] : hits.find((h) => h.pageIndex === a[1]); s.clear(); return h0 ? { page: h0.pageIndex, rect: h0.bounds } : null; })()`,
        [text, pageIndex],
      );
      if (!hit) return null;
      const box = await api.onScreen(hit.page, hit.rect);
      return box && { ...box, page: hit.page };
    },
    /** Drag across a word with the real mouse, so that it is selected. */
    async selectWord(text, pageIndex = null) {
      const b = await api.word(text, pageIndex);
      if (!b) return null;
      await h.drag({ x: b.x + 1, y: b.y + b.h / 2 }, { x: b.x + b.w - 1, y: b.y + b.h / 2 }, 8);
      return b;
    },
    here: () => view('return v.here()'),
    /** The colour of a point of the window as drawn, as "r,g,b" (read by the shell from a picture of it). */
    async pixel(x, y) {
      const shot = await h.page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 2, height: 2 } });
      return h.app.evaluate(({ nativeImage }, b64) => {
        const bmp = nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).toBitmap(); // B, G, R, A
        return [bmp[2], bmp[1], bmp[0]].join(',');
      }, shot.toString('base64'));
    },
  };
  return api;
}
