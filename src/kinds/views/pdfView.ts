// PDFs, to read: Mozilla's PDF.js draws the pages (src/kinds/views/pdfView.ts holds everything
// around them). Chosen over EmbedPDF on 2 Dec 2026 after measuring both on a 2,288-page book
// (scripts/bench-pdf): as fast, the same to the eye, and PDF.js reads only the parts of the file
// it needs and gives real text, so selecting, copying, find and the marker pens work on it.
//
// Sumatra's tools: pages one after another, one at a time, or two side by side; fit width, fit
// page, any zoom; turning; contents (the Outline panel); find; select and copy; links; go to a
// page; full screen; print; the same place next time; read again when the file changes; paper,
// sepia or dark pages. Lampnote's on top: the map with the chapters, "you are here", the trail,
// pins, "Where was that?", marker pens, the same PDF side by side.
//
// Nothing in a PDF runs (no scripts), nothing is fetched from the internet, and a link leaves
// Lampnote only when asked with Ctrl+click. Forms can be filled in, and Edit marks and changes
// the PDF (./pdfEdit.ts): always by adding to the end of the file, never by rewriting it.
//
// A place in a PDF is (page − 1) × 1000 + how far down the page, in thousandths.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { settings, setSetting } from '../../app/settings';
import { backend } from '../../backend/api';
import { h, icon } from '../../ui/dom';
import { openMenu, toast } from '../../ui/overlays';
import type { Crumb, RichView } from '../host';
import { mapStrip, type MapBand } from './mapStrip';
import { wayMarks } from '../places';
import { closeFindBar, openSearchBar } from '../findBar';
import { askPassword } from './readerDialogs';
import { HIGHLIGHT_COLORS, pdfEditing } from './pdfEdit';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer, ScrollMode, SpreadMode } from 'pdfjs-dist/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const PER_PAGE = 1000;
const CHUNK = 1024 * 1024;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

interface OutlineItem {
  label: string;
  level: number;
  dest: unknown;
  page: number; // 1-based, 0 when not known
  at: number;
}

/** The file read a piece at a time: PDF.js asks for the bytes it needs, and only those are read. */
class FileRange extends pdfjs.PDFDataRangeTransport {
  constructor(
    private path: string,
    length: number,
    initial: Uint8Array,
  ) {
    super(length, initial);
  }
  requestDataRange(begin: number, end: number) {
    backend()
      .readBytes(this.path, begin, end - begin)
      .then((chunk) => this.onDataRange(begin, chunk))
      .catch((err) => console.warn('reading part of the PDF failed', err));
  }
}

export function createPdfView(doc: Doc): RichView {
  const path = doc.path!;
  let pdf: pdfjs.PDFDocumentProxy | null = null;
  let task: pdfjs.PDFDocumentLoadingTask | null = null;
  let oldTask: pdfjs.PDFDocumentLoadingTask | null = null; // the one whose document is shown
  let pageCount = 0;
  let labels: string[] | null = null;
  let outline: OutlineItem[] = [];
  let ready = false;
  let failed = '';
  let opened: Promise<void> = Promise.resolve();
  let destroyed = false;
  // The password it was opened with: in memory only, while this tab is open (the page tools read
  // the file again with it). Never written anywhere.
  let password: string | undefined;
  // The file as read for the document on screen: a change is added only to exactly this file.
  let fileState = { size: 0, mtime: 0 };

  // ---- layout ----
  const pageBox = h('input', { class: 'pdf-page', type: 'text', inputmode: 'numeric', 'aria-label': 'Page', title: 'Type a page number and press Enter (Ctrl+G)' }) as HTMLInputElement;
  const pageOf = h('span', { class: 'tv-status pdf-of' });
  const zoomBtn = h('button', { class: 'btn small pdf-zoom', title: 'Zoom: click for fit width, fit page and sizes (Ctrl + wheel)' }, '');
  const btn = (iconName: string | null, label: string, tip: string, run: (e: MouseEvent) => void) => h('button', { class: 'btn small', title: tip, onclick: run }, iconName ? icon(iconName, 13) : null, label);
  const bar = h(
    'div',
    { class: 'tv-bar' },
    icon('book', 14),
    btn('chevUp', '', 'The page before (Page Up)', () => goPage(current() - 1)),
    pageBox,
    pageOf,
    btn('chevDown', '', 'The next page (Page Down)', () => goPage(current() + 1)),
    h('span', { class: 'grow' }),
    btn(null, '−', 'Smaller (Ctrl + wheel)', () => zoomBy(1 / 1.2)),
    zoomBtn,
    btn(null, '+', 'Larger (Ctrl + wheel)', () => zoomBy(1.2)),
    btn('columns', '', 'How the pages are laid out: one after another, one at a time, two side by side', (e) => layoutMenu(e)),
    btn('refresh', '', 'Turn the pages a quarter to the right', () => turn()),
    btn('eye', '', 'Paper, sepia or dark pages', (e) => tintMenu(e)),
    btn(null, 'Print', 'Print pages of this PDF', () => print()),
    btn(null, 'Full screen', 'Read in full screen (F11; Esc leaves)', () => fullScreen(true)),
  );
  const printBtn = bar.children[bar.children.length - 2];
  const problem = h('div', { class: 'tree-problem', hidden: true });
  const viewerDiv = h('div', { class: 'pdfViewer' });
  const container = h('div', { class: 'pdf-container', tabindex: '0', 'data-own-zoom': '', role: 'document', 'aria-label': 'PDF pages' }, viewerDiv);
  const stage = h('div', { class: 'pdf-stage' }, container);
  const map = mapStrip({
    onSeek: (f) => (container.scrollTop = f * (container.scrollHeight - container.clientHeight)),
    label: (f) => labelOf(Math.floor(f * pageCount) * PER_PAGE),
  });
  const body = h('div', { class: 'tv-body' }, stage, map.el);
  const el = h('div', { class: 'tv pdf-view' }, bar, problem, body);

  // ---- PDF.js's viewer ----
  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.NONE, externalLinkRel: 'noopener noreferrer nofollow', ignoreDestinationZoom: true });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({
    container: container as HTMLDivElement,
    viewer: viewerDiv as HTMLDivElement,
    eventBus,
    linkService,
    findController,
    textLayerMode: 1,
    // Links, annotations and form fields that can be filled in; no scripts (none is ever run).
    annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
    // The editor is ready but off until a tool is picked under Edit.
    annotationEditorMode: pdfjs.AnnotationEditorType.NONE,
    annotationEditorHighlightColors: HIGHLIGHT_COLORS,
    // Selecting words shows a small "Highlight" button beside them.
    enableHighlightFloatingButton: true,
    removePageBorders: false,
    maxCanvasPixels: 2 ** 25,
  } as any);
  linkService.setViewer(viewer);
  const editing = pdfEditing({
    doc,
    container,
    viewer,
    eventBus,
    pdf: () => pdf,
    pageCount: () => pageCount,
    current: () => current(),
    password: () => password,
    file: () => fileState,
    setFile: (f) => (fileState = { size: f.size, mtime: f.mtime }),
    reopen: async () => {
      const at = hereNow();
      opened = open(at);
      await opened;
    },
  });
  bar.insertBefore(editing.toggle, printBtn);
  el.insertBefore(editing.row, problem);

  // ---- opening ----
  async function open(place: number | null) {
    opening = true;
    try {
      await openNow(place);
    } finally {
      opening = false;
      // The theme changed while it was opening: draw it again in the new colours.
      if (coloursDue && !destroyed) {
        coloursDue = false;
        applyPageColors(true);
      }
    }
  }
  async function openNow(place: number | null) {
    failed = '';
    problem.hidden = true;
    ready = false;
    try {
      const st = await backend().readerOpen(path);
      fileState = { size: st.size, mtime: st.mtime };
      if (!st.size) {
        failed = 'This file is empty (0 bytes): there is nothing in it to show.';
        throw new Error(failed);
      }
      const initial = await backend().readBytes(path, 0, Math.min(st.size, CHUNK));
      const range = new FileRange(path, st.size, initial);
      const base = new URL('./', location.href).href;
      task = pdfjs.getDocument({
        range,
        length: st.size,
        // Opened again after a change was saved: the password typed before still opens it.
        ...(password ? { password } : {}),
        rangeChunkSize: CHUNK,
        disableAutoFetch: true,
        disableStream: true,
        isEvalSupported: false,
        enableXfa: false,
        cMapUrl: base + 'pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: base + 'pdfjs/standard_fonts/',
      } as any);
      task.onPassword = (update: (pw: string) => void, reason: number) => {
        askPassword(doc.title, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD).then((pw) => {
          if (pw === null) {
            failed = `${doc.title} is protected with a password. Open it again to type the password.`;
            showProblem();
            task?.destroy();
          } else {
            password = pw;
            update(pw);
          }
        });
      };
      const mine = task;
      const loaded = await mine.promise;
      if (destroyed) return void mine.destroy();
      oldTask?.destroy();
      oldTask = mine;
      pdf = loaded;
      pageCount = pdf.numPages;
      viewer.setDocument(pdf);
      linkService.setDocument(pdf, null);
      applyLayout();
      await new Promise<void>((ok) => eventBus.on('pagesinit', () => ok(), { once: true }));
      // In a hidden tab (restored in the background) the size is set once it is shown.
      if (container.offsetParent) {
        if (typeof zoomChoice === 'number') viewer.currentScale = zoomChoice;
        else viewer.currentScaleValue = zoomChoice;
      }
      lastWidth = container.offsetParent ? container.clientWidth : 0;
      labels = await pdf.getPageLabels().catch(() => null);
      outline = await readOutline();
      editing.attach(pdf);
      ready = true;
      if (place !== null) revealAt(place);
      paintBar();
      emit('reader:outline', doc);
      emit('rich:where', doc);
    } catch (err) {
      if (destroyed) return;
      if (!failed) failed = plain(err);
      // A copy shown before (the file changed on disk and the new one cannot be read): its pages
      // not yet drawn would now be read from the new file, so it goes too.
      if (oldTask) {
        try {
          viewer.setDocument(null as any);
          linkService.setDocument(null, null);
        } catch {
          /* already gone */
        }
        oldTask.destroy();
        oldTask = null;
        pdf = null;
        pageCount = 0;
        outline = [];
        emit('reader:outline', doc);
      }
      showProblem();
    }
  }
  function showProblem() {
    problem.hidden = false;
    problem.replaceChildren(icon('shield', 15), h('span', null, failed));
    emit('rich:where', doc);
  }
  function plain(err: unknown): string {
    const name = (err as any)?.name ?? '';
    const m = String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
    if (name === 'InvalidPDFException' || /Invalid PDF/i.test(m)) return 'This file is not a PDF Lampnote can read (it may be damaged, or cut short).';
    if (name === 'PasswordException') return `${doc.title} is protected with a password.`;
    return 'This PDF could not be opened: ' + m;
  }

  async function readOutline(): Promise<OutlineItem[]> {
    const raw = (await pdf!.getOutline().catch(() => null)) ?? [];
    const out: OutlineItem[] = [];
    const walk = (items: any[], level: number) => {
      for (const it of items) {
        if (out.length >= 5000) return;
        out.push({ label: String(it.title ?? '').trim().replace(/\s+/g, ' ').slice(0, 160) || '(untitled)', level, dest: it.dest, page: 0, at: 0 });
        if (it.items?.length) walk(it.items, level + 1);
      }
    };
    walk(raw, 1);
    // Where each entry leads (a page), worked out once.
    await Promise.all(
      out.map(async (o) => {
        try {
          const dest = typeof o.dest === 'string' ? await pdf!.getDestination(o.dest) : (o.dest as any[]);
          if (!Array.isArray(dest)) return;
          const ref = dest[0];
          const index = typeof ref === 'number' ? ref : await pdf!.getPageIndex(ref);
          o.page = index + 1;
          o.at = index * PER_PAGE;
        } catch {
          /* leads nowhere known */
        }
      }),
    );
    return out;
  }

  // ---- where the reader is ----
  function current(): number {
    return viewer.currentPageNumber || 1;
  }
  function pageDiv(n: number): HTMLElement | null {
    return (viewer.getPageView(n - 1) as any)?.div ?? null;
  }
  /** The place at a third of the way down the window. */
  function hereNow(): number | null {
    if (!ready) return null;
    const y = container.scrollTop + Math.min(120, container.clientHeight / 4);
    let n = current();
    for (let k = Math.max(1, n - 2); k <= Math.min(pageCount, n + 2); k++) {
      const d = pageDiv(k);
      if (d && d.offsetTop <= y && y < d.offsetTop + d.offsetHeight) n = k;
    }
    const d = pageDiv(n);
    const frac = d ? Math.max(0, Math.min(0.999, (y - d.offsetTop) / Math.max(1, d.offsetHeight))) : 0;
    return (n - 1) * PER_PAGE + Math.floor(frac * PER_PAGE);
  }
  /** A place asked for while the tab is hidden (a tab restored in the background): shown once it can be. */
  let pendingAt: number | null = null;
  function revealAt(at: number) {
    if (!container.offsetParent) {
      pendingAt = at;
      return;
    }
    pendingAt = null;
    const n = Math.max(1, Math.min(pageCount, Math.floor(at / PER_PAGE) + 1));
    const frac = (at % PER_PAGE) / PER_PAGE;
    viewer.currentPageNumber = n;
    const d = pageDiv(n);
    if (d) container.scrollTop = d.offsetTop + frac * d.offsetHeight - Math.min(120, container.clientHeight / 4);
  }
  function pageName(n: number): string {
    const l = labels?.[n - 1];
    return l && l !== String(n) ? `Page ${l} (${n})` : `Page ${n}`;
  }
  function chapterAt(page: number): OutlineItem | null {
    let best: OutlineItem | null = null;
    for (const o of outline) if (o.page && o.page <= page && (!best || o.page >= best.page)) best = o;
    return best;
  }
  function labelOf(at: number): string {
    const n = Math.floor(at / PER_PAGE) + 1;
    const ch = chapterAt(n);
    return ch ? `${pageName(n)} · ${ch.label}` : pageName(n);
  }
  function goPage(n: number) {
    if (!ready) return;
    if (!container.offsetParent) return void (pendingAt = (Math.max(1, Math.min(pageCount, n)) - 1) * PER_PAGE);
    viewer.currentPageNumber = Math.max(1, Math.min(pageCount, n));
  }

  // ---- zoom, layout, turning, tint ----
  // "auto": the page's width, but no larger than 125% (a page blown up to a wide screen reads badly).
  let zoomChoice: string | number = 'auto';
  function zoomBy(f: number) {
    if (!ready) return;
    const next = Math.max(0.1, Math.min(8, viewer.currentScale * f));
    zoomChoice = next;
    viewer.currentScale = next;
  }
  function setZoom(z: string | number) {
    zoomChoice = z;
    if (!ready) return;
    if (typeof z === 'number') viewer.currentScale = z;
    else viewer.currentScaleValue = z;
  }
  zoomBtn.addEventListener('click', (e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.bottom + 2, [
      { label: 'Fit the width (no larger than 125%)', run: () => setZoom('auto') },
      { label: 'Fit the width, however large', run: () => setZoom('page-width') },
      { label: 'Fit the whole page', run: () => setZoom('page-fit') },
      { label: 'Actual size', run: () => setZoom(1) },
      'sep',
      ...ZOOMS.map((z) => ({ label: `${Math.round(z * 100)}%`, run: () => setZoom(z) })),
    ] as any);
  });
  function applyLayout() {
    viewer.scrollMode = settings.pdfScroll === 'page' ? ScrollMode.PAGE : settings.pdfScroll === 'wrapped' ? ScrollMode.WRAPPED : ScrollMode.VERTICAL;
    viewer.spreadMode = settings.pdfSpread === 'odd' ? SpreadMode.ODD : settings.pdfSpread === 'even' ? SpreadMode.EVEN : SpreadMode.NONE;
  }
  function layoutMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const tick = (on: boolean) => (on ? 'check' : undefined);
    openMenu(r.left, r.bottom + 2, [
      { label: 'Pages one after another', icon: tick(settings.pdfScroll === 'vertical' && settings.pdfSpread === 'none'), run: () => setLayout('vertical', 'none') },
      { label: 'One page at a time', icon: tick(settings.pdfScroll === 'page' && settings.pdfSpread === 'none'), run: () => setLayout('page', 'none') },
      { label: 'Two pages side by side (a book)', icon: tick(settings.pdfSpread === 'odd'), run: () => setLayout(settings.pdfScroll === 'wrapped' ? 'vertical' : settings.pdfScroll, 'odd') },
      { label: 'Two pages side by side, cover alone', icon: tick(settings.pdfSpread === 'even'), run: () => setLayout(settings.pdfScroll === 'wrapped' ? 'vertical' : settings.pdfScroll, 'even') },
      { label: 'As many as fit across', icon: tick(settings.pdfScroll === 'wrapped'), run: () => setLayout('wrapped', 'none') },
    ] as any);
  }
  function setLayout(scroll: 'vertical' | 'page' | 'wrapped', spread: 'none' | 'odd' | 'even') {
    const at = hereNow();
    setSetting('pdfScroll', scroll);
    setSetting('pdfSpread', spread);
    applyLayout();
    if (at !== null) requestAnimationFrame(() => revealAt(at));
  }
  function turn() {
    if (!ready) return;
    viewer.pagesRotation = (viewer.pagesRotation + 90) % 360;
  }
  function tintMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pick = (t: typeof settings.pdfTint, label: string) => ({ label, icon: settings.pdfTint === t ? 'check' : undefined, run: () => setSetting('pdfTint', t) });
    openMenu(r.left, r.bottom + 2, [pick('paper', 'Pages as printed'), pick('sepia', 'Warm (sepia) pages'), pick('dark', 'Dark pages (colours turned round)'), pick('theme', "Pages in the theme's colours")] as any);
  }
  function applyTint() {
    container.classList.toggle('tint-dark', settings.pdfTint === 'dark');
    container.classList.toggle('tint-sepia', settings.pdfTint === 'sepia');
    applyPageColors(true);
  }
  // "Pages in the theme's colours": PDF.js draws the page on the theme's background and its text
  // and lines in the theme's text colour (its "page colours", made for high-contrast reading);
  // pictures keep their own colours. The viewer takes the colours up when a document is set, so a
  // change of theme reads the PDF again, at the same place.
  let shownColours = '';
  let opening = false;
  let coloursDue = false;
  function themeColours(): { background: string; foreground: string } {
    const probe = h('span', { style: { position: 'absolute', visibility: 'hidden', color: 'var(--text)', background: 'var(--bg)' } });
    (document.querySelector('.app') ?? document.body).append(probe);
    const cs = getComputedStyle(probe);
    const hex = (c: string) => {
      const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(c);
      return m ? '#' + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, '0')).join('') : c;
    };
    const out = { background: hex(cs.backgroundColor), foreground: hex(cs.color) };
    probe.remove();
    return out;
  }
  function applyPageColors(reopen: boolean) {
    const want = settings.pdfTint === 'theme' ? themeColours() : null;
    const key = want ? `${want.background}/${want.foreground}` : '';
    if (key === shownColours) return;
    // While the PDF is being opened (or opened again), the colours are taken up when it is open.
    if (opening) {
      coloursDue = true;
      return;
    }
    if (ready && editing.dirty()) {
      toast('The pages take the new colours once your marks are saved (or undone).');
      return;
    }
    shownColours = key;
    (viewer as any).pageColors = want;
    if (!want) viewerDiv.style.removeProperty('--page-bg-color');
    if (ready && reopen) opened = open(hereNow());
  }

  // ---- full screen ----
  function fullScreen(on: boolean) {
    document.documentElement.classList.toggle('reading-full', on);
    backend().setWindow({ fullscreen: on }).catch(() => {});
    if (on) {
      if (!ready) return;
      const at = hereNow();
      setTimeout(() => {
        setZoom('page-fit');
        if (at !== null) revealAt(at);
        container.focus();
      }, 250);
      toast('Full screen. Esc leaves it.');
    }
  }

  // ---- print: the pages asked for, drawn for paper, then the Windows print dialog ----
  async function print() {
    if (!ready || !pdf) return;
    const { promptDialog } = await import('../../ui/overlays');
    const n = current();
    const asked = await promptDialog('Print pages', `Which pages? For example "${n}", "1-20" or "3, 7, 10-12". This PDF has ${pageCount.toLocaleString()} pages.`, pageCount <= 30 ? `1-${pageCount}` : String(n), 'Print');
    if (asked === null) return;
    const pages = parsePages(asked, pageCount);
    if (!pages.length) return toast('No pages were named.');
    if (pages.length > 400) return toast(`${pages.length} pages is more than Lampnote prints in one go (400). Print them in parts.`);
    const holder = h('div', { class: 'pdf-print' });
    document.body.append(holder);
    document.body.classList.add('printing-pdf');
    try {
      toast(`Preparing ${pages.length} page${pages.length === 1 ? '' : 's'} for printing…`);
      for (const p of pages) {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 150 / 72 });
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width);
        c.height = Math.floor(vp.height);
        // As printed: filled-in fields and marks (saved or not) are on the paper too.
        await page.render({ canvas: c, viewport: vp, intent: 'print', annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE } as any).promise;
        const img = new Image();
        img.src = c.toDataURL('image/png');
        img.className = 'pdf-print-page';
        await img.decode().catch(() => {});
        holder.append(img);
      }
      window.print();
    } catch (err) {
      toast('Printing failed: ' + String((err as Error)?.message ?? err));
    } finally {
      document.body.classList.remove('printing-pdf');
      holder.remove();
    }
  }

  // ---- find through the whole PDF ----
  let findTotal = 0;
  let findAt = 0;
  let finding: ((n: number, done: boolean) => void) | null = null;
  eventBus.on('updatefindmatchescount', ({ matchesCount }: any) => {
    findTotal = matchesCount?.total ?? 0;
    finding?.(findTotal, false);
  });
  eventBus.on('updatefindcontrolstate', ({ state, matchesCount }: any) => {
    findTotal = matchesCount?.total ?? findTotal;
    if (state === FindState.NOT_FOUND || state === FindState.FOUND || state === FindState.WRAPPED) finding?.(findTotal, state === FindState.NOT_FOUND || (findController as any)._extractTextPromises?.length >= pageCount);
  });
  function find(): boolean {
    if (!ready) {
      toast('The PDF is still opening.');
      return true;
    }
    openSearchBar(
      el,
      {
        search(query, found, stop) {
          findAt = 0;
          findTotal = 0;
          return new Promise<number>((done) => {
            let last = -1;
            let still = 0;
            finding = (n, end) => {
              if (stop()) return done(n);
              found(n, end);
            };
            eventBus.dispatch('find', { source: null, type: '', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false, matchDiacritics: false });
            // The count grows as pages are read; it is final when it stops growing.
            const tick = setInterval(() => {
              if (stop()) {
                clearInterval(tick);
                return done(findTotal);
              }
              if (findTotal === last) still++;
              else still = 0;
              last = findTotal;
              if (still >= 6) {
                clearInterval(tick);
                found(findTotal, true);
                done(findTotal);
              }
            }, 250);
          });
        },
        show(i) {
          if (i === findAt) return;
          const back = i === (findAt - 1 + findTotal) % findTotal;
          findAt = i;
          eventBus.dispatch('find', { source: null, type: 'again', query: (findController as any).state?.query ?? '', caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: back, matchDiacritics: false });
        },
        clear() {
          finding = null;
          eventBus.dispatch('findbarclose', { source: null });
        },
      },
      () => container.focus(),
      'Find in the whole PDF…',
    );
    return true;
  }

  // ---- the map ----
  function paintMap() {
    if (!ready) return;
    const bands: MapBand[] = [];
    const top = outline.filter((o) => o.level === 1 && o.page);
    top.forEach((o, i) => bands.push({ from: (o.page - 1) / pageCount, to: ((top[i + 1]?.page ?? pageCount + 1) - 1) / pageCount, tone: i, label: o.label }));
    const total = Math.max(1, container.scrollHeight);
    map.update(container.scrollTop / total, container.clientHeight / total, wayMarks(doc, (at) => at / PER_PAGE / pageCount, `${pageCount}:${outline.length}`), bands);
  }
  function paintBar() {
    if (!ready) return;
    const n = current();
    if (document.activeElement !== pageBox) pageBox.value = labels?.[n - 1] ?? String(n);
    pageOf.textContent = `of ${pageCount.toLocaleString()}`;
    zoomBtn.textContent = `${Math.round(viewer.currentScale * 100)}%`;
  }

  // ---- events ----
  let lastPage = 0;
  eventBus.on('pagechanging', ({ pageNumber }: any) => {
    paintBar();
    if (pageNumber !== lastPage) {
      lastPage = pageNumber;
      emit('rich:where', doc);
    }
  });
  eventBus.on('scalechanging', () => paintBar());
  container.addEventListener('scroll', () => requestAnimationFrame(paintMap), { passive: true });
  // The window or the panels changed size, or a hidden tab is shown: "fit" sizes follow the new
  // width (the place stays), and a place asked for while hidden is shown now.
  let lastWidth = -1;
  new ResizeObserver(() => {
    if (ready && container.offsetParent) {
      const w = container.clientWidth;
      const firstShown = lastWidth <= 0;
      if (w > 0 && w !== lastWidth && (typeof zoomChoice === 'string' || firstShown)) {
        const at = pendingAt ?? (firstShown ? null : hereNow());
        if (typeof zoomChoice === 'string') viewer.currentScaleValue = zoomChoice;
        else viewer.currentScale = zoomChoice;
        if (at !== null) revealAt(at);
      } else if (pendingAt !== null) revealAt(pendingAt);
      lastWidth = w;
    }
    paintMap();
  }).observe(container);
  pageBox.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = pageBox.value.trim();
      const byLabel = labels ? labels.indexOf(v) : -1;
      const n = byLabel >= 0 ? byLabel + 1 : parseInt(v, 10);
      if (Number.isFinite(n)) goPage(n);
      container.focus();
    } else if (e.key === 'Escape') {
      paintBar();
      container.focus();
    }
  });
  // Links: inside the PDF they go to their page; a link out of it only with Ctrl+click.
  container.addEventListener(
    'click',
    (e) => {
      const a = (e.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href') ?? '';
      if (!href || href.startsWith('#')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!/^(https?:|mailto:)/i.test(href)) return toast('This link leads to something Lampnote does not open.');
      if (e.ctrlKey || e.metaKey) backend().openExternal(href);
      else toast(`Ctrl+click to open ${href.length > 80 ? href.slice(0, 78) + '…' : href}`);
    },
    true,
  );
  // The passage selected last, kept when the keyboard moves on (to the AI chat, say).
  let selected = '';
  const onSelection = () => {
    const s = getSelection();
    if (s && s.rangeCount && container.contains(s.anchorNode)) selected = s.toString();
  };
  document.addEventListener('selectionchange', onSelection);
  container.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    },
    { passive: false },
  );
  container.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    // Typing into a form field or a text mark, or moving a mark with the arrows: theirs, not the page's.
    if (target.closest('input, textarea, select, .annotationEditorLayer') || target.isContentEditable) return;
    const mod = e.ctrlKey || e.metaKey;
    let handled = true;
    if (e.key === 'Escape' && document.documentElement.classList.contains('reading-full')) fullScreen(false);
    else if (e.key === 'F11') fullScreen(!document.documentElement.classList.contains('reading-full'));
    else if (mod && e.key.toLowerCase() === 'g') {
      pageBox.focus();
      pageBox.select();
    } else if (mod && e.key.toLowerCase() === 'p') print();
    else if (mod && e.key === '0') setZoom('auto');
    else if (!mod && settings.pdfScroll === 'page' && (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ')) viewer.nextPage();
    else if (!mod && settings.pdfScroll === 'page' && (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp')) viewer.previousPage();
    else if (!mod && e.key === 'Home' && !e.shiftKey) goPage(1);
    else if (!mod && e.key === 'End' && !e.shiftKey) goPage(pageCount);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  const offs = [
    on('settings', (k: string) => {
      // (A new theme arrives as the 'theme' event, once its colours are in place.)
      if (k === 'pdfTint') applyTint();
      if ((k === 'pdfScroll' || k === 'pdfSpread') && ready) applyLayout();
    }),
    on('theme', applyTint),
    on('places:changed', (d: Doc) => d === doc && paintMap()),
    on('reader:changed', (d: Doc) => {
      if (d !== doc) return;
      // Marks not saved yet are not thrown away: they stay on screen, and saving them offers a
      // new PDF (they cannot be added to a file that is no longer the one they were made on).
      if (editing.dirty()) {
        toast(`${doc.title} was changed on disk. Your unsaved marks are kept here; saving them will make a new PDF.`, undefined, 8000);
        return;
      }
      const at = hereNow();
      toast(`${doc.title} was changed on disk and has been read again.`);
      opened = open(at);
    }),
  ];
  applyTint();
  opened = open(null);

  return {
    el,
    refresh() {},
    focus() {
      requestAnimationFrame(() => container.focus());
    },
    find,
    selectAll() {
      // The text of the pages drawn now (a PDF of 2,000 pages is not all drawn at once).
      const layers = viewerDiv.querySelectorAll('.textLayer');
      if (!layers.length) return;
      const s = getSelection();
      const r = document.createRange();
      r.setStartBefore(layers[0]);
      r.setEndAfter(layers[layers.length - 1]);
      s?.removeAllRanges();
      s?.addRange(r);
    },
    selectedText: () => selected,
    save: () => editing.save(),
    undo: () => editing.undo(),
    redo: () => editing.redo(),
    destroy() {
      destroyed = true;
      editing.destroy();
      password = undefined;
      document.removeEventListener('selectionchange', onSelection);
      offs.forEach((f) => f());
      closeFindBar(el);
      if (document.documentElement.classList.contains('reading-full')) fullScreen(false);
      try {
        viewer.setDocument(null as any);
        linkService.setDocument(null, null);
      } catch {
        /* already gone */
      }
      task?.destroy();
      oldTask?.destroy();
    },
    here: () => hereNow() as number,
    async reveal(at: number) {
      await opened;
      if (ready) revealAt(at);
    },
    where(): Crumb[] {
      if (!ready) return [];
      const ch = chapterAt(current());
      return ch ? [{ label: ch.label, at: ch.at }] : [];
    },
    placeLabel: (at: number) => labelOf(at),
    near: (a: number, b: number) => Math.abs(a - b) < PER_PAGE * 0.6,
    status() {
      if (failed) return 'Could not be read';
      if (!ready) return 'Opening…';
      const n = current();
      return `${pageName(n)} of ${pageCount.toLocaleString()} · ${Math.round(viewer.currentScale * 100)}%`;
    },
    outline() {
      return outline.filter((o) => o.page).map((o) => ({ label: o.label, level: o.level, at: o.at }));
    },
  } as RichView;
}

/** "3, 7, 10-12" → [3, 7, 10, 11, 12], within 1..max, in order, each once. */
export function parsePages(text: string, max: number): number[] {
  const out = new Set<number>();
  for (const part of text.replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = Math.max(1, Math.min(max, +m[1]));
    const b = Math.max(1, Math.min(max, m[2] ? +m[2] : +m[1]));
    for (let i = Math.min(a, b); i <= Math.max(a, b) && out.size <= 2000; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}
