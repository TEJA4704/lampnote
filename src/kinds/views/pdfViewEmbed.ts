// TRIAL (branch embedpdf-trial): a PDF shown and changed by EmbedPDF 3.5's whole viewer, one
// engine for everything, in place of PDF.js + EmbedPDF 2.15's PDFium. Chosen by the setting
// pdfEngine = 'embedpdf'. Lampnote's rule stays: a PDF is only ever changed by adding to its end
// (EmbedPDF 3.5 saves that way by default, and the shell checks it, backend pdfAppend).
//
// What this trial wires to Lampnote: the bytes doorway, saving (Ctrl+S) through pdfAppend, the
// tab's unsaved mark, the theme's colours on the viewer's bars and the space behind the pages,
// the page for the status bar, "you are here", the trail and pins (a place is a page). What it
// leaves to EmbedPDF: everything else, with its own toolbars.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { backend } from '../../backend/api';
import { isDark, settings } from '../../app/settings';
import { h } from '../../ui/dom';
import { confirmDialog, toast } from '../../ui/overlays';
import type { RichView } from '../host';

const PER_PAGE = 1000;

export function createEmbedPdfView(doc: Doc): RichView {
  const path = doc.path!;
  const host = h('div', { class: 'epdf-host' });
  const el = h('div', { class: 'tv pdf-view epdf-view' }, host);
  let element: any = null;
  let viewer: any = null;
  let docId: string | null = null;
  let pageCount = 0;
  let page = 0;
  let fileState = { size: 0, mtime: 0 };
  let changed = false;
  let destroyed = false;
  let pendingPage: number | null = null;
  const stops: (() => void)[] = [];
  const t0 = performance.now();
  (window as any).__epdfTrial = { opened: 0, firstPage: 0 };

  function themeOf() {
    const probe = h('span', { style: { position: 'absolute', visibility: 'hidden' } });
    (document.querySelector('.app') ?? document.body).append(probe);
    const read = (v: string) => {
      probe.style.color = `var(${v})`;
      return getComputedStyle(probe).color;
    };
    const t = { accent: read('--accent'), background: read('--bg'), surface: read('--bg'), 'surface-raised': read('--surface'), text: read('--text'), 'text-muted': read('--muted'), border: read('--border'), hover: read('--surface'), canvas: read('--surface') };
    probe.remove();
    const dark = isDark();
    return { preference: dark ? 'dark' : 'light', accent: t.accent, [dark ? 'dark' : 'light']: t } as any;
  }

  /**
   * What the engine opens: the whole file's bytes, as EmbedPDF does on its own. The experiment of
   * reading it a piece at a time (Lampnote's change to EmbedPDF, scripts/patch-embedpdf.mjs; set
   * window.__lampnoteEmbedLazy) worked, but opened the 2,288-page book in 3.9 to 5.5 s instead of
   * 1.6 s and used no less memory: EmbedPDF's engine walks every page when it opens a document.
   */
  async function sourceOf(): Promise<any> {
    // For comparing: the viewer fetches the file itself from Lampnote's own address (one buffer,
    // no copies through the shell's message channel).
    if ((window as any).__lampnoteEmbedUrl) {
      const st = await backend().readerOpen(path);
      fileState = { size: st.size, mtime: st.mtime };
      return await (backend() as any).pdfRangeUrl(path);
    }
    if (!(window as any).__lampnoteEmbedLazy) return bytesOf();
    const st = await backend().readerOpen(path);
    fileState = { size: st.size, mtime: st.mtime };
    return { kind: 'layerFile', basePath: await (backend() as any).pdfRangeUrl(path) };
  }

  async function bytesOf(): Promise<Uint8Array> {
    const st = await backend().readerOpen(path);
    fileState = { size: st.size, mtime: st.mtime };
    const out = new Uint8Array(st.size);
    const piece = 64 * 1024 * 1024;
    for (let at = 0; at < st.size; at += piece) out.set(await backend().readBytes(path, at, Math.min(piece, st.size - at)), at);
    return out;
  }

  function setChanged(on: boolean) {
    if (changed === on) return;
    changed = on;
    doc.dirty = on;
    emit('docs:changed');
  }

  async function save(): Promise<boolean> {
    if (!viewer || !docId || !changed) return true;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await viewer.documents.download(docId));
    } catch (err) {
      toast('The PDF could not be made: ' + String((err as Error)?.message ?? err));
      return false;
    }
    try {
      const before = fileState;
      const r = await backend().pdfAppend(path, bytes, before);
      doc.mtime = r.mtime;
      fileState = { size: r.size, mtime: r.mtime };
      setChanged(false);
      // The viewer keeps the file as it opened it, with the changes beside it: the next save would
      // be built on the old file. So it opens the file as it is now, at the same page.
      await reopen();
      return true;
    } catch (err) {
      const m = String((err as Error)?.message ?? err);
      if (/ECHANGED|EREWRITE/.test(m)) {
        await confirmDialog('Not saved', `${doc.title} could not be saved by adding to its end (${m.slice(0, 80)}).`, 'OK');
      } else toast('The PDF could not be saved: ' + m);
      return false;
    }
  }

  async function reopen() {
    const at = page;
    pendingPage = at;
    element.src = await sourceOf();
  }

  // Lampnote's change to EmbedPDF keeps the text layout of the 48 pages loaded last (see
  // scripts/patch-embedpdf.mjs); a page come back to gets its layout again here, so that
  // selecting words on it works at once.
  let warming: number[] = [];
  function warmVisible(v: any) {
    warming.forEach((id) => clearTimeout(id));
    const pass = () => {
      try {
        const sel = v.get('selection');
        for (const p of v.get('stage').listVisiblePages()) void sel.ensureLoaded(p.ref);
      } catch {
        /* the document is closing */
      }
    };
    // Once soon, and once when a long jump has settled on its page.
    warming = [window.setTimeout(pass, 150), window.setTimeout(pass, 900)];
  }

  function screen(v: any, dir: 1 | -1) {
    const s = v.get('stage');
    const height = s.getViewportSize?.()?.height ?? host.clientHeight;
    s.scrollBy({ top: dir * Math.max(100, height * 0.9) });
  }

  // The page's colours, from Lampnote's own choice (pdfTint). EmbedPDF has no way to draw a page
  // in other colours (its PDFium can, but its API does not offer it), so the page pictures are
  // coloured after they are drawn: "the theme's colours" maps the page's lightness onto the
  // theme's text colour (dark parts) and background (light parts), a duotone; pictures in the
  // page are coloured too, unlike PDF.js's page colours. The filter is put inside the viewer's
  // own (open) shadow root, the only place that reaches its page pictures.
  function applyPageColours() {
    const sr: ShadowRoot | null = element?.shadowRoot ?? null;
    if (!sr) return;
    sr.querySelector('#lampnote-page-colours')?.remove();
    const tint = settings.pdfTint;
    if (tint === 'paper') return;
    const probe = h('span', { style: { position: 'absolute', visibility: 'hidden', color: 'var(--text)', background: 'var(--bg)' } });
    (document.querySelector('.app') ?? document.body).append(probe);
    const cs = getComputedStyle(probe);
    const rgb = (c: string) => (/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(c)?.slice(1, 4).map((v) => Number(v) / 255) ?? [0, 0, 0]) as number[];
    const fg = rgb(cs.color);
    const bg = rgb(cs.backgroundColor);
    probe.remove();
    const css =
      tint === 'theme'
        ? 'filter: url(#lampnote-duotone);'
        : tint === 'dark'
          ? 'filter: invert(0.9) hue-rotate(180deg);'
          : 'filter: sepia(0.35) brightness(0.97);';
    const box = document.createElement('div');
    box.id = 'lampnote-page-colours';
    box.innerHTML =
      `<style>img[src^="blob:"] { ${css} }</style>` +
      `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="lampnote-duotone" color-interpolation-filters="sRGB">` +
      `<feColorMatrix type="matrix" values="0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0 0 0 1 0"/>` +
      `<feComponentTransfer><feFuncR type="table" tableValues="${fg[0]} ${bg[0]}"/><feFuncG type="table" tableValues="${fg[1]} ${bg[1]}"/><feFuncB type="table" tableValues="${fg[2]} ${bg[2]}"/></feComponentTransfer>` +
      `</filter></svg>`;
    sr.append(box);
  }

  async function start() {
    const { default: EmbedPDF } = await import('@embedpdf/viewer');
    if (destroyed) return;
    // The bytes go to the engine's worker as they are (transferred, not copied).
    const src = await sourceOf();
    (window as any).__epdfTrial.bytesRead = Math.round(performance.now() - t0);
    element = EmbedPDF.init({
      target: host,
      src,
      theme: themeOf(),
      // (For finding where memory goes: window.__lampnoteFeatures overrides features.)
      features: { measurement: true, redaction: true, snapshots: true, ...((window as any).__lampnoteFeatures ?? {}) },
      warnBeforeLeaving: false,
      plugins: {
        stage: { scrollChaining: false },
        // For comparing: how page pictures are made ('png' by default; 'bmp' needs no encoding).
        ...((window as any).__lampnoteRenderFormat ? { render: { format: (window as any).__lampnoteRenderFormat } } : {}),
        // A PDF's own scripts never run in Lampnote (they are off by default; said here too).
        actions: { javascript: { enabled: false } },
      },
      commands: [
        { id: 'lampnote:save', label: 'Save', icon: 'save', shortcut: 'Mod+S', run: () => void save() },
        // Its own page keys are the arrows, Home and End; a screen at a time is added, as in
        // every reader (and in Lampnote's PDF.js view).
        { id: 'lampnote:screen-down', label: 'Next screen', shortcut: 'PageDown', run: ({ viewer: v }: any) => screen(v, 1) },
        { id: 'lampnote:screen-up', label: 'Previous screen', shortcut: 'PageUp', run: ({ viewer: v }: any) => screen(v, -1) },
        { id: 'lampnote:screen-space', label: 'Next screen', shortcut: 'Space', run: ({ viewer: v }: any) => screen(v, 1) },
        { id: 'lampnote:screen-shift-space', label: 'Previous screen', shortcut: 'Shift+Space', run: ({ viewer: v }: any) => screen(v, -1) },
      ],
      layout: (layout: any) => layout.replace('document:download', 'lampnote:save'),
      onReady: (v: any) => {
        viewer = v;
        applyPageColours();
        stops.push(
          v.documents.onOpened(({ documentId }: any) => {
            docId = documentId;
            (window as any).__epdfTrial.opened = Math.round(performance.now() - t0);
            if (pendingPage !== null) {
              const p = pendingPage;
              pendingPage = null;
              setTimeout(() => v.get('stage').goToPage(p), 50);
            }
          }),
          v.documents.onUnsavedChangesChanged(({ hasUnsavedChanges }: any) => setChanged(!!hasUnsavedChanges)),
          v.watch(
            () => v.get('stage').getCurrentPageIndex(),
            (index: number) => {
              page = index;
              emit('rich:where', doc);
              host.dispatchEvent(new Event('scroll'));
              warmVisible(v);
            },
            { immediate: true },
          ),
          v.watch(
            () => v.get('stage').getState?.()?.pageCount ?? v.documents.get?.()?.pageCount ?? 0,
            (n: number) => {
              pageCount = n || pageCount;
              emit('rich:where', doc);
            },
            { immediate: true },
          ),
        );
      },
    });
  }

  const offs = [
    on('theme', () => {
      if (!element) return;
      element.theme = themeOf();
      applyPageColours();
    }),
    on('settings', (k: string) => k === 'pdfTint' && applyPageColours()),
    on('reader:changed', (d: Doc) => {
      if (d !== doc || changed || !element) return;
      void reopen();
    }),
  ];
  void start();

  return {
    el,
    refresh() {},
    focus() {},
    here: () => page * PER_PAGE,
    reveal(at: number) {
      const p = Math.floor(at / PER_PAGE);
      if (viewer) viewer.get('stage').goToPage(p);
      else pendingPage = p;
    },
    where: () => [],
    placeLabel: (at: number) => `Page ${Math.floor(at / PER_PAGE) + 1}`,
    near: (a: number, b: number) => Math.abs(a - b) < PER_PAGE * 0.6,
    status: () => (viewer ? `Page ${page + 1}${pageCount ? ` of ${pageCount.toLocaleString()}` : ''} · EmbedPDF 3.5 (trial)` : 'Opening…'),
    save,
    destroy() {
      destroyed = true;
      offs.forEach((f) => f());
      stops.forEach((f) => typeof f === 'function' && f());
      element?.remove();
    },
  } as RichView;
}
