// Books (EPUB, FB2, MOBI, AZW3) and comics (CBZ, CBT, CB7), to read. Drawn by Foliate.js
// (src/vendor/foliate-js, see its NOTICE.md) in frames that run nothing and reach nothing on the
// internet. Lampnote adds: the theme's colours and type, the map beside the book (chapters as
// bands, pins and the places you stopped), "you are here", find through the whole book, marker
// pens inside the pages, and the same place next time.
//
// A place in a book is how far into it it is: a fraction of the whole, kept as a whole number
// (fraction × 10,000,000) because every place in Lampnote is a number.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { settings, setSetting } from '../../app/settings';
import { backend } from '../../backend/api';
import { h, icon } from '../../ui/dom';
import { confirmDialog, toast } from '../../ui/overlays';
import type { Crumb, RichView } from '../host';
import { mapStrip, type MapBand } from './mapStrip';
import { pens, wayMarks } from '../places';
import { openSearchBar, closeFindBar } from '../findBar';
import { jumpingFrom } from '../wayfinding';
import { PEN_STYLES } from '../highlightStyles';
import { formatBytes } from './pictureView';

const SCALE = 10_000_000;
const MIME: Record<string, string> = {
  epub: 'application/epub+zip',
  fb2: 'application/x-fictionbook+xml',
  fbz: 'application/x-zip-compressed-fb2',
  mobi: 'application/x-mobipocket-ebook',
  azw: 'application/vnd.amazon.ebook',
  azw3: 'application/vnd.amazon.mobi8-ebook',
  kf8: 'application/vnd.amazon.mobi8-ebook',
  prc: 'application/x-mobipocket-ebook',
  cbz: 'application/vnd.comicbook+zip',
};
const ext = (p: string) => p.slice(p.lastIndexOf('.') + 1).toLowerCase();
const EMPTY = 'This file is empty (0 bytes): there is nothing in it to show.';

interface TocItem {
  label: string;
  level: number;
  href: string;
  at: number;
}

export function createBookView(doc: Doc): RichView {
  const comic = doc.kind.id === 'comic';
  let path = doc.path!; // (follows the file when it is renamed in Lampnote)
  let view: any = null; // Foliate.js's <foliate-view>
  let book: any = null;
  let toc: TocItem[] = [];
  let here = 0; // fraction × SCALE: how far through the book the reader is (the end of the page shown)
  // The page shown, as a place to come back to (Back, a pin, opening again). Not `here`: that is
  // the END of the page, and going to it lands on the page after (always so at the end of a
  // chapter). This is a spot the book's own "go to" brings back to this very page.
  let place = 0;
  let loc: any = null; // Foliate.js's last "relocate"
  let ready = false;
  // Where the reader is (`place`, the page's own share of the book), from their own reading: kept
  // through a resize. Foliate.js lost it when the book's room changed size (the window made
  // narrow or wide, the sidebar shown or folded): the page jumped to the chapter's start, then
  // elsewhere (found 5 Dec 2026 by p36 once the sidebar's rail changed the room). Its own exact
  // address (a CFI) could not bring it back either, in the new layout. So when a resize has
  // settled, the book goes to the same share of the same chapter: the same words, give or take
  // a few lines.
  let readerPlace: number | null = null;
  let lastResize = 0;
  let settleTimer = 0;
  let firstSize = true;
  const keepPlace = new ResizeObserver(() => {
    if (firstSize) return void (firstSize = false);
    lastResize = Date.now();
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(async () => {
      lastResize = Date.now();
      if (readerPlace === null || !view || !ready) return;
      // Still where the reader was (the book kept its place itself): nothing to move.
      if (Math.abs(place - readerPlace) <= 1) return;
      // A passage the reader selected stays selected (asked about in the AI chat beside the book,
      // whose opening is itself such a resize: found 5 Dec 2026 by p27).
      const kept = keptSelection();
      await goFraction(readerPlace / SCALE);
      if (kept?.range.startContainer.isConnected) {
        const sel = kept.doc.getSelection();
        if (sel && sel.toString() !== kept.text) {
          sel.removeAllRanges();
          sel.addRange(kept.range);
        }
      }
    }, 320);
  });
  function keptSelection(): { doc: Document; range: Range; text: string } | null {
    for (const { doc: d } of (view?.renderer?.getContents?.() ?? []) as { doc: Document }[]) {
      const sel = d?.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed) return { doc: d, range: sel.getRangeAt(0).cloneRange(), text: sel.toString() };
    }
    return null;
  }
  let failed = '';
  let opening: Promise<void> | null = null;
  let closeArchive: (() => void) | null = null;

  // ---- layout ----
  const title = h('span', { class: 'tv-status book-title' });
  const where = h('span', { class: 'tv-status muted' });
  const btn = (iconName: string | null, label: string, tip: string, run: () => void) => h('button', { class: 'btn small', title: tip, onclick: run }, iconName ? icon(iconName, 13) : null, label);
  const smaller = btn(null, 'A−', 'Smaller text (Ctrl + wheel)', () => textSize(-10));
  const larger = btn(null, 'A+', 'Larger text (Ctrl + wheel)', () => textSize(10));
  const flowBtn = btn(null, '', '', () => setFlow(settings.bookFlow === 'scrolled' ? 'paginated' : 'scrolled'));
  // Comics: one page at a time (larger), or two side by side like an open book.
  const spreadBtn = btn(null, '', '', () => {
    setSetting('comicSpread', settings.comicSpread === 'two' ? 'one' : 'two');
  });
  const bar = h(
    'div',
    { class: 'tv-bar' },
    icon(comic ? 'image' : 'book', 14),
    title,
    where,
    h('span', { class: 'grow' }),
    btn('chevLeft', '', comic ? 'The page before (Left arrow)' : 'The page before (Left arrow, Page Up)', () => view?.goLeft()),
    btn('chevRight', '', comic ? 'The next page (Right arrow)' : 'The next page (Right arrow, Page Down, space)', () => view?.goRight()),
    comic ? null : smaller,
    comic ? null : larger,
    comic ? null : flowBtn,
    comic ? spreadBtn : null,
  );
  const problem = h('div', { class: 'tree-problem', hidden: true });
  const stage = h('div', { class: 'book-stage', tabindex: '0', 'data-own-zoom': '', role: 'document', 'aria-label': comic ? 'Comic' : 'Book' });
  const map = mapStrip({
    onSeek: (f) => goFraction(f),
    label: (f) => labelAt(Math.round(f * SCALE)),
  });
  const body = h('div', { class: 'tv-body' }, stage, map.el);
  const el = h('div', { class: 'tv book-view' + (comic ? ' comic' : '') }, bar, problem, body);

  function paintFlow() {
    flowBtn.textContent = settings.bookFlow === 'scrolled' ? 'Scroll' : 'Pages';
    flowBtn.title = settings.bookFlow === 'scrolled' ? 'Read as one long page. Click for pages side by side.' : 'Read page by page. Click to read as one long page.';
    spreadBtn.textContent = settings.comicSpread === 'two' ? 'Two pages' : 'One page';
    spreadBtn.title = settings.comicSpread === 'two' ? 'Two pages side by side. Click for one page at a time.' : 'One page at a time. Click for two side by side.';
  }
  paintFlow();

  // ---- the theme, carried into the book's pages ----
  function styles(): [string, string] {
    const app = document.querySelector('.app') ?? document.documentElement;
    const cs = getComputedStyle(app);
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
    const text = v('--text', '#222');
    const accent = v('--accent', '#b4532a');
    const muted = v('--muted', '#666');
    const font = v('--font-body', 'Georgia, serif');
    const size = Math.max(60, Math.min(220, settings.bookTextSize || 100));
    // Before the book's own styles: what a book that says nothing gets. After: what always holds.
    const before = `html { font-family: ${font}; line-height: 1.6; }`;
    const after = `
      html { color-scheme: ${isDarkTheme() ? 'dark' : 'light'}; font-size: ${size}% !important; }
      html, body { color: ${text} !important; background: transparent !important; }
      body * { color: inherit; border-color: ${muted}; }
      a, a:link, a:visited { color: ${accent} !important; }
      ::selection { background: color-mix(in srgb, ${accent} 30%, transparent); }
      img, svg, video { max-width: 100%; }
      ${pens.length ? PEN_STYLES : ''}`;
    return [before, comic ? '' : after];
  }
  function isDarkTheme(): boolean {
    const bg = getComputedStyle(document.querySelector('.app') ?? document.body).getPropertyValue('--bg').trim();
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg);
    return !!m && (parseInt(m[1], 16) * 299 + parseInt(m[2], 16) * 587 + parseInt(m[3], 16) * 114) / 1000 < 128;
  }
  function applyStyles() {
    if (!view?.renderer) return;
    if (!comic) view.renderer.setStyles?.(styles());
    paintPens();
  }
  function applyLayout() {
    const r = view?.renderer;
    if (!r) return;
    if (comic) {
      r.setAttribute('zoom', 'fit-page');
      return;
    }
    r.setAttribute('flow', settings.bookFlow === 'scrolled' ? 'scrolled' : 'paginated');
    r.setAttribute('margin', '44px');
    r.setAttribute('gap', '6%');
    r.setAttribute('max-inline-size', '720px');
    r.setAttribute('max-column-count', '2');
  }
  function textSize(by: number) {
    setSetting('bookTextSize', Math.max(60, Math.min(220, (settings.bookTextSize || 100) + by)));
  }
  function setFlow(f: 'paginated' | 'scrolled') {
    setSetting('bookFlow', f);
  }

  // ---- reading the file ----
  async function bytesOf(): Promise<Uint8Array> {
    const st = await backend().readerOpen(path);
    if (!st.size) throw new Error(EMPTY);
    if (ext(path) === 'cb7') return new Uint8Array(); // the native core reads it
    // A book is read whole (its parts are zipped together); there is no sense in a 2 GB e-book.
    if (st.size > 1024 * 1024 * 1024) throw new Error('This file is larger than 1 GB, which no book or comic is. Lampnote does not open it.');
    return backend().readBytes(path, 0, st.size);
  }
  async function makeIt(bytes: Uint8Array): Promise<any> {
    const e = ext(path);
    const name = path.split(/[\\/]/).pop() ?? 'book';
    if (e === 'cbt' || e === 'cb7') {
      const { makeComicBook } = await import('../../vendor/foliate-js/comic-book.js');
      let loader: any;
      if (e === 'cbt') loader = (await import('../archives')).tarLoader(bytes);
      else {
        loader = await (await import('../archives7z')).sevenZipLoader(path);
        closeArchive = loader.close;
      }
      return makeComicBook(loader, { name });
    }
    const { makeBook } = await import('../../vendor/foliate-js/view.js');
    return makeBook(new File([bytes as BlobPart], name, { type: MIME[e] ?? '' }));
  }

  async function open(at: number | null) {
    failed = '';
    problem.hidden = true;
    ready = false;
    title.textContent = 'Opening…';
    // The book shown now stays until the new one is ready (read again after a change on disk).
    const oldBook = book;
    const oldClose = closeArchive;
    closeArchive = null;
    let oldGone = false;
    try {
      const bytes = await bytesOf();
      book = await makeIt(bytes);
      if (comic) book.rendition = { ...(book.rendition ?? {}), layout: 'pre-paginated', spread: settings.comicSpread === 'two' ? 'auto' : 'none' };
      // Nothing a book carries as a script is even read.
      book.transformTarget?.addEventListener('load', (e: any) => {
        if (e.detail?.isScript) e.detail.allow = false;
      });
      await import('../../vendor/foliate-js/view.js');
      view?.close?.();
      view?.remove();
      oldGone = true;
      try {
        if (oldBook !== book) oldBook?.destroy?.();
      } catch {
        /* already gone */
      }
      oldClose?.();
      view = document.createElement('foliate-view');
      view.className = 'book-foliate';
      stage.replaceChildren(view);
      view.addEventListener('relocate', (e: CustomEvent) => relocated(e.detail));
      keepPlace.disconnect();
      firstSize = true;
      keepPlace.observe(stage);
      view.addEventListener('load', (e: CustomEvent) => loaded(e.detail.doc));
      // A link to another place in the book: where the reader is becomes a step for Back.
      view.addEventListener('link', () => jumpingFrom(doc));
      view.addEventListener('external-link', (e: CustomEvent) => {
        e.preventDefault();
        outside(e.detail.href_ ?? e.detail.href);
      });
      await view.open(book);
      applyLayout();
      applyStyles();
      toc = flatten(book.toc ?? []);
      title.textContent = book.metadata?.title ? String(textOf(book.metadata.title)).slice(0, 120) : doc.title;
      if (at !== null && at > 0) await view.init({ lastLocation: { fraction: at / SCALE } });
      else await view.init({ showTextStart: !comic });
      ready = true;
      emit('reader:outline', doc);
      emit('rich:where', doc);
    } catch (err) {
      if (!oldGone) {
        // The new copy could not be read: the old one is still on screen, with its archive.
        (closeArchive as (() => void) | null)?.();
        closeArchive = oldClose;
        book = oldBook;
      }
      failed = plain(err);
      title.textContent = doc.title;
      problem.hidden = false;
      problem.replaceChildren(icon('shield', 15), h('span', null, failed));
      emit('rich:where', doc);
    }
  }
  const textOf = (x: any): string => (typeof x === 'string' ? x : x && typeof x === 'object' ? (Object.values(x)[0] as string) : '');
  function plain(err: unknown): string {
    const m = String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
    const what = comic ? 'comic' : 'book';
    if (m === EMPTY || /^File not found$/.test(m)) return EMPTY;
    if (/not supported|UnsupportedType/i.test(m)) return `This file is not a ${what} Lampnote can read (it may be damaged, or in another form than its name says).`;
    // A comic is a plain archive: one locked with a password is said as that (a comic has no DRM).
    if (comic && /DRM|encrypt|protected|password/i.test(m)) return 'This comic is an archive locked with a password. Lampnote does not open locked archives: unpack it with the password, and pack the pictures again without one.';
    if (/unsafe filename/i.test(m)) return `This ${what} names its parts so that they would land outside the archive (as files made to do harm do). Lampnote does not open it.`;
    if (/DRM|encrypt|protected/i.test(m)) return 'This book is protected against copying (DRM), so no free reader can open it. The shop it came from has a reader that can.';
    if (/No supported image/i.test(m)) return 'This comic has no pictures that Lampnote can show.';
    // zip.js, fflate and the 7-Zip reader, each in its own words, for a file cut short or damaged.
    if (/central directory|zip|inflate|deflate|Checksum|UnexpectedEof|7-Zip|bad header|invalid (block|distance|code)|signature/i.test(m)) return `This ${what} is damaged or cut short: its parts cannot be unpacked.`;
    if (/larger than 1 GB/.test(m)) return m;
    return `This ${what} could not be opened: ${m}`;
  }

  function flatten(items: any[], level = 1, out: TocItem[] = []): TocItem[] {
    const fractions: number[] = view?.getSectionFractions?.() ?? [];
    for (const it of items) {
      if (!it) continue;
      let at = 0;
      try {
        const [id] = book.splitTOCHref?.(it.href) ?? [it.href];
        const index = book.sections.findIndex((s: any) => s.id === id);
        at = Math.round((fractions[index] ?? 0) * SCALE) + out.length; // + a little, so no two are the same
      } catch {
        /* no place known */
      }
      out.push({ label: String(it.label ?? '').trim().replace(/\s+/g, ' ').slice(0, 140) || '(untitled)', level, href: it.href, at });
      if (it.subitems?.length) flatten(it.subitems, level + 1, out);
    }
    return out;
  }

  // ---- where the reader is ----
  function relocated(d: any) {
    loc = d;
    here = Math.round((d.fraction ?? 0) * SCALE);
    place = here;
    try {
      const rd = view?.renderer;
      const i = Number(d.section?.current ?? d.index);
      const starts: number[] = view?.getSectionFractions?.() ?? [];
      if (!comic && rd && rd.scrolled === false && Number.isFinite(i) && starts[i] !== undefined) {
        const pages = Number(rd.pages) - 2; // (the first and the last are its own empty ones)
        const j = Number(rd.page) - 1;
        if (pages >= 1 && j >= 0 && j < pages) {
          // The book goes to "a share of a chapter" by rounding it onto its pages, the first at
          // 0 and the last at 1: this is the share that rounds to page j.
          const share = pages === 1 ? 0 : Math.min(j / (pages - 1), 1 - 1 / (4 * (pages - 1)));
          place = Math.round((starts[i] + ((starts[i + 1] ?? 1) - starts[i]) * share) * SCALE);
        }
      }
    } catch {
      /* the place stays the plain one */
    }
    // (A move made by a resize, or by the return after one, is not the reader's.)
    if (Date.now() - lastResize > 700) readerPlace = place;
    const chapter = d.tocItem?.label ? String(d.tocItem.label).trim() : '';
    where.textContent = comic ? (d.section ? `Page ${d.section.current + 1} of ${d.section.total}` : '') : chapter.slice(0, 80);
    paintMap();
    emit('rich:where', doc);
  }
  function labelAt(at: number): string {
    if (comic) {
      const n = book?.sections?.length ?? 0;
      const fractions: number[] = view?.getSectionFractions?.() ?? [];
      let i = 0;
      while (i + 1 < fractions.length && fractions[i + 1] * SCALE <= at) i++;
      return n ? `Page ${Math.min(n, i + 1)}` : '';
    }
    let label = '';
    for (const t of toc) if (t.at <= at + 2) label = t.label;
    const pct = Math.round((at / SCALE) * 100);
    return label ? `${label} · ${pct}%` : `${pct}%`;
  }
  async function goFraction(f: number) {
    if (!view || !ready) return;
    await view.goToFraction(Math.max(0, Math.min(0.9999, f)));
  }
  function outside(href: string) {
    if (!/^(https?:|mailto:)/i.test(href)) return toast('This link leads to something Lampnote does not open.');
    confirmDialog('Open this link?', `The book links to:\n\n${href}\n\nOpen it in your web browser?`, 'Open').then((yes) => {
      if (yes) backend().openExternal(href);
    });
  }

  // ---- the map: chapters as bands, the reader's window, pins and the trail ----
  function paintMap() {
    const bands: MapBand[] = [];
    const top = toc.filter((t) => t.level === 1);
    top.forEach((t, i) => bands.push({ from: t.at / SCALE, to: (top[i + 1]?.at ?? SCALE) / SCALE, tone: i, label: t.label }));
    const f = here / SCALE;
    const page = loc?.location ? Math.max(0.004, 1 / Math.max(1, loc.location.total)) : 0.01;
    map.update(Math.max(0, f - page), page, wayMarks(doc, (p) => p / SCALE, `${toc.length}:${ready}`), bands);
  }

  // ---- inside the pages: keys, wheel, pens ----
  function loaded(d: Document) {
    // Keys, the wheel and clicks inside a page frame never reach the app around it, so the trail
    // (which waits for the reader to stop moving) is told here.
    const moved = () => stage.dispatchEvent(new Event('scroll'));
    d.addEventListener('keydown', (e) => (moved(), key(e)), true);
    d.addEventListener(
      'wheel',
      (e) => {
        moved();
        if (e.ctrlKey) {
          e.preventDefault();
          if (!comic) textSize(e.deltaY < 0 ? 10 : -10);
          return;
        }
        if (comic || settings.bookFlow !== 'scrolled') {
          e.preventDefault();
          turn(e.deltaY > 0 ? 1 : -1);
        }
      },
      { passive: false },
    );
    d.addEventListener('mousedown', () => (moved(), emit('rich:where', doc)));
    // The passage selected last (each page frame has a selection of its own).
    d.addEventListener('selectionchange', () => {
      selected = d.getSelection()?.toString() ?? '';
    });
    paintPens();
  }
  let selected = '';
  let lastTurn = 0;
  function turn(by: number) {
    const now = Date.now();
    if (now - lastTurn < 260) return;
    lastTurn = now;
    by > 0 ? view?.next() : view?.prev();
  }
  /** Keys pressed while the keyboard is in the book's own pages (they never reach the window by themselves). */
  function key(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod && !e.altKey) {
      let handled = true;
      if (e.key === 'ArrowRight') view?.goRight();
      else if (e.key === 'ArrowLeft') view?.goLeft();
      else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) view?.next();
      else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) view?.prev();
      else if (e.key === 'Home') goFraction(0);
      else if (e.key === 'End') goFraction(0.9999);
      else handled = false;
      if (handled) e.preventDefault();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      find();
      return;
    }
    if (mod && !e.altKey && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'a')) return; // the page's own copy and select all
    // Every other shortcut belongs to the app (Ctrl+W, Ctrl+Tab, Ctrl+F2, Alt+Left…): passed up.
    e.preventDefault();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true }));
  }
  stage.addEventListener('keydown', (e) => {
    if (e.target !== stage) return;
    key(e);
    e.stopPropagation();
  });
  stage.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey && !comic) {
        e.preventDefault();
        textSize(e.deltaY < 0 ? 10 : -10);
      }
    },
    { passive: false },
  );

  /** Marker pens inside the book's pages (each page frame has its own highlights). */
  function paintPens() {
    if (!view?.renderer?.getContents) return;
    for (const { doc: d } of view.renderer.getContents()) {
      const win = d?.defaultView as any;
      if (!win?.CSS?.highlights || !win.Highlight) continue;
      for (let i = 0; i < 6; i++) win.CSS.highlights.delete(`pen-${i}`);
      if (!pens.length) continue;
      const sets: Record<number, Range[]> = {};
      const walker = d.createTreeWalker(d.body ?? d.documentElement, NodeFilter.SHOW_TEXT);
      let count = 0;
      for (let n = walker.nextNode(); n && count < 5000; n = walker.nextNode()) {
        const t = (n.nodeValue ?? '').toLowerCase();
        for (const pen of pens) {
          const w = pen.word.toLowerCase();
          for (let i = t.indexOf(w); i >= 0 && count < 5000; i = t.indexOf(w, i + w.length)) {
            const r = d.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + w.length);
            (sets[pen.color] ??= []).push(r);
            count++;
          }
        }
      }
      for (const [c, ranges] of Object.entries(sets)) win.CSS.highlights.set(`pen-${c}`, new win.Highlight(...ranges));
    }
  }

  // ---- find through the whole book ----
  let results: string[] = [];
  function find(): boolean {
    if (!ready || comic) {
      toast(comic ? 'A comic has no text to search.' : 'The book is still opening.');
      return true;
    }
    openSearchBar(
      el,
      {
        async search(query, found, stop) {
          results = [];
          for await (const r of view.search({ query })) {
            if (stop()) break;
            if (r === 'done') break;
            if (r.subitems) for (const s of r.subitems) results.push(s.cfi);
            found(results.length, false);
          }
          found(results.length, true);
          return results.length;
        },
        show(i) {
          const cfi = results[i];
          if (cfi) view.goTo(cfi);
        },
        clear() {
          results = [];
          view?.clearSearch?.();
        },
      },
      () => stage.focus(),
      'Find in the whole book…',
    );
    return true;
  }

  // ---- changes from elsewhere ----
  const offs = [
    on('settings', (k: string) => {
      if (k === 'bookTextSize' || k === 'theme' || k === 'appearance') applyStyles();
      if (k === 'bookFlow') {
        paintFlow();
        applyLayout();
      }
      if (k === 'comicSpread' && comic) {
        paintFlow();
        opening = open(place);
      }
    }),
    on('theme', () => applyStyles()),
    on('pens:changed', () => applyStyles()),
    on('places:changed', (d: Doc) => d === doc && paintMap()),
    on('path:renamed', () => {
      if (doc.path && doc.path !== path) path = doc.path;
    }),
    on('reader:changed', (d: Doc) => {
      if (d !== doc) return;
      toast(`${doc.title} was changed on disk and has been read again.`);
      opening = open(place);
    }),
  ];

  opening = open(null);

  return {
    el,
    refresh() {},
    focus() {
      requestAnimationFrame(() => stage.focus());
    },
    find,
    destroy() {
      keepPlace.disconnect();
      window.clearTimeout(settleTimer);
      offs.forEach((f) => f());
      closeFindBar(el);
      try {
        view?.close?.();
        book?.destroy?.();
      } catch {
        /* already gone */
      }
      closeArchive?.();
    },
    here: () => (ready ? place : null) as number,
    async reveal(at: number) {
      await opening;
      const t = toc.find((x) => x.at === at);
      if (t && view) await view.goTo(t.href);
      else await goFraction(at / SCALE);
    },
    // The bar above the book names the chapter already; a second label over the page adds nothing.
    where(): Crumb[] {
      return [];
    },
    placeLabel: (at: number) => labelAt(at),
    selectedText: () => selected,
    near: (a: number, b: number) => Math.abs(a - b) < SCALE * 0.002,
    status() {
      if (failed) return 'Could not be read';
      if (!ready) return 'Opening…';
      const pct = Math.round((here / SCALE) * 100);
      if (comic) return loc?.section ? `Page ${loc.section.current + 1} of ${loc.section.total}` : '';
      const left = loc?.time?.total ? ` · about ${Math.max(1, Math.round(loc.time.total))} min left` : '';
      const page = loc?.pageItem?.label ? ` · page ${loc.pageItem.label}` : '';
      return `${pct}%${page}${left}`;
    },
    outline() {
      return comic ? [] : toc.map((t) => ({ label: t.label, level: t.level, at: t.at }));
    },
  } as RichView;
}

export { formatBytes };
