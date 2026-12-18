// PDFs, shown and changed by EmbedPDF's whole viewer: one engine (PDFium, in a worker) for
// reading, marking, forms, signing, blacking out and the pages. Lampnote runs its own fork of
// EmbedPDF 3.5.0 (Apache-2.0; ../embedpdf-fork, packed into vendor/embedpdf, the whole
// difference in vendor/embedpdf/lampnote.patch): it lets go of the text layout of pages no
// longer on screen, takes a budget for the engine's memory, and has Page Down, Page Up and Space.
//
// EmbedPDF draws its own toolbars and panels. Lampnote keeps what is its own around them:
//  - Saving. A PDF is only ever changed by adding to its end (EmbedPDF saves that way, and the
//    shell checks every byte before it writes: backend pdfAppend). What cannot be added to the
//    end (blacking out, which must take the words out of the file; a password; a clean copy) is
//    written as a new PDF, and the one open stays as it is. Earlier saves can be gone back to.
//  - Nothing in a PDF runs, nothing is fetched from the internet, and a link leaves Lampnote
//    only with Ctrl+click.
//  - The tab's unsaved mark, the status bar, the Outline panel, "you are here", the trail and
//    pins, find, the passage for the AI helper, full screen, the theme's colours.
//
// A place in a PDF is (page − 1) × 1000 + how far down the page, in thousandths.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { backend } from '../../backend/api';
import { isDark, settings, setSetting } from '../../app/settings';
import { basename, dirname, norm } from '../../core/path';
import { jumpingFrom } from '../wayfinding';
import { mapStrip, type MapBand } from './mapStrip';
import { activePackId, viewerIcons } from '../../ui/icons';
import { runPdfJob, type TextChange } from '../pdfium/tools';
import { linesOf, type TextLine } from './pdfTextLines';
import { wayMarks } from '../places';
import { h } from '../../ui/dom';
import { confirmDialog, openMenu, openModal, openPalette, toast, type MenuItem } from '../../ui/overlays';
import type { Crumb, RichView } from '../host';
import { askNewPassword, askPassword } from './readerDialogs';

const PER_PAGE = 1000;
/**
 * The everyday tools, as icons on the Edit row (as in 1.1.0's Edit bar). `in: 'place'`: the tool
 * is taken where it is, and a second click puts it down. A signature is chosen or drawn first,
 * in its panel. Blacking out goes to its own row, where the marks are also applied.
 */
const EVERYDAY = [
  { tool: 'highlight', mode: 'annotate', label: 'Highlight', icon: 'highlight', in: 'place' },
  { tool: 'ink', mode: 'annotate', label: 'Draw', icon: 'pencilMarker', in: 'place' },
  { tool: 'free-text', mode: 'annotate', label: 'Text', icon: 'freeText', in: 'place' },
  { tool: 'note', mode: 'annotate', label: 'Note', icon: 'comment', in: 'place' },
  { tool: 'image', mode: 'insert', label: 'Picture', icon: 'photo', in: 'place' },
  { tool: 'signature', mode: 'insert', label: 'Signature', icon: 'signature', in: 'panel', panel: 'signatures' },
  { tool: 'redact', mode: 'redact', label: 'Black out', icon: 'redact', in: 'row' },
] as const;
/** Hints already given this session (each is said once). */
const HINTS = new Set<string>();
/** The six kinds of tools, each a row of its own. */
const KINDS_OF_TOOLS = ['annotate', 'shapes', 'insert', 'form', 'redact', 'measure'];
const MB = 1024 * 1024;
// What the engine keeps in its memory between jobs (the fork's setting). EmbedPDF's defaults
// (384 MB of parsed pages, 128 MB of decoded pictures) suit a server; on a 2,288-page book they
// let the engine grow to 685 MB. With these it stays under 250 MB, and a page come back to is
// parsed again in a few milliseconds.
const ENGINE_MEMORY = { parsedPagesBytes: 64 * MB, decodedImagesBytes: 32 * MB };

interface OutlineEntry {
  label: string;
  level: number;
  page: number; // 0-based
  at: number;
}
interface Earlier {
  size: number;
  at: number;
  what: string;
}

/** The note of earlier saves, by file. A damaged one (not a list by file) is started afresh. */
async function savesNow(): Promise<Record<string, Earlier[]>> {
  const got = await backend().storeGet<Record<string, Earlier[]>>('pdfSaves').catch(() => null);
  return got && typeof got === 'object' && !Array.isArray(got) ? got : {};
}
async function earlierOf(path: string): Promise<Earlier[]> {
  const all = await savesNow();
  const list = all[norm(path).toLowerCase()];
  return Array.isArray(list) ? list.filter((e) => e && typeof e.size === 'number') : [];
}
async function setEarlier(path: string, list: Earlier[]) {
  const all = await savesNow();
  const key = norm(path).toLowerCase();
  if (list.length) all[key] = list.slice(-50);
  else delete all[key];
  const keys = Object.keys(all);
  if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((k) => delete all[k]);
  await backend().storeSet('pdfSaves', all).catch(() => {});
}
// How each PDF was last looked at (zoom, one page or two, scrolling or page by page, turned, and
// the place), kept beside the app, never in the PDF; and the layout chosen last, for a PDF opened
// for the first time.
interface StoredViews {
  last?: Record<string, unknown>;
  files: Record<string, { state: any; at: number }>;
}
const LAYOUT_KEYS = ['flow', 'layout', 'spread'] as const;
async function viewsNow(): Promise<StoredViews> {
  const got = await backend().storeGet<StoredViews>('pdfViews').catch(() => null);
  const files = got && typeof got === 'object' && got.files && typeof got.files === 'object' && !Array.isArray(got.files) ? got.files : {};
  const last = got && typeof got === 'object' && got.last && typeof got.last === 'object' && !Array.isArray(got.last) ? got.last : undefined;
  return { last, files };
}
// One write at a time: each reads the whole note, changes its part and writes it back, so two at
// once (several PDF tabs noted as the window closes) would lose one of them.
let viewWrites: Promise<void> = Promise.resolve();
function rememberView(path: string, state: any): Promise<void> {
  viewWrites = viewWrites.then(() => rememberViewNow(path, state)).catch(() => {});
  return viewWrites;
}
async function rememberViewNow(path: string, state: any) {
  if (!state || typeof state !== 'object') return;
  const all = await viewsNow();
  all.files[norm(path).toLowerCase()] = { state, at: Date.now() };
  all.last = Object.fromEntries(LAYOUT_KEYS.filter((k) => state[k] !== undefined).map((k) => [k, state[k]]));
  const keys = Object.keys(all.files);
  if (keys.length > 200) keys.sort((a, b) => (all.files[a].at ?? 0) - (all.files[b].at ?? 0)).slice(0, keys.length - 200).forEach((k) => delete all.files[k]);
  await backend().storeSet('pdfViews', all).catch(() => {});
}

/** A PDF renamed in Lampnote: what is kept about it (its earlier saves, how it was looked at) goes to the new name. */
function moveKept(from: string, to: string): Promise<void> {
  viewWrites = viewWrites.then(() => moveKeptNow(from, to)).catch(() => {});
  return viewWrites;
}
async function moveKeptNow(from: string, to: string) {
  const a = norm(from).toLowerCase();
  const b = norm(to).toLowerCase();
  if (a === b) return;
  const saves = await savesNow();
  if (saves[a]) {
    saves[b] = saves[a];
    delete saves[a];
    await backend().storeSet('pdfSaves', saves).catch(() => {});
  }
  const views = await viewsNow();
  if (views.files[a]) {
    views.files[b] = views.files[a];
    delete views.files[a];
    await backend().storeSet('pdfViews', views).catch(() => {});
  }
}

function plainError(err: unknown): string {
  return String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
}

// The password each open PDF was opened with: in memory only, while its tab is open. Kept here,
// by tab, so that a second view of the same PDF (side by side) does not ask again, and so that a
// PDF made out of a protected one (pages copied out) can be given the same password.
const openPasswords = new Map<number, string>();

// The viewer hands a file over (a page saved as a picture, pages copied out, a file that was
// attached to the PDF) the way a web page does: as a download. Lampnote has no downloads: it
// asks where the file goes, in the folder of the PDF, writes it, and says so.
let downloadsOwned = false;
function ownDownloads() {
  if (downloadsOwned) return;
  downloadsOwned = true;
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target as HTMLAnchorElement | null;
      if (!(a instanceof HTMLAnchorElement) || !a.hasAttribute('download') || !a.href.startsWith('blob:')) return;
      e.preventDefault();
      e.stopPropagation();
      const name = a.download || 'file';
      // (Its address is good for a second: it is read at once.)
      const reading = fetch(a.href).then((r) => r.arrayBuffer());
      void (async () => {
        try {
          let bytes: Uint8Array = new Uint8Array(await reading);
          const { active } = await import('../../app/docs');
          const source = active();
          const from = source?.path ?? null;
          // Pages copied out of a PDF that is protected with a password: the new PDF gets the
          // same password. (The viewer writes it open to anyone; nobody asked for that.)
          const pw = source && /\.pdf$/i.test(name) ? openPasswords.get(source.id) : undefined;
          if (pw) {
            bytes = (await runPdfJob({ bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, step: { do: 'protect', password: pw } })).bytes;
          }
          const saved = await backend().saveBytesAs(from ? `${dirname(from)}/${name}` : name, bytes, from);
          if (saved) toast(pw ? `${basename(saved)} is saved, protected with the same password as ${source!.title}.` : `${basename(saved)} is saved.`);
        } catch (err) {
          const m = plainError(err);
          toast(/ESAME/.test(m) ? 'It needs a name of its own: it cannot take the place of the PDF it came from.' : 'The file could not be saved: ' + m);
        }
      })();
    },
    true,
  );
}

/**
 * `second`: the second view of a PDF shown twice, side by side. It is for reading (the viewer's
 * own read-only mode): two views that could both change one file would each save over what the
 * other holds. It reads the file again when the first view saves.
 */
export function createPdfView(doc: Doc, second = false): RichView {
  ownDownloads();
  let path = doc.path!; // (follows the file when it is renamed in Lampnote)
  const host = h('div', { class: 'epdf-host', 'data-own-zoom': '' });
  const problem = h('div', { class: 'tree-problem', hidden: true });
  // The map beside the pages (as in 1.1.0): the chapters as bands, where you are, pins and the
  // places you stopped at; a click goes there.
  const map = mapStrip({
    onSeek: (f) => {
      if (!pageCount) return;
      jumpingFrom(doc);
      revealAt(Math.min(pageCount * PER_PAGE - 1, Math.max(0, Math.floor(f * pageCount * PER_PAGE))));
    },
    label: (f) => (pageCount ? labelOf(Math.floor(f * pageCount) * PER_PAGE) : ''),
  });
  const body = h('div', { class: 'tv-body' }, host, map.el);
  const el = h('div', { class: 'tv pdf-view epdf-view' }, problem, body);
  let element: any = null;
  let viewer: any = null;
  let docId: string | null = null;
  let pageCount = 0;
  let page = 0;
  let zoom = 1;
  let fileState = { size: 0, mtime: 0 };
  let changed = false;
  let blackedOut = false; // words were taken out since the last save: the save is a new PDF
  let propertiesChanged = false; // the title, author… changed since the last save (not in Undo)
  // The PDF's own text changed and not saved yet: the PDF as it is with those changes (the
  // viewer shows it), and the states before each change, for Undo. Saved like any other change.
  let pendingBytes: Uint8Array | null = null;
  let textUndo: (Uint8Array | null)[] = [];
  // The viewer changed something (a mark) since it opened what it shows.
  let viewerChangedSinceOpen = false;
  let destroyed = false;
  let failed = '';
  let outline: OutlineEntry[] = [];
  let selected = '';
  // The password it was opened with: in memory only, while this tab is open (after a save the
  // file is read again with it). Never written anywhere.
  let password: string | undefined = openPasswords.get(doc.id);
  const setPassword = (pw: string | undefined) => {
    password = pw;
    // (A second view never takes the password away from the first.)
    if (pw) openPasswords.set(doc.id, pw);
    else if (!second) openPasswords.delete(doc.id);
  };
  // Where to land once the document has opened (a pin, the trail, the place before a save).
  let pendingPlace: number | null = null;
  // Where the app's own record says the file was left: used when the view has no memory of it.
  let leftAt: number | null = null;
  let pendingView: any = null;
  /** The panels open when the PDF was read again (a change shown, a save): opened again after. */
  let panelsBefore: { id: string; exclusive?: string; props?: unknown }[] = [];
  let stops: (() => void)[] = [];
  let reads = 0;
  // How this PDF was looked at last time, read once as the view starts.
  let stored: { state?: any; last?: Record<string, unknown> } = {};
  let viewTimer = 0;
  const viewChanged = () => {
    window.clearTimeout(viewTimer);
    viewTimer = window.setTimeout(saveViewNow, 900);
  };
  function saveViewNow(): Promise<void> {
    window.clearTimeout(viewTimer);
    if (!docId || destroyed || second) return Promise.resolve();
    try {
      const state = stage()?.getViewState?.();
      if (state) return rememberView(path, JSON.parse(JSON.stringify(state)));
    } catch {
      /* no document just now */
    }
    return Promise.resolve();
  }
  // While the viewer hands over the file for a save it calls the document saved; it is saved
  // only once the shell has written it. Its "no unsaved changes" is not taken then.
  let handingOver = false;
  const t0 = performance.now();
  const timing = ((window as any).__lampnotePdfTiming = { source: '', opened: 0 });

  // ---- the theme ----
  /** Each colour: a theme variable (`--text`) or any CSS colour (a `color-mix(...)` of them). */
  function probeColours(vars: Record<string, string>): Record<string, string> {
    const probe = h('span', { style: { position: 'absolute', visibility: 'hidden' } });
    (document.querySelector('.app') ?? document.body).append(probe);
    const out: Record<string, string> = {};
    for (const [name, v] of Object.entries(vars)) {
      probe.style.color = v.startsWith('--') ? `var(${v})` : v;
      out[name] = getComputedStyle(probe).color;
    }
    probe.remove();
    return out;
  }
  function themeOf() {
    // Hover: a little of the text colour in the bars' and menus' own colour. It was that colour
    // itself, so a row or button under the mouse looked no different (the owner, 6 Dec 2026, on
    // More tools; it was so in every menu and bar of the viewer, in all fifteen themes).
    const hover = `color-mix(in srgb, var(--text) ${isDark() ? 16 : 10}%, var(--surface))`;
    const t = probeColours({ accent: '--accent', background: '--bg', surface: '--bg', 'surface-raised': '--surface', text: '--text', 'text-muted': '--muted', border: '--border', hover, canvas: '--surface' });
    const dark = isDark();
    return { preference: dark ? 'dark' : 'light', accent: t.accent, [dark ? 'dark' : 'light']: t } as any;
  }

  // The page's colours come from one place: Lampnote's theme, the same that colours the
  // viewer's bars. The engine draws them (Lampnote's change to EmbedPDF: `pageColors`): the
  // lightness of the page is mapped between the theme's text colour and its background, and the
  // page's pictures are left exactly as they are. "Original colours" shows the pages as printed.
  // An engine draws in the colours it was made with, so other colours mean the viewer is made
  // again, at the same place.
  type Rgb = [number, number, number];
  function pageColoursNow(): { background: Rgb; foreground: Rgb } | null {
    if (settings.pdfOriginalColours) return null;
    const c = probeColours({ fg: '--text', bg: '--bg' });
    const rgb = (s: string) => (/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(s)?.slice(1, 4).map((v) => Math.round(Number(v))) ?? [0, 0, 0]) as Rgb;
    return { background: rgb(c.bg), foreground: rgb(c.fg) };
  }
  const keyOf = (c: ReturnType<typeof pageColoursNow>) => (c ? c.background.join(',') + '/' + c.foreground.join(',') : '');
  let shownColours = ''; // the colours (and the icon pack) the viewer now running draws in
  /** The look now chosen: the pages' colours and the icon pack (a change makes the viewer again). */
  const lookKey = () => keyOf(pageColoursNow()) + '|' + activePackId();
  /** The pages in the colours now chosen, if they are not already. */
  function applyPageColours() {
    if (!element || destroyed) return;
    if (lookKey() === shownColours) return;
    // Changes not saved yet live in the viewer that would be made again: they are kept, and
    // the pages take the colours when they are saved (see reopen()).
    if (changed) {
      toast('The PDF takes the new look once your changes are saved (or undone).');
      return;
    }
    void reopen();
  }
  /** The keyboard was in this PDF when it was read again (new colours): it goes back there. */
  let refocusAfterOpen = false;
  function toggleOriginalColours() {
    refocusAfterOpen = true;
    setSetting('pdfOriginalColours', !settings.pdfOriginalColours);
  }
  /** Page by page: whether the pages slide when they turn. */
  function applySlide() {
    try {
      stage()?.updateSettings?.({ scrollBehavior: settings.pdfSlide ? 'smooth' : 'instant' });
    } catch {
      /* no document just now */
    }
  }

  // ---- the file ----
  /**
   * What the viewer opens: an address of the app's own, from which it fetches the file while the
   * shell streams it from the disk (no copies through the message channel: about 0.3 s sooner
   * and 220 MB less passing memory on a 64 MB book). Where the shell has no such address (the
   * browser preview), the bytes.
   */
  async function sourceOf(): Promise<string | Uint8Array> {
    const st = await backend().readerOpen(path);
    fileState = { size: st.size, mtime: st.mtime };
    if (!st.size) throw new Error('This file is empty (0 bytes): there is nothing in it to show.');
    // Text changed and not saved yet: the viewer shows the PDF with those changes.
    if (pendingBytes) {
      timing.source = 'bytes';
      return pendingBytes.slice();
    }
    const want = (window as any).__lampnotePdfSource as string | undefined;
    if (want !== 'bytes') {
      try {
        const url = await backend().pdfRangeUrl(path);
        timing.source = 'url';
        // A new address for each read: the viewer opens it again even when the file is the same
        // (after "save as a new PDF", this tab goes back to the file as it is on disk).
        return `${url}?v=${Math.round(st.mtime)}-${st.size}-${++reads}`;
      } catch {
        /* no such address here: the bytes */
      }
    }
    timing.source = 'bytes';
    const out = new Uint8Array(st.size);
    const piece = 64 * MB;
    for (let at = 0; at < st.size; at += piece) out.set(await backend().readBytes(path, at, Math.min(piece, st.size - at)), at);
    return out;
  }
  async function readWhole(): Promise<ArrayBuffer> {
    const n = fileState.size;
    const out = new Uint8Array(n);
    const piece = 64 * MB;
    for (let at = 0; at < n; at += piece) out.set(await backend().readBytes(path, at, Math.min(piece, n - at)), at);
    return out.buffer;
  }

  function showProblem(text: string) {
    failed = text;
    problem.textContent = text;
    problem.hidden = false;
    emit('rich:where', doc);
  }

  function setChanged(next: boolean) {
    if (second || changed === next) return;
    changed = next;
    doc.dirty = next;
    emit('docs:changed');
  }

  // ---- places ----
  const stage = () => viewer?.tryGet?.('stage') ?? null;
  function hereNow(): number {
    const s = stage();
    if (!s) return page * PER_PAGE;
    try {
      const a = s.getViewpoint().anchor;
      return a.pageIndex * PER_PAGE + Math.max(0, Math.min(PER_PAGE - 1, Math.round(a.fractionY * PER_PAGE)));
    } catch {
      return page * PER_PAGE;
    }
  }
  function revealAt(at: number) {
    const s = stage();
    if (!s) {
      pendingPlace = at;
      return;
    }
    const p = Math.max(0, Math.min(Math.max(0, pageCount - 1), Math.floor(at / PER_PAGE)));
    const frac = (at % PER_PAGE) / PER_PAGE;
    try {
      const now = s.getViewpoint();
      s.goToPage(p, { viewpoint: { anchor: { pageIndex: p, fractionX: now.anchor.fractionX, fractionY: frac }, zoom: now.zoom }, behavior: 'instant' });
    } catch {
      s.goToPage(p);
    }
  }
  let mapFrame = 0;
  function paintMap() {
    if (mapFrame) return;
    mapFrame = requestAnimationFrame(() => {
      mapFrame = 0;
      if (destroyed || !pageCount) return;
      const total = pageCount * PER_PAGE;
      const bands: MapBand[] = [];
      const top = outline.filter((o) => o.level === 1 || outline.every((x) => x.level >= o.level));
      top.forEach((o, i) => bands.push({ from: o.at / total, to: (top[i + 1]?.at ?? total) / total, tone: i, label: o.label }));
      // The window: how much of the whole the screen shows (from the height of a page as drawn).
      let size = 1 / pageCount;
      try {
        const s = stage();
        const box = s?.getPageBox?.(Math.min(page, pageCount - 1));
        const shown = box && s.pageRectToViewport?.(Math.min(page, pageCount - 1), { x: 0, y: 0, width: box.width, height: box.height });
        if (shown?.height) size = Math.min(1, host.clientHeight / (shown.height * pageCount));
      } catch {
        /* a page's size is not known yet */
      }
      map.update(Math.min(1 - size, hereNow() / total), size, wayMarks(doc, (at) => at / total, `${pageCount}:${outline.length}`), bands);
    });
  }
  function chapterAt(p: number): OutlineEntry | null {
    let best: OutlineEntry | null = null;
    for (const o of outline) if (o.page <= p && (!best || o.page >= best.page)) best = o;
    return best;
  }
  function labelOf(at: number): string {
    const p = Math.floor(at / PER_PAGE);
    const ch = chapterAt(p);
    return ch ? `Page ${p + 1} · ${ch.label}` : `Page ${p + 1}`;
  }

  async function readOutline(v: any) {
    try {
      const o = v.get('outline');
      await o.ensureLoaded();
      const items = o.list() as any[];
      const byRef = new Map<unknown, any>();
      const keyOf = (ref: any) => (ref && typeof ref === 'object' ? JSON.stringify(ref) : ref);
      for (const it of items) byRef.set(keyOf(it.ref), it);
      const depthOf = (it: any) => {
        let d = 0;
        for (let p = it.parent; p != null && d < 20; p = byRef.get(keyOf(p))?.parent) d++;
        return d;
      };
      const next: OutlineEntry[] = [];
      for (const it of items) {
        const dest = it.target?.kind === 'goto' ? it.target.destination : null;
        if (!dest?.page) continue;
        const index = v.documents.getPageIndex(dest.page, docId ?? undefined);
        if (!(index >= 0)) continue;
        next.push({ label: String(it.title ?? '').trim() || 'Untitled', level: depthOf(it) + 1, page: index, at: index * PER_PAGE });
      }
      outline = next;
    } catch {
      outline = [];
    }
    if (!destroyed) {
      emit('reader:outline', doc);
      paintMap();
      emit('rich:where', doc);
    }
  }

  // ---- saving ----
  let saving = false;
  /** Read the file again (after a save, a change on disk, going back), at the same view. */
  /** After this view wrote the file: read it again, and tell a second view of it to do the same. */
  async function reread() {
    // What was written is the file now: nothing of the text is waiting any more.
    pendingBytes = null;
    textUndo = [];
    await reopen();
    emit('pdf:saved', doc);
  }
  async function reopen() {
    if (!element || destroyed) return;
    try {
      pendingView = stage()?.getViewState?.() ?? null;
    } catch {
      pendingView = null;
    }
    pendingPlace = hereNow();
    try {
      panelsBefore = (viewer?.tryGet?.('shell')?.listOpenSurfaces?.() ?? [])
        .filter((x: any) => x.open !== false && !String(x.id).startsWith('mode:'))
        .map((x: any) => ({ id: x.id, exclusive: x.exclusive, props: x.props }));
    } catch {
      panelsBefore = [];
    }
    blackedOut = false;
    propertiesChanged = false;
    try {
      const src = await sourceOf();
      if (lookKey() !== shownColours) {
        // Other page colours: the viewer is made again, with an engine that draws in them.
        docId = null;
        element.config = { ...baseConfig(), src, onReady: wire };
      } else {
        // The viewer closes the document it has and opens this one, in the same engine.
        element.src = src;
      }
    } catch (err) {
      showProblem(plainError(err));
    }
  }

  /** Add the changes to the end of the file; then the PDF is read again at the same place. */
  async function append(bytes: Uint8Array, what: string): Promise<boolean> {
    const before = fileState;
    try {
      const r = await backend().pdfAppend(path, bytes, before);
      doc.mtime = r.mtime;
      if (r.size > before.size) {
        const list = await earlierOf(path);
        list.push({ size: before.size, at: Date.now(), what });
        await setEarlier(path, list);
      }
      fileState = { size: r.size, mtime: r.mtime };
      setChanged(false);
      // The viewer holds the file as it opened it, with the changes beside it: the next save
      // would be built on the old file. So it reads the file as it is now.
      await reread();
      return true;
    } catch (err) {
      const m = plainError(err);
      if (/ECHANGED|EREWRITE/.test(m)) {
        // Two different things, said apart. ECHANGED: another program wrote the file meanwhile.
        // EREWRITE: the viewer could not keep the file's own bytes as its beginning (a PDF with
        // something before its start, or one it had to mend to read), so adding to its end is
        // not possible for this file at all.
        const changedOutside = /ECHANGED/.test(m);
        const yes = await confirmDialog(
          changedOutside ? 'The PDF changed on disk' : 'This PDF cannot be added to',
          changedOutside
            ? `${doc.title} was changed by another program after Lampnote read it, so this cannot be added to it without losing that change.

Save a new PDF instead: the file as Lampnote read it, with ${what.toLowerCase()}?`
            : `${doc.title} is written in an unusual way (it had to be mended to be read), so changes cannot be added to its end without rewriting it. Lampnote never rewrites a PDF in place.

Save a new PDF instead, with ${what.toLowerCase()}? ${doc.title} stays as it is.`,
          'Save as a new PDF…',
        );
        if (!yes || !(await saveNew(bytes, 'with my changes'))) return false;
        setChanged(false);
        await reread();
        return true;
      }
      if (/ENOENT/.test(m)) {
        // Deleted or moved by another program while it was open: what was done here is not lost.
        const yes = await confirmDialog(
          'The PDF is no longer there',
          `${doc.title} was deleted or moved by another program after Lampnote read it, so this cannot be added to it.

Save a new PDF instead: the file as Lampnote read it, with ${what.toLowerCase()}?`,
          'Save as a new PDF…',
        );
        if (!yes || !(await saveNew(bytes, 'with my changes'))) return false;
        setChanged(false);
        return true;
      }
      if (/EPERM|EACCES|read-only/i.test(m)) toast(`${doc.title} is read-only, so nothing was written. Use "Save a clean copy" in the document menu for a new PDF.`);
      else if (/EBUSY|locked|being used/i.test(m)) toast(`${doc.title} is in use by another program just now, so nothing was written. Your changes are still here: save again when that program has let go of the file.`, undefined, 9000);
      else toast('The PDF could not be saved: ' + m);
      return false;
    }
  }

  /** A PDF made from this one, as a new file; opened in a tab of its own. */
  async function saveNew(bytes: Uint8Array, tag: string): Promise<boolean> {
    const base = doc.title.replace(/\.pdf$/i, '');
    const target = await backend().pickSave(`${dirname(path)}/${base} (${tag}).pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!target) return false;
    try {
      await backend().pdfWriteNew(target, bytes, path);
    } catch (err) {
      const m = plainError(err);
      toast(/ESAME/.test(m) ? 'The new PDF needs a name of its own: it cannot take the place of the one open.' : 'The new PDF could not be written: ' + m);
      return false;
    }
    const { openFile } = await import('../../app/docs');
    await openFile(target);
    toast(`${basename(target)} is ready. ${doc.title} is unchanged.`);
    return true;
  }

  async function download(mode: 'incremental' | 'rewrite'): Promise<Uint8Array | null> {
    handingOver = true;
    try {
      return new Uint8Array(await viewer.documents.download(docId, { mode }));
    } catch (err) {
      toast('The PDF could not be made: ' + plainError(err));
      return null;
    } finally {
      // (Its "saved" arrives with the bytes; a moment later it is listened to again.)
      setTimeout(() => (handingOver = false), 0);
    }
  }

  async function save(): Promise<boolean> {
    if (!viewer || !docId || !changed) return true;
    if (saving) return false;
    saving = true;
    try {
      if (blackedOut) {
        // Blacked-out words must leave the file, and a file that is only added to still holds
        // them in its earlier part. So: a new PDF, written afresh, and this one stays as it is.
        const ok = await confirmDialog(
          'Blacking out makes a new PDF',
          `The words you blacked out are taken out of the file itself. That cannot be done by adding to ${doc.title} (they would still be inside it), so a new PDF is written with everything you changed, and ${doc.title} stays as it is.`,
          'Save the new PDF…',
        );
        if (!ok) return false;
        const bytes = await download('rewrite');
        if (!bytes || !(await saveNew(bytes, 'blacked out'))) return false;
        setChanged(false);
        await reread();
        return true;
      }
      const bytes = await download('incremental');
      if (!bytes) return false;
      return await append(bytes, 'Your changes');
    } finally {
      saving = false;
    }
  }

  /** Changes not yet saved go in first (the tools below work on the file as it is on disk). */
  async function savedFirst(): Promise<boolean> {
    if (!changed) return true;
    const yes = await confirmDialog('Save your changes first?', `This works on ${doc.title} as it is saved. Your changes are not saved yet: they go in first.`, 'Save them and go on');
    return yes && (await save()) && !changed;
  }

  async function cleanCopy() {
    if (!viewer || !docId) return;
    const ok = await confirmDialog('A clean copy', `A new PDF with ${doc.title} as it is now, written afresh: earlier saves (and anything hidden in them) are left out, and it is often smaller. ${doc.title} stays as it is.`, 'Make the copy');
    if (!ok) return;
    const bytes = await download('rewrite');
    if (bytes) await saveNew(bytes, 'clean copy');
  }

  // A password is put on, or taken off, by the PDF tools' own small worker (PDFium, started the
  // first time): the viewer's engine reads protected PDFs but does not write the protection.
  async function passwordJob(step: { do: 'protect'; password: string } | { do: 'unprotect' }, what: string, tag: string) {
    if (!(await savedFirst())) return;
    const note = setTimeout(() => toast('Working on the PDF…'), 400);
    try {
      const r = await runPdfJob({ bytes: await readWhole(), password, step });
      clearTimeout(note);
      await saveNew(r.bytes, tag);
    } catch (err) {
      toast(`${what} could not be done: ${plainError(err).replace(/^PASSWORD: /, '')}`);
    } finally {
      clearTimeout(note);
    }
  }
  async function protect() {
    const pw = await askNewPassword(doc.title);
    if (pw) await passwordJob({ do: 'protect', password: pw }, 'Protecting with a password', 'protected');
  }
  async function unprotect() {
    if (!password) return toast(`${doc.title} has no password to take off.`);
    await passwordJob({ do: 'unprotect' }, 'Taking the password off', 'no password');
  }

  async function earlierSaves() {
    const list = (await earlierOf(path)).filter((e) => e.size < fileState.size).reverse();
    if (!list.length) return toast(`No earlier saves of ${doc.title} made in Lampnote.`);
    openPalette({
      placeholder: 'Go back to the PDF as it was before…',
      keepOrder: true,
      items: list.map((e) => ({
        label: `Before: ${e.what}`,
        hint: `${new Date(e.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${(e.size / 1048576).toFixed(1)} MB`,
        run: () => goBack(e),
      })),
    } as any);
  }
  async function goBack(e: Earlier) {
    if (changed && !(await confirmDialog('Unsaved changes', 'Your changes that are not saved yet will be left out. Go back anyway?', 'Go back'))) return;
    const ok = await confirmDialog('Go back to an earlier save', `${doc.title} goes back to how it was before: ${e.what}. Everything saved after that is taken out of it. A copy of the PDF as it is now is kept in Lampnote's data folder.`, 'Go back');
    if (!ok) return;
    try {
      const r = await backend().pdfGoBack(path, e.size, fileState);
      doc.mtime = r.mtime;
      fileState = { size: r.size, mtime: r.mtime };
      await setEarlier(path, (await earlierOf(path)).filter((x) => x.size < e.size));
      setChanged(false);
      await reread();
      toast(`Back to before: ${e.what}.`);
    } catch (err) {
      toast('It could not go back: ' + plainError(err));
    }
  }

  // ---- full screen and reading mode: only the pages ----
  // The viewer's bars are hidden (Lampnote's style, through the bars' `::part` names) and come
  // back while the mouse is at the top edge, or a menu of theirs is open.
  const isFull = () => document.documentElement.classList.contains('reading-full');
  let reading = false;
  const pagesOnly = () => isFull() || reading;
  function fullScreen(next: boolean) {
    document.documentElement.classList.toggle('reading-full', next);
    backend().setWindow({ fullscreen: next }).catch(() => {});
    // (Said the first time only: a hint repeated every time is noise.)
    if (next && !HINTS.has('full')) {
      HINTS.add('full');
      toast('Full screen: the bars come at the top. Esc leaves.');
    }
    showBars(false);
    setTimeout(() => focusViewer(), 200);
  }
  function readingMode(next: boolean) {
    reading = next;
    el.classList.toggle('reading', next);
    if (next && !HINTS.has('reading')) {
      HINTS.add('reading');
      toast('Reading mode: the bars come at the top. Esc or Alt+R leaves.');
    }
    showBars(false);
    setTimeout(() => focusViewer(), 120);
  }
  let barsTimer = 0;
  function showBars(on: boolean) {
    window.clearTimeout(barsTimer);
    barsTimer = 0;
    if (el.classList.contains('bars-shown') === on) return;
    el.classList.toggle('bars-shown', on);
  }
  /** A menu or a box of the viewer's is open: the bars stay while it is. */
  const viewerMenuOpen = () =>
    !!element?.shadowRoot && [...element.shadowRoot.querySelectorAll('[role="menu"], [role="dialog"]')].some((m: Element) => (m as HTMLElement).getBoundingClientRect().width > 0);
  // The bars come as soon as the pointer is near the top (a band of 40 px), stay while it is over
  // them or just below, and go a moment after it moves on down (they float over the pages, so
  // coming and going moves nothing else).
  host.addEventListener('mousemove', (e) => {
    if (!pagesOnly()) return;
    const top = host.getBoundingClientRect().top;
    const y = (e as MouseEvent).clientY - top;
    if (y < 40) return showBars(true);
    const barsBottom = Number(el.style.getPropertyValue('--lp-bars-bottom').replace('px', '')) || 60;
    if (!el.classList.contains('bars-shown') || y < barsBottom + 36 || viewerMenuOpen()) return window.clearTimeout(barsTimer);
    if (barsTimer) return;
    barsTimer = window.setTimeout(() => {
      barsTimer = 0;
      if (!viewerMenuOpen()) showBars(false);
    }, 380);
  });
  host.addEventListener('mouseleave', () => {
    if (pagesOnly() && !viewerMenuOpen()) {
      window.clearTimeout(barsTimer);
      barsTimer = window.setTimeout(() => showBars(false), 900);
    }
  });
  /**
   * How far down the viewer's own bars reach (the bar at the top and the row of tools under it,
   * not the page number floating at the bottom), for what Lampnote floats over the pages ("you
   * are here"). Measured again whenever the viewer's bars change.
   */
  function measureBars() {
    const bars = [...(element?.shadowRoot?.querySelectorAll('[data-bar]') ?? [])] as HTMLElement[];
    const top = host.getBoundingClientRect().top;
    let bottom = 0;
    for (const b of bars) {
      if (b.dataset.bar === 'pager') continue;
      const r = b.getBoundingClientRect();
      if (r.height > 0 && r.width > host.clientWidth * 0.5 && r.top - top < 160) bottom = Math.max(bottom, r.bottom - top);
    }
    // (Heights, not places: floating out of sight, the bars still have them.)
    const main = element?.shadowRoot?.querySelector('[data-bar="main"]') as HTMLElement | null;
    const mainH = main?.offsetHeight ?? 0;
    if (mainH) el.style.setProperty('--lp-main-bar', `${mainH}px`);
    const rowsH = bars.filter((b) => b.dataset.bar !== 'pager' && b.dataset.bar !== 'main' && b.offsetHeight > 0 && b.offsetWidth > host.clientWidth * 0.5).reduce((n, b) => Math.max(n, b.offsetHeight), 0);
    el.style.setProperty('--lp-bars-bottom', `${mainH + rowsH}px`);
    const next = String(Math.round(bottom));
    if (el.dataset.topBar !== next) {
      el.dataset.topBar = next;
      emit('rich:where', doc);
    }
  }
  let measuring = 0;
  const barsWatch = new MutationObserver(() => {
    if (measuring) return;
    measuring = requestAnimationFrame(() => {
      measuring = 0;
      if (!destroyed) measureBars();
    });
  });
  let asking = false; // the password box is up
  // A protected PDF that is not open yet: the viewer's document that waits for its password.
  let waitingLocked: { documentId: string; wrong: boolean } | null = null;
  const inFront = () => doc.host.classList.contains('active');
  problem.addEventListener('click', () => void askForPassword());
  async function askForPassword() {
    const w = waitingLocked;
    if (!w || asking || destroyed || !viewer) return;
    asking = true;
    try {
      let wrong = w.wrong;
      for (;;) {
        const pw = await askPassword(doc.title, wrong);
        if (destroyed) return;
        if (pw === null) {
          w.wrong = false;
          showProblem(`${doc.title} is protected with a password. Click here, or come back to this tab, to type it.`);
          return;
        }
        try {
          await viewer.documents.unlock(w.documentId, { password: pw });
          setPassword(pw);
          waitingLocked = null;
          return;
        } catch {
          wrong = true;
        }
      }
    } finally {
      asking = false;
    }
  }
  /** Whether the viewer's find box is on screen. */
  function findOpen(): boolean {
    const boxes = [...(element?.shadowRoot?.querySelectorAll('input') ?? [])] as HTMLInputElement[];
    return boxes.some((i) => i.offsetParent !== null && /search/i.test(i.placeholder || i.getAttribute('aria-label') || ''));
  }
  function focusViewer() {
    if (!element) return;
    const inside = element.shadowRoot?.querySelector('[data-epdf-stage], [tabindex="0"], [tabindex="-1"]') as HTMLElement | null;
    (inside ?? element).focus?.({ preventScroll: true });
  }

  // ---- the viewer ----
  /**
   * The PDF's own title, author, subject and keywords (EmbedPDF reads and changes them; its
   * viewer has no place for them). A change is saved like any other: added to the end.
   */
  async function documentProperties() {
    const meta = docId ? viewer?.forDocument?.(docId)?.tryGet?.('metadata') : null;
    if (!meta) return toast('The properties of this PDF cannot be read.');
    try {
      await meta.ensureLoaded();
    } catch {
      return toast('This PDF does not allow its properties to be read.');
    }
    const m = meta.getSnapshot() ?? {};
    const may = !!meta.canUpdate?.() && !second;
    const dialog = openModal('Document properties', { wide: true });
    const fields: Record<string, HTMLInputElement> = {};
    const row = (label: string, value: string, key?: string) => {
      const input = h('input', { class: 'field', type: 'text', value, 'aria-label': label, readOnly: !key || !may }) as HTMLInputElement;
      if (key) fields[key] = input;
      return h('label', { class: 'props-row' }, h('span', { class: 'props-name' }, label), input);
    };
    const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');
    dialog.body.append(
      row('Title', m.title ?? '', 'title'),
      row('Author', m.author ?? '', 'author'),
      row('Subject', m.subject ?? '', 'subject'),
      row('Keywords', m.keywords ?? '', 'keywords'),
      row('Made with', [m.creator, m.producer].filter(Boolean).join(' · ')),
      row('Created', when(m.createdAt)),
      row('Changed', when(m.modifiedAt)),
      row('Pages', pageCount.toLocaleString()),
      row('Size', `${(fileState.size / 1048576).toFixed(fileState.size < 10485760 ? 2 : 1)} MB`),
    );
    if (!may) dialog.body.append(h('p', { class: 'muted' }, second ? 'This is the second view, for reading: change them in the first.' : 'This PDF does not allow its properties to be changed.'));
    const ok = h('button', { class: 'btn primary', hidden: !may }, 'Change') as HTMLButtonElement;
    dialog.foot.append(h('button', { class: 'btn', onclick: () => dialog.close() }, may ? 'Cancel' : 'Close'), ok);
    ok.addEventListener('click', async () => {
      const patch: Record<string, string | null> = {};
      for (const [k, input] of Object.entries(fields)) {
        const v = input.value.trim();
        if (v !== ((m as any)[k] ?? '')) patch[k] = v || null;
      }
      dialog.close();
      if (!Object.keys(patch).length) return;
      try {
        await meta.update(patch);
        // (The viewer does not count this as a change: Lampnote does, and Undo does not take it back.)
        propertiesChanged = true;
        setChanged(true);
        toast('The properties are changed. Save (Ctrl+S) writes them into the PDF.');
      } catch (err) {
        toast('The properties could not be changed: ' + plainError(err));
      }
    });
  }
  // ---- the PDF's own text: Edit text ----
  // Its lines (made from PDFium's text objects, which may be single letters: ./pdfTextLines.ts)
  // are changed in Lampnote's PDF worker: a line's words, a line removed, a new line added. The
  // PDF with the change is shown at once and is saved, like every change, by adding to the end of
  // the file. Where nothing can be done exactly, the person is told so, never left with silence.
  let textMode = false;
  let textBar: HTMLElement | null = null;
  let hoverBox: HTMLElement | null = null;
  let editor: HTMLInputElement | null = null;
  let commitEditor: (() => void) | null = null;
  let busy = false;
  const pieceCache = new Map<number, Promise<TextLine[]>>();
  /** Pages already said to have no words of their own (a scan): said once. */
  const toldNoWords = new Set<number>();
  /** What Edit text can do, and what it leaves to a full PDF editor. */
  const EXACTLY = "Lampnote changes a PDF's words only where it can do so exactly: one line at a time, in the PDF's own font (or the standard font closest to it). For more (paragraphs that flow again, other alphabets, new fonts), use a full PDF editor.";
  /**
   * The viewer's page area, where its "viewport" points are counted from: of the clipped boxes
   * that hold a page picture, the one the size the stage says its viewport is. (Found from the
   * first picture alone, it was the Thumbnails panel's list whenever that panel was open, and
   * Edit text then did nothing at all.)
   */
  let viewportKept: HTMLElement | null = null;
  function viewportEl(): HTMLElement | null {
    const sr = element?.shadowRoot;
    if (!sr) return null;
    const size = stage()?.getViewportSize?.();
    const fits = (e: HTMLElement) => !!size && Math.abs(e.clientWidth - size.width) <= 2 && Math.abs(e.clientHeight - size.height) <= 2;
    if (viewportKept?.isConnected && (!size || fits(viewportKept))) return viewportKept;
    const hostBox = sr.host.getBoundingClientRect();
    const seen = new Set<HTMLElement>();
    let best: HTMLElement | null = null;
    let bestArea = 0;
    for (const img of sr.querySelectorAll('img[src^="blob:"]')) {
      for (let e = img.parentElement; e && !seen.has(e); e = e.parentElement) {
        seen.add(e);
        if (!/(auto|scroll|hidden)/.test(getComputedStyle(e).overflowY)) continue;
        if (fits(e)) return (viewportKept = e);
        const r = e.getBoundingClientRect();
        if (r.width > hostBox.width * 0.4 && r.height > hostBox.height * 0.4 && r.width * r.height > bestArea) {
          best = e;
          bestArea = r.width * r.height;
        }
      }
    }
    return (viewportKept = best);
  }
  /** The PDF as it is now: with its text changes, and with the viewer's own changes folded in. */
  /** The viewer holds changes of its own (marks, the title…) not yet in the PDF it shows. */
  const viewerUnfolded = () => (viewerChangedSinceOpen || propertiesChanged) && changed;
  async function bytesNow(): Promise<Uint8Array> {
    if (viewerUnfolded()) {
      const b = await download('incremental');
      if (!b) throw new Error('The PDF with your changes could not be made.');
      return b;
    }
    return pendingBytes ?? new Uint8Array(await readWhole());
  }
  function linesOfPage(pageIndex: number): Promise<TextLine[]> {
    let got = pieceCache.get(pageIndex);
    if (!got) {
      got = (async () => {
        const bytes = await bytesNow();
        const r = await runPdfJob({ bytes: bytes.slice().buffer, password, step: { do: 'textList', page: pageIndex } });
        return linesOf(r.pieces ?? []);
      })();
      got.catch(() => pieceCache.delete(pageIndex));
      pieceCache.set(pageIndex, got);
    }
    return got;
  }
  /** The page and the page-space point under a point of the window. */
  function pageAt(clientX: number, clientY: number): { page: number; x: number; y: number } | null {
    const vp = viewportEl();
    const s = stage();
    if (!vp || !s || !viewer || !docId) return null;
    const r = vp.getBoundingClientRect();
    const hit = s.getPageAt?.({ x: clientX - r.left, y: clientY - r.top });
    if (!hit) return null;
    const page = typeof hit.ref === 'number' ? hit.ref : viewer.documents.getPageIndex(hit.ref, docId);
    return page >= 0 ? { page, x: hit.point.x, y: hit.point.y } : null;
  }
  /** A piece's place on the screen, in the view's own coordinates. */
  function boxOf(page: number, p: { x: number; y: number; width: number; height: number }) {
    const vp = viewportEl();
    const q = stage()?.pageRectToViewport?.(page, { x: p.x, y: p.y, width: p.width, height: p.height });
    if (!vp || !q) return null;
    const v = vp.getBoundingClientRect();
    const mine = body.getBoundingClientRect();
    return { left: v.left - mine.left + q.x, top: v.top - mine.top + q.y, width: q.width, height: q.height };
  }
  const hitLine = (lines: TextLine[], x: number, y: number) =>
    lines.find((l) => x >= l.x - 2 && x <= l.x + l.width + 2 && y >= l.y - 2 && y <= l.y + l.height + 2) ?? null;
  /** The lines of a page, or a word to the person when they cannot be read (never silence). */
  async function linesOrSay(pageIndex: number): Promise<TextLine[] | null> {
    try {
      return await linesOfPage(pageIndex);
    } catch (err) {
      toast(`The words of this page could not be read: ${plainError(err).replace(/^PASSWORD: /, '')}`, undefined, 8000);
      return null;
    }
  }
  /** A click on a page in Edit text: the line under it opens to be changed, or a new line. */
  async function editAt(at: { page: number; x: number; y: number }) {
    const lines = await linesOrSay(at.page);
    if (!lines || !textMode) return;
    if (!lines.length && !toldNoWords.has(at.page)) {
      toldNoWords.add(at.page);
      toast(`This page has no words Lampnote can change: its text is a picture (a scanned page, say), not letters. A new line can still be added where you click. ${EXACTLY}`, undefined, 12000);
    }
    openEditor(at.page, hitLine(lines, at.x, at.y), at);
  }
  /** A click that lands on the pages where no page could be told apart: said, not ignored. */
  function noPageHere() {
    toast('Lampnote could not tell which page is under the mouse just now. Scroll a little, or close the side panel, and click the words again.', undefined, 7000);
  }
  /** Esc and Ctrl+Z while Edit text is on, wherever the keyboard is (the pages never take it). */
  function textKeys(e: KeyboardEvent) {
    if (!textMode || editor || !el.isConnected || el.offsetParent === null) return;
    // A box being typed in, a dialog or a menu has these keys first.
    let a: Element | null = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || (a as HTMLElement).isContentEditable)) return;
    if (document.querySelector('.overlay, .menu[role="menu"]') || viewerMenuOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      textModeOn(false);
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopImmediatePropagation();
      void undoText();
    }
  }
  function textModeOn(on: boolean) {
    if (on === textMode || second) return;
    if (on && blackedOut) {
      // Blacked-out words leave the file only in a new PDF; text changed now would be added to
      // this one, with them still in it. So that is saved first.
      return toast('Save the blacked-out PDF first (it becomes a new PDF); then its text can be changed.', undefined, 7000);
    }
    textMode = on;
    pieceCache.clear();
    if (on) window.addEventListener('keydown', textKeys, true);
    else window.removeEventListener('keydown', textKeys, true);
    el.classList.toggle('text-editing', on);
    closeEditor();
    hoverBox?.remove();
    hoverBox = null;
    if (on) {
      run('tool:pointer');
      textBar = h(
        'div',
        { class: 'pdf-text-bar', role: 'toolbar', 'aria-label': 'Editing the PDF\'s own text' },
        h('span', { title: EXACTLY }, h('b', null, 'Edit text'), ' · click a line to change it, a blank spot to add one'),
        h('button', { class: 'btn small', title: 'Undo the last change to the text (Ctrl+Z)', onclick: () => void undoText() }, 'Undo'),
        h('button', { class: 'btn small primary', title: 'Stop editing the text (Esc)', onclick: () => textModeOn(false) }, 'Done'),
      );
      textBar.style.top = `${Number(el.dataset.topBar || 48) + 8}px`;
      body.append(textBar);
    } else {
      textBar?.remove();
      textBar = null;
      focusViewer();
    }
  }
  function closeEditor() {
    const e = editor;
    editor = null;
    commitEditor = null;
    e?.remove();
  }
  /** Open the box to type in: over a line (to change it), or at a point (a new line). */
  function openEditor(page: number, line: TextLine | null, at: { x: number; y: number }) {
    closeEditor();
    const size = line?.size ?? 12;
    const place = line ?? { x: at.x, y: at.y - size * 0.8, width: size * 12, height: size * 1.2 };
    const b = boxOf(page, place);
    if (!b) return noPageHere();
    const input = h('input', { class: 'pdf-text-editor', type: 'text', value: line?.text ?? '', 'aria-label': line ? 'The words of this line of the PDF' : 'A new line on the page', spellcheck: 'true' }) as HTMLInputElement;
    input.style.left = `${b.left - 3}px`;
    input.style.top = `${b.top - 3}px`;
    const least = Math.max(b.width + 60, 160);
    input.style.width = `${least}px`;
    // It grows with what is typed: every letter stays in sight (as far as the view goes).
    const grow = () => {
      input.style.width = `${least}px`;
      input.style.width = `${Math.min(Math.max(least, input.scrollWidth + 12), body.clientWidth - Math.max(0, b.left) - 8)}px`;
    };
    input.addEventListener('input', grow);
    input.style.height = `${Math.max(b.height + 6, 22)}px`;
    input.style.fontSize = `${Math.max(10, b.height * 0.9)}px`;
    let finished = false;
    const finish = (apply: boolean) => {
      if (finished) return;
      finished = true;
      const text = input.value;
      closeEditor();
      if (!apply) return;
      if (line) {
        if (text === line.text) return;
        void changeText(page, { do: 'line', indexes: line.indexes, text: text.trim() ? text : '' });
      } else if (text.trim()) {
        void changeText(page, { do: 'add', x: at.x, y: at.y, size, text });
      }
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    editor = input;
    commitEditor = () => finish(true);
    body.append(input);
    grow();
    input.focus();
    input.select();
  }
  function hideHover() {
    hoverBox?.remove();
    hoverBox = null;
  }
  async function changeText(page: number, change: TextChange) {
    if (busy) return;
    busy = true;
    hideHover();
    const note = setTimeout(() => toast('Changing the text…'), 400);
    try {
      // (Null for Undo: the file as it is saved, with nothing waiting.)
      const fromFile = !pendingBytes && !viewerUnfolded();
      const before = await bytesNow();
      const r = await runPdfJob({ bytes: before.slice().buffer, password, step: { do: 'textEdit', page, changes: [change] } });
      clearTimeout(note);
      textUndo.push(fromFile ? null : before);
      pendingBytes = r.bytes;
      setChanged(true);
      await reopen();
      if (r.fellBack) toast("This PDF's font did not have every letter typed: that line is now in the standard font closest to it (Times, Helvetica or Courier).", undefined, 7000);
    } catch (err) {
      const m = plainError(err).replace(/^LETTERS: /, '').replace(/^PASSWORD: /, '');
      toast(`The text was not changed: ${m} ${EXACTLY}`, undefined, 12000);
    } finally {
      clearTimeout(note);
      busy = false;
    }
  }
  async function undoText() {
    if (busy) return;
    if (!textUndo.length) return toast('No change to the text to undo.');
    // Marks (or a new title) made after the last change to the text are not in what Undo goes
    // back to: they would be lost without a word. So they go first.
    if (viewerUnfolded()) {
      return toast('Marks or properties were changed after that text change, and Undo would lose them. Leave Edit text (Esc) and undo them first with Ctrl+Z, or save.', undefined, 9000);
    }
    const prev = textUndo.pop()!;
    pendingBytes = prev;
    // Back to the file as saved: nothing is waiting (unless the viewer has changes of its own).
    if (!prev) setChanged(false);
    await reopen();
  }
  // In Edit text: the mouse shows the lines, a click opens the box to type in.
  host.addEventListener('mousemove', (e) => {
    if (!textMode || editor || busy) return;
    const at = pageAt(e.clientX, e.clientY);
    if (!at) {
      hoverBox?.remove();
      hoverBox = null;
      return;
    }
    void linesOfPage(at.page).then((lines) => {
      if (!textMode || editor) return;
      const p = hitLine(lines, at.x, at.y);
      const b = p && boxOf(at.page, p);
      if (!b) {
        hoverBox?.remove();
        hoverBox = null;
        return;
      }
      hoverBox ??= body.appendChild(h('div', { class: 'pdf-text-hover' }));
      Object.assign(hoverBox.style, { left: `${b.left - 2}px`, top: `${b.top - 2}px`, width: `${b.width + 4}px`, height: `${b.height + 4}px` });
    }, () => {});
  });
  /** On one of the viewer's controls: a button, a bar, a menu, a list (the Thumbnails panel). */
  const onControl = (e: Event) =>
    (e.composedPath?.() ?? []).some((n) => n instanceof HTMLElement && (n.tagName === 'BUTTON' || /^(toolbar|menu|menuitem|listbox|option|tab|dialog)$/.test(n.getAttribute?.('role') ?? '')));
  const onPages = (e: Event) => {
    const vp = viewportEl();
    return !!vp && (e.composedPath?.() ?? []).includes(vp) && !onControl(e);
  };
  for (const kind of ['pointerdown', 'mousedown']) {
    host.addEventListener(
      kind,
      (e) => {
        if (!textMode || !onPages(e)) return;
        e.preventDefault();
        e.stopPropagation();
      },
      true,
    );
  }
  host.addEventListener(
    'click',
    (e) => {
      if (!textMode) return;
      if (!onPages(e)) {
        // The pages' area could not be found: the click is not passed on to nothing in silence.
        if (!viewportEl() && !onControl(e)) noPageHere();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (busy) return;
      // A click away from the box puts in what was typed (as Enter does), and nothing more.
      if (commitEditor) return commitEditor();
      const at = pageAt(e.clientX, e.clientY);
      // Between two pages there is nothing to change.
      if (!at) return;
      void editAt(at);
    },
    true,
  );

  /** Every change since the PDF was read has been undone: nothing to undo, something to redo. */
  function undoneToStart(): boolean {
    if (!viewer || !docId || blackedOut || propertiesChanged) return false;
    try {
      return !viewer.commands.canExecute('history:undo', docId) && !!viewer.commands.canExecute('history:redo', docId);
    } catch {
      return false;
    }
  }
  /** Open a kind of tools (its row shows) and take one of its tools in hand. */
  const activeTool = (): string => {
    try {
      return viewer?.tryGet?.('interaction')?.getActiveToolId?.() ?? 'pointer';
    } catch {
      return 'pointer';
    }
  };
  const openSurfaces = (): any[] => (viewer?.tryGet?.('shell')?.listOpenSurfaces?.() ?? []).filter((x: any) => x.open !== false);
  const panelOpen = (id: string) => openSurfaces().some((x: any) => x.id === id);
  /** An everyday tool's icon: taken where it is, or put down when it is the one in hand. */
  async function everyday(t: (typeof EVERYDAY)[number]) {
    if (!viewer) return;
    if (t.in === 'panel') {
      const shell = viewer.tryGet?.('shell');
      if (panelOpen(t.panel)) shell?.close?.(t.panel);
      else {
        textModeOn(false);
        shell?.open?.(t.panel);
      }
      return;
    }
    if (t.in === 'row') return void takeTool(t.mode, `tool:${t.tool}`);
    if (activeTool() === t.tool) return run('tool:pointer');
    textModeOn(false);
    try {
      await viewer.commands.execute(`tool:${t.tool}`);
    } catch {
      /* not allowed for this PDF (a protected one, say): its own message is shown */
    }
  }
  /**
   * The area's box as a picture (PNG) to the clipboard. The box stays, so its text can be copied
   * or the picture saved too (the viewer's own Copy let it go); Esc or a click elsewhere lets it go.
   */
  async function copyAreaPicture() {
    if (!viewer || !docId) return;
    const snap = viewer.forDocument(docId).tryGet('render')?.getSnapshot?.();
    if (!snap) return;
    try {
      const png = Promise.resolve(snap.image).then((image: any) => image.blob());
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      toast('Copied the area as a picture.');
    } catch {
      toast('The picture of this area could not be copied.');
    }
  }
  /** The text inside the area's box, in reading order, to the clipboard (as the viewer's Copy writes it). */
  async function copyAreaText() {
    if (!viewer || !docId) return;
    try {
      const doc = viewer.forDocument(docId);
      const snap = doc.tryGet('render')?.getSnapshot?.();
      const sel = doc.tryGet('selection');
      if (!snap || !sel) return;
      if (!sel.canCopy()) return void toast('This PDF does not allow its text to be copied.');
      const text: string = await sel.readTextIn(snap.page, snap.rect);
      if (!text.trim()) return void toast('There are no words in this area (it may be a picture). Copy picture takes it as it looks.');
      await navigator.clipboard.writeText(text);
      const words = text.trim().split(/\s+/).length;
      toast(`Copied the text in the area (${words} ${words === 1 ? 'word' : 'words'}).`);
    } catch {
      toast('The text of this area could not be copied.');
    }
  }
  async function takeTool(mode: string, tool: string) {
    if (!viewer) return;
    try {
      const open = (viewer.tryGet?.('shell')?.listOpenSurfaces?.() ?? []).some((x: any) => x.id === `mode:${mode}`);
      if (!open) await viewer.commands.execute(`mode:${mode}`);
      await viewer.commands.execute(tool);
    } catch {
      /* not allowed for this PDF (a protected one, say): its own message is shown */
    }
  }
  function baseConfig(): any {
    // (What the engine about to be made draws in is noted as it is made.)
    const colours = pageColoursNow();
    shownColours = keyOf(colours) + '|' + activePackId();
    return {
      theme: themeOf(),
      // Everything EmbedPDF can do is on. Its own Open and its own tabs are off: files are
      // opened in Lampnote, each in a tab of Lampnote's.
      features: { measurement: true, redaction: true, snapshots: true, 'forms.building': true, 'documents.open': false, 'documents.tabs': false, ...((window as any).__lampnoteFeatures ?? {}) },
      warnBeforeLeaving: false,
      // Every icon of the viewer drawn by Lampnote's icon pack (one family with the app's).
      icons: viewerIcons(),
      ...(second ? { readOnly: true } : {}),
      locale: 'en',
      engine: { memory: (window as any).__lampnoteEngineMemory ?? ENGINE_MEMORY, ...(colours ? { pageColors: colours } : {}) },
      plugins: {
        stage: { scrollChaining: false },
        // Undo keeps every step since the PDF was read (it is read again after each save), so
        // that "nothing left to undo" means "as saved" (see the history below).
        history: { limit: 100000 },
        // A new mark is not selected: its small menu of actions would sit over the next lines,
        // and the next drag with the tool in hand landed on that menu instead of the words (the
        // owner's report, 4 Dec 2026: "click to disable not working", marks that did not come).
        // The tool stays in hand; a text box is typed in at once.
        annotation: { afterCreate: { select: false, tool: 'stay', editText: true } },
        // A PDF's own scripts never run in Lampnote (they are off by default; said here too).
        actions: { javascript: { enabled: false } },
        ...((window as any).__lampnoteRenderFormat ? { render: { format: (window as any).__lampnoteRenderFormat } } : {}),
      },
      commands: [
        // Its Download becomes Lampnote's Save: the changes added to the end of the file.
        { id: 'document:download', label: 'Save', shortcut: 'Mod+S', run: () => void save(), enabled: () => changed },
        // Ctrl+P is Lampnote's "Find a document" everywhere: Print keeps its place in the menu,
        // without a key that would not reach it.
        { id: 'document:print', shortcut: [] },
        { id: 'lampnote:clean-copy', label: 'Save a clean copy…', run: () => void cleanCopy() },
        { id: 'lampnote:properties', label: 'Document properties…', run: () => void documentProperties() },
        { id: 'lampnote:earlier', label: 'Earlier saves…', run: () => void earlierSaves() },
        { id: 'lampnote:protect', label: 'Protect a copy with a password…', run: () => void protect() },
        { id: 'lampnote:unprotect', label: 'A copy without the password…', run: () => void unprotect(), visible: () => !!password },
        // The pages take the theme's colours; this shows them as printed.
        { id: 'lampnote:colours', label: 'Original colours', icon: 'palette', run: () => toggleOriginalColours(), active: () => settings.pdfOriginalColours },
        // Full screen is Lampnote's own (its window goes full screen; F11, Esc leaves), in place
        // of the viewer's, which asks the browser for it.
        { id: 'lampnote:fullscreen', label: 'Full screen', icon: 'fullscreen', shortcut: 'F11', run: () => fullScreen(!isFull()), active: () => isFull() },
        { id: 'lampnote:reading', label: 'Reading mode', icon: 'book', shortcut: 'Alt+R', run: () => readingMode(!reading), active: () => reading },
        { id: 'lampnote:slide', label: 'Slide when turning pages', run: () => setSetting('pdfSlide', !settings.pdfSlide), active: () => settings.pdfSlide },
        // How the pages are laid out, in one menu with its name on the button.
        { id: 'lampnote:layout', label: 'Layout', icon: 'doublePage', menu: 'lampnote-layout' },
        // Marking and changing the PDF, in the main bar itself (the owner, 4 Dec 2026: "keep all
        // these items in the bar itself while removing the Edit icon"): Edit text, the everyday
        // tools as icons (a click takes one, a second click puts it down), Style, Undo, Redo, and
        // the six kinds under More tools. None of them in the second view, which only reads.
        ...EVERYDAY.map((t) => ({
          id: `lampnote:take-${t.tool}`,
          label: t.label,
          icon: t.icon,
          run: () => void everyday(t),
          active: () => (t.in === 'panel' ? panelOpen(t.panel) : activeTool() === t.tool),
          visible: () => !second,
        })),
        { id: 'lampnote:edit-text', label: 'Edit text', icon: 'editText', run: () => textModeOn(!textMode), active: () => textMode, visible: () => !second },
        { id: 'lampnote:more-tools', label: 'More tools', icon: 'dots', menu: 'lampnote-more', visible: () => !second },
        // Back to the size a PDF opens at, beside the zoom's minus and plus.
        { id: 'lampnote:zoom-default', label: 'Default size', icon: 'zoomDefault', shortcut: 'Ctrl+0', run: () => run('zoom:automatic') },
        // Select an area (the owner, 6 Dec 2026: "select and copy … the letters or contents or
        // diagrams"): drag a box on a page, then copy it as a picture, copy the text in it, or
        // save the picture. The viewer's snapshot tool, by a name that says what it is for; a
        // second click puts it down.
        {
          id: 'lampnote:area',
          label: 'Select an area (copy it as a picture, or its text)',
          icon: 'screenshot',
          run: () => run(activeTool() === 'snapshot' ? 'tool:pointer' : 'tool:snapshot'),
          active: () => activeTool() === 'snapshot',
        },
        { id: 'lampnote:area-picture', label: 'Copy picture', icon: 'photo', run: () => void copyAreaPicture() },
        { id: 'lampnote:area-text', label: 'Copy text', icon: 'copy', run: () => void copyAreaText() },
        { id: 'lampnote:area-save', label: 'Save picture', icon: 'download', run: () => run('snapshot:save') },
        { id: 'mode:view', label: 'Done', icon: 'check' },
      ],
      layout: (layout: any) => {
        let l = layout
          .tabs('never')
          .replace('view:fullscreen', 'lampnote:fullscreen')
          // Under an area's box: Copy picture, Copy text, Save picture.
          .replace('snapshot:copy', 'lampnote:area-picture')
          .add('lampnote:area-text', { to: 'snapshot', after: 'lampnote:area-picture' })
          .replace('snapshot:save', 'lampnote:area-save')
          .add('lampnote:clean-copy', { to: 'document', after: 'document:download' })
          .add('lampnote:earlier', { to: 'document', after: 'lampnote:clean-copy' })
          .add('lampnote:protect', { to: 'document', after: 'lampnote:earlier' })
          .add('lampnote:unprotect', { to: 'document', after: 'lampnote:protect' })
          .add('lampnote:properties', { to: 'document' })
          .add('panel:attachments', { to: 'document' })
          .add('help:shortcuts', { to: 'document' })
          .addMenu('lampnote-layout', [
            { title: 'Pages', items: ['view:single-page', 'view:two-pages', 'view:cover-page'] },
            { title: 'Scrolling', items: ['view:scroll-vertical', 'view:scroll-horizontal', 'view:scroll-paged', 'lampnote:slide'] },
            { title: 'Size', items: ['zoom:fit-width', 'zoom:fit-page', 'zoom:automatic'] },
            { title: 'Turn', items: ['view:rotate-clockwise', 'view:rotate-counterclockwise'] },
          ])
          .addMenu('lampnote-more', [{ title: 'All the tools, by kind', items: KINDS_OF_TOOLS.map((k) => `mode:${k}`) }])
          // The one bar across the top: the document's menu, the page list and contents, the
          // size; how the pages look (layout, colours); in the middle what changes the PDF
          // (Edit text, the everyday tools, Style, Undo, Redo, More tools); finding and
          // comments; reading mode and full screen. When the window is narrow the least needed
          // go into the bar's own overflow menu first (importance 2 before 5).
          .addBar('main', {
            place: 'top',
            start: [
              { id: 'document', items: ['menu:document'], importance: 5 },
              { id: 'view', items: [{ command: 'panel:thumbnails', importance: 5 }, 'panel:outline'], importance: 3 },
              { id: 'zoom', items: [{ custom: 'zoom', command: 'menu:zoom', variants: ['inline', 'button'] }, { command: 'lampnote:zoom-default', importance: 3 }], importance: 4 },
              { id: 'look', items: [{ command: 'lampnote:layout', variants: ['icon+label', 'icon'], importance: 4 }, { command: 'lampnote:colours', importance: 2 }], importance: 3 },
              { id: 'tools', items: ['tool:pan', 'tool:pointer'], importance: 2 },
            ],
            center: [
              { id: 'edit-text', items: [{ command: 'lampnote:edit-text', variants: ['icon+label', 'icon'], importance: 4 }], importance: 4 },
              // Select an area first: it reads, the others mark (with them it stays in sight at
              // usual widths; beside Pan and Pointer it went into the overflow menu at 1360 px).
              { id: 'everyday', items: [{ command: 'lampnote:area', importance: 4 }, ...EVERYDAY.map((t) => ({ command: `lampnote:take-${t.tool}`, importance: t.in === 'place' ? 4 : 3 }))], importance: 4 },
              { id: 'style', items: [{ command: 'panel:style', importance: 2 }], importance: 2 },
              { id: 'history', items: [{ command: 'history:undo', importance: 3 }, { command: 'history:redo', importance: 2 }], importance: 3 },
              { id: 'more', items: [{ command: 'lampnote:more-tools', variants: ['icon+label', 'icon'], importance: 3 }], importance: 3 },
            ],
            end: [
              { id: 'panels', items: ['panel:search', 'panel:comments'], importance: 5 },
              { id: 'reading', items: ['lampnote:reading', 'lampnote:fullscreen'], importance: 4 },
            ],
          });
        // Each kind of tools ends with Done (back to reading the PDF).
        for (const mode of ['annotate', 'shapes', 'insert', 'form', 'redact', 'measure']) {
          l = l.add({ command: 'mode:view', variants: ['icon+label', 'icon'], importance: 5, emphasis: 'primary' }, { to: mode, section: 'center', group: 'done' });
        }
        return l;
      },
    };
  }

  function wire(v: any) {
    viewer = v;
    barsWatch.disconnect();
    if (element?.shadowRoot) barsWatch.observe(element.shadowRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-bar', 'class'] });
    requestAnimationFrame(() => measureBars());
    stops.forEach((f) => f());
    stops = [];
    const keep = (f: unknown) => typeof f === 'function' && stops.push(f as () => void);
    keep(
      v.documents.onOpened(({ documentId }: any) => {
        docId = documentId;
        viewerChangedSinceOpen = false;
        pieceCache.clear();
        hideHover();
        // The panels the person had open (Thumbnails, Contents, Find…) stay open across it.
        const panels = panelsBefore;
        panelsBefore = [];
        if (panels.length) {
          setTimeout(() => {
            const shell = v.tryGet?.('shell');
            const open = new Set((shell?.listOpenSurfaces?.() ?? []).filter((x: any) => x.open !== false).map((x: any) => x.id));
            for (const p of panels) {
              if (open.has(p.id)) continue;
              try {
                shell?.open?.(p.id, { ...(p.exclusive ? { exclusive: p.exclusive } : {}), ...(p.props ? { props: p.props } : {}) });
              } catch {
                /* a panel that cannot open on this document stays closed */
              }
            }
          }, 0);
        }
        failed = '';
        problem.hidden = true;
        timing.opened = Math.round(performance.now() - t0);
        const s = v.forDocument(documentId).tryGet('stage');
        pageCount = v.documents.listPages(documentId).length;
        // The view as it was (zoom, layout, turning), then the place: once the pages are laid
        // out, and once more if the first landing was moved by a late layout.
        const was = pendingView ?? (stored.state && Number(stored.state.pageIndex) < pageCount ? stored.state : null);
        if (s && was) {
          try {
            s.applyViewState(was);
          } catch {
            /* a view from before the pages changed: the first page */
          }
        } else if (s && stored.last) {
          // A PDF opened for the first time: the layout chosen last (two pages, page by page…).
          try {
            s.updateSettings(stored.last);
          } catch {
            /* a layout this version does not know */
          }
        }
        stored = {};
        applySlide();
        if (refocusAfterOpen) {
          refocusAfterOpen = false;
          setTimeout(() => !destroyed && focusViewer(), 60);
        }
        keep(s?.onSettingsChanged?.(viewChanged));
        keep(s?.onZoomChanged?.(viewChanged));
        keep(s?.onMotionEnded?.(viewChanged));
        keep(s?.onPageChanged?.(viewChanged));
        keep(s?.onMotionEnded?.(paintMap));
        keep(s?.onZoomChanged?.(paintMap));
        keep(s?.onPageChanged?.(paintMap));
        keep(s?.onSettingsChanged?.(paintMap));
        paintMap();
        // The spot it was left at. The view state holds it, but the viewer applies that before
        // the pages are laid out and stays at the top: so it is gone to here, once they are.
        if (pendingPlace === null && was) {
          const a = (was as any).anchor;
          const p = Number(a?.pageIndex ?? (was as any).pageIndex);
          const f = Number(a?.fractionY ?? 0);
          if (Number.isFinite(p) && p >= 0 && p < pageCount) pendingPlace = p * PER_PAGE + Math.max(0, Math.min(PER_PAGE - 1, Math.round((Number.isFinite(f) ? f : 0) * PER_PAGE)));
        }
        if (pendingPlace === null && !was && leftAt !== null && leftAt < pageCount * PER_PAGE) pendingPlace = leftAt;
        leftAt = null;
        if (pendingPlace !== null) {
          const at = pendingPlace;
          const land = () => !destroyed && docId === documentId && Math.abs(hereNow() - at) > 3 && revealAt(at);
          setTimeout(land, 30);
          setTimeout(land, 350);
        }
        pendingView = null;
        pendingPlace = null;
        // Words blacked out leave the file only in a new PDF (see save()).
        // Undone back to the start: the PDF is as it was saved (the viewer itself goes on calling
        // it changed). Only after an Undo that went through, with nothing left to undo, and
        // never after blacking out (which a history cannot take back). A Redo changes it again.
        // (The history itself is not handed out; Undo's and Redo's availability tell it: nothing
        // left to undo and something to redo is "undone back to the start".)
        const steps = () => {
          try {
            return `${!!v.commands.canExecute('history:undo', documentId)}|${!!v.commands.canExecute('history:redo', documentId)}`;
          } catch {
            return 'true|false';
          }
        };
        let stepsBefore = steps();
        keep(
          v.watch(steps, (now: string) => {
            const [undo, redo] = now.split('|');
            const [undoBefore] = stepsBefore.split('|');
            stepsBefore = now;
            if (undo === 'false' && redo === 'true' && !blackedOut) setChanged(false);
            else if (undo === 'true' && undoBefore === 'false') setChanged(true);
          }),
        );
        const red = v.forDocument(documentId).tryGet('redaction');
        keep(red?.onApplied?.(() => (blackedOut = true)));
        // The passage selected last, kept when the keyboard moves on (to the AI chat, say).
        const sel = v.forDocument(documentId).tryGet('selection');
        keep(
          sel?.onCommitted?.(() => {
            if (!sel.canCopy()) return;
            sel
              .readText()
              .then((text: string) => {
                if (text) selected = text;
              })
              .catch(() => {});
          }),
        );
        // Find: the viewer lists the matches and waits for a second Enter to go to one. Here the
        // first match at or after the page being read is shown at once, as in every reader.
        const search = v.forDocument(documentId).tryGet('search');
        keep(
          search?.onCompleted?.(({ hitCount }: any) => {
            (window as any).__lampnotePdfFind = { hitCount, active: search.getActiveHitIndex(), open: findOpen() };
            if (!hitCount || !findOpen()) return;
            if (search.getActiveHitIndex() >= 0) return search.revealActiveHit();
            const hits = search.listHits() as any[];
            const from = hits.findIndex((hit) => hit.pageIndex >= page);
            search.goToHit(from >= 0 ? from : 0);
          }),
        );
        void readOutline(v);
        emit('rich:where', doc);
        setTimeout(measureBars, 300);
      }),
    );
    keep(
      v.documents.onOpenFailed?.((e: any) => {
        const m = String(e?.error?.message ?? '');
        // In plain words, without the engine's own (it names addresses and internals).
        if (/isn't a PDF|not a PDF/i.test(m)) showProblem(`${doc.title} is not a PDF: what is in the file is something else.`);
        else if (/password|encrypt/i.test(m)) showProblem(`${doc.title} is protected in a way Lampnote cannot open.`);
        else showProblem(`${doc.title} could not be read: it is damaged or cut short.`);
      }),
    );
    // A protected PDF: Lampnote asks for the password itself, so that it has it (in memory) for
    // reading the file again after a save. EmbedPDF's own question stays behind it and goes
    // once the PDF is open.
    keep(
      v.documents.onLocked?.(async ({ documentId, passwordProvided }: any) => {
        // Read again after a save: the password typed before still opens it. (Not from inside
        // the viewer's own announcement: a moment after it, and once more if it was too soon.)
        password ??= openPasswords.get(doc.id);
        if (password) {
          for (const pause of [0, 150, 600]) {
            await new Promise((ok) => setTimeout(ok, pause));
            if (destroyed) return;
            try {
              await v.documents.unlock(documentId, { password });
              return;
            } catch {
              /* asked below, if every try fails */
            }
          }
          setPassword(undefined);
        }
        waitingLocked = { documentId, wrong: !!passwordProvided };
        // Asked only while this tab is in front: several protected PDFs opened together (as
        // when Lampnote starts with its tabs) would each put up a box, and each box would
        // close the one before it. The others ask when their tab is come to.
        if (!inFront()) {
          showProblem(`${doc.title} is protected with a password. It is asked for when you come to this tab.`);
          return;
        }
        await askForPassword();
      }),
    );
    keep(
      v.documents.onUnsavedChangesChanged?.(({ hasUnsavedChanges }: any) => {
        if (!hasUnsavedChanges && (handingOver || saving)) return;
        // Undone back to the start (nothing to undo, something to redo): as saved, whatever the
        // viewer says (it calls a document changed for good once anything changed).
        if (hasUnsavedChanges && undoneToStart()) return;
        if (hasUnsavedChanges) viewerChangedSinceOpen = true;
        // (Text changed and not saved stays a change, whatever the viewer says of its own.)
        setChanged(!!hasUnsavedChanges || !!pendingBytes);
        // Everything undone: page colours chosen meanwhile can be taken up now.
        if (!hasUnsavedChanges) applyPageColours();
      }),
    );
    keep(v.documents.onPagesChanged?.(() => (pageCount = v.documents.listPages(docId ?? undefined).length)));
    const END_PANELS = ['search', 'comments', 'style', 'stamps', 'signatures', 'redaction', 'measurement', 'form-design'];
    keep(
      v.watch(
        () => (v.tryGet('shell')?.listOpenSurfaces?.() ?? []).some((x: any) => END_PANELS.includes(x.id)),
        (open: boolean) => {
          if (open) el.dataset.sidePanel = '';
          else delete el.dataset.sidePanel;
        },
        { immediate: true },
      ),
    );
    keep(
      v.watch(
        () => v.tryGet('stage')?.getCurrentPageIndex() ?? 0,
        (index: number) => {
          page = index;
          emit('rich:where', doc);
          host.dispatchEvent(new Event('scroll'));
        },
        { immediate: true },
      ),
    );
    keep(
      v.watch(
        () => v.tryGet('stage')?.getZoomLevel() ?? 1,
        (z: number) => {
          zoom = z;
          emit('rich:where', doc);
        },
        { immediate: true },
      ),
    );
  }

  async function start() {
    let src: string | Uint8Array;
    try {
      src = await sourceOf();
    } catch (err) {
      return showProblem(plainError(err));
    }
    const views = await viewsNow();
    stored = { state: views.files[norm(path).toLowerCase()]?.state, last: views.last };
    // Printing: the viewer hands a PDF to the browser's own PDF viewer where the browser says it
    // has one, and prints pictures of the pages elsewhere. Lampnote's window has no PDF viewer
    // of the browser's (its plug-ins are off), though it says it has: so it is told the truth
    // here, and pages print as pictures, at print quality.
    try {
      Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false, configurable: true });
    } catch {
      /* it stays as it is */
    }
    const { default: EmbedPDF } = await import('@embedpdf/viewer');
    if (destroyed) return;
    element = EmbedPDF.init({ target: host, ...baseConfig(), src, onReady: wire } as any);
  }

  // Links: inside the PDF they go to their page; a link out of it only with Ctrl+click. (The
  // shell opens no window for a page, so a plain click on a web link would do nothing.)
  host.addEventListener(
    'click',
    (e) => {
      const first = (e.composedPath?.()[0] ?? e.target) as HTMLElement;
      const a = first?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href') ?? '';
      if (href.startsWith('#')) {
        // A link to another page of the PDF: where the reader is becomes a step for Back.
        jumpingFrom(doc);
        return;
      }
      if (!href || href.startsWith('blob:')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!/^(https?:|mailto:)/i.test(href)) return toast('This link leads to something Lampnote does not open.');
      if (e.ctrlKey || e.metaKey) backend().openExternal(href);
      else toast(`Ctrl+click to open ${href.length > 80 ? href.slice(0, 78) + '…' : href}`);
    },
    true,
  );
  /** Esc on a PDF tab: one thing at a time (below). */
  function onEsc(e: KeyboardEvent) {
    {
      if (e.key !== 'Escape') return;
      // Esc in the find box closes it, as it does in every reader (the viewer leaves it open).
      const inFind = (() => {
        const a = element?.shadowRoot?.activeElement as HTMLInputElement | null;
        return !!a && a.tagName === 'INPUT' && /search/i.test(a.placeholder || a.getAttribute('aria-label') || '');
      })();
      if (inFind) {
        const shell = viewer?.tryGet?.('shell');
        if (shell?.isOpen?.('search')) shell.close('search');
        viewer?.tryGet?.('search')?.clear?.();
        // The keys go back to the pages (now, and once more after the viewer has put the
        // keyboard on the button the panel was opened from, where End and Home would move
        // along its bar instead of through the PDF).
        focusViewer();
        setTimeout(() => !destroyed && focusViewer(), 90);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Typing in a field of the viewer's (a note, a text box, a form field): Esc is the field's.
      let deep = document.activeElement as HTMLElement | null;
      while (deep?.shadowRoot?.activeElement) deep = deep.shadowRoot.activeElement as HTMLElement;
      if (deep && (deep.tagName === 'INPUT' || deep.tagName === 'TEXTAREA' || deep.isContentEditable)) return;
      const done = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      // A menu of the viewer's (Layout, Edit, the document's menu): Esc closes it, wherever the
      // keyboard is (the viewer closes it only while the keyboard is in it). A box of the
      // viewer's (a dialog) closes itself.
      const shellNow = viewer?.tryGet?.('shell');
      if ((shellNow?.listOpenMenus?.() ?? []).length) {
        // The keyboard in the menu: the viewer closes it and puts the keyboard back on its button.
        if (deep?.closest?.('[role="menu"]')) return;
        shellNow.closeAllMenus();
        focusViewer();
        return done();
      }
      if (viewerMenuOpen()) return;
      // An area's box (Select an area) goes first, and the tool stays in hand for the next box
      // (one Esc let the box go and put the tool down at once).
      const render = docId ? viewer?.forDocument?.(docId)?.tryGet?.('render') : null;
      if (render?.getSnapshot?.()) {
        render.clearSnapshot();
        return done();
      }
      // Then, one at a time: the tool in hand is put down; an open panel closes; the kind of
      // tools in use is left (Done); full screen or reading mode is left.
      const tool = viewer?.tryGet?.('interaction')?.getActiveToolId?.();
      if (tool && tool !== 'pointer') {
        run('tool:pointer');
        return done();
      }
      const shell = viewer?.tryGet?.('shell');
      // (A kind of tools in use is itself an open surface of the viewer's, tagged "mode": the
      // panels close first, the kind of tools after them.)
      const open = (shell?.listOpenSurfaces?.() ?? []).filter((x: any) => x.open !== false);
      const panels = open.filter((x: any) => x.exclusive !== 'mode');
      if (panels.length) {
        shell.close(panels[panels.length - 1].id);
        focusViewer();
        return done();
      }
      if (open.some((x: any) => x.exclusive === 'mode')) {
        run('mode:view');
        focusViewer();
        return done();
      }
      if (isFull()) {
        fullScreen(false);
        return done();
      }
      if (reading) {
        readingMode(false);
        return done();
      }
    }
  }
  host.addEventListener('keydown', onEsc, true);
  // After a tool is used the keyboard is often left on the window itself (not in the pages), and
  // Esc then reached nothing (the owner's report, 4 Dec 2026). So while this PDF is the tab in
  // front, an Esc that no field, dialog or menu has is the PDF's too.
  const onWindowEsc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || textMode || destroyed) return;
    if (!el.isConnected || el.offsetParent === null || !el.closest('.editor-host')?.classList.contains('active')) return;
    if (e.target instanceof Node && host.contains(e.target)) return;
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement && !host.contains(a)) return;
    if (document.querySelector('.overlay, .menu[role="menu"]')) return;
    onEsc(e);
  };
  window.addEventListener('keydown', onWindowEsc, true);

  // A second click on the tool in hand puts it down (back to the pointer), as in 1.1.0.
  host.addEventListener(
    'click',
    (e) => {
      const btn = (e.composedPath?.() ?? []).find((n) => n instanceof HTMLElement && n.tagName === 'BUTTON') as HTMLElement | undefined;
      if (!btn || btn.getAttribute('aria-pressed') !== 'true' || !viewer || !docId) return;
      const tool = viewer.tryGet?.('interaction')?.getActiveToolId?.();
      if (!tool || tool === 'pointer') return;
      const name = (btn.getAttribute('aria-label') || btn.textContent || '').trim();
      const inHand = (viewer.commands?.listCommands?.(docId) ?? []).some((c: any) => c.id.startsWith('tool:') && c.id !== 'tool:pointer' && c.active && c.label === name);
      if (!inHand) return;
      e.preventDefault();
      e.stopPropagation();
      run('tool:pointer');
    },
    true,
  );

  // Right-click on the pages: what can be done here, in Lampnote's own menu.
  host.addEventListener(
    'contextmenu',
    (e) => {
      const first = (e.composedPath?.()[0] ?? e.target) as HTMLElement;
      if (first?.closest?.('input, textarea, [contenteditable="true"]')) return; // a field's own menu
      if (!viewer || !docId) return;
      e.preventDefault();
      e.stopPropagation();
      const can = (id: string) => {
        try {
          return !!viewer.commands.canExecute(id, docId);
        } catch {
          return false;
        }
      };
      const is = (id: string) => {
        try {
          return !!viewer.commands.resolveCommand(id, docId)?.active;
        } catch {
          return false;
        }
      };
      const tick = (on: boolean) => (on ? 'check' : undefined);
      const items: MenuItem[] = [];
      if (can('selection:copy')) {
        items.push(
          { label: 'Copy', hint: 'Ctrl+C', run: () => run('selection:copy') },
          { label: 'Highlight', run: () => run('selection:highlight') },
          { label: 'Underline', run: () => run('selection:underline') },
          { label: 'Strike out', run: () => run('selection:strikeout') },
          'sep',
        );
      }
      if (!second) {
        const at = pageAt(e.clientX, e.clientY);
        if (at) {
          items.push({
            label: 'Edit the text here…',
            run: () => {
              textModeOn(true);
              void editAt(at);
            },
          });
        }
        items.push({ label: 'Add a note…', run: () => (run('tool:note'), toast('Click where the note goes. Esc puts the tool down.')) });
      }
      items.push(
        { label: 'Find…', hint: 'Ctrl+F', run: () => run('search:find') },
        'sep',
        { label: 'One page', icon: tick(is('view:single-page')), run: () => run('view:single-page') },
        { label: 'Two pages side by side', icon: tick(is('view:two-pages')), run: () => run('view:two-pages') },
        { label: 'Page by page', icon: tick(is('view:scroll-paged')), run: () => run(is('view:scroll-paged') ? 'view:scroll-vertical' : 'view:scroll-paged') },
        { label: 'Turn the pages', run: () => run('view:rotate-clockwise') },
        { label: 'Original colours', icon: tick(settings.pdfOriginalColours), run: () => toggleOriginalColours() },
        'sep',
        { label: 'Reading mode', icon: tick(reading), hint: 'Alt+R', run: () => readingMode(!reading) },
        { label: 'Full screen', icon: tick(isFull()), hint: 'F11', run: () => fullScreen(!isFull()) },
        { label: 'Print…', run: () => run('document:print') },
      );
      openMenu(e.clientX, e.clientY, items);
    },
    true,
  );

  const offs = [
    on('theme', () => {
      if (!element) return;
      element.theme = themeOf();
      applyPageColours();
    }),
    // Another icon pack in use: the viewer is made again with its icons (as for new colours).
    on('icons:changed', () => applyPageColours()),
    on('settings', (k: string) => {
      if (k === 'pdfOriginalColours') applyPageColours();
      if (k === 'pdfSlide') applySlide();
    }),
    on('reader:changed', (d: Doc) => {
      if (d !== doc || !element) return;
      // Changes not saved yet are not thrown away: they stay on screen, and saving them offers
      // a new PDF (they cannot be added to a file that is no longer the one they were made on).
      if (changed) {
        toast(`${doc.title} was changed on disk. Your unsaved changes are kept here; saving them will make a new PDF.`, undefined, 8000);
        return;
      }
      if (!second) toast(`${doc.title} was changed on disk and has been read again.`);
      void reopen();
    }),
    // A protected PDF that is still waiting for its password asks when its tab is come to.
    on('doc:active', (d: Doc) => {
      if (d === doc && waitingLocked && !second) setTimeout(() => void askForPassword(), 60);
    }),
    // Renamed in Lampnote (or its folder was): saves, earlier saves and the view memory follow.
    on('path:renamed', () => {
      const now = doc.path ? norm(doc.path) : null;
      if (!now || now === norm(path)) return;
      const old = path;
      path = now;
      if (!second) void moveKept(old, now);
    }),
    // Pins and the places stopped at show on the map.
    on('places:changed', (d: Doc) => d === doc && paintMap()),
    // The first view saved: the second one reads the file as it is now.
    on('pdf:saved', (d: Doc) => {
      if (second && d === doc && element) void reopen();
    }),
  ];
  void start();

  const run = (id: string) => {
    try {
      void viewer?.commands?.execute(id)?.catch?.(() => {});
    } catch {
      /* no document yet */
    }
  };

  return {
    el,
    refresh() {},
    focus() {
      // (A frame later, when the viewer is laid out. If something else took the keyboard in
      // that time, a palette or a box opened at the same moment, it keeps it.)
      const before = document.activeElement;
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (now && now !== before && now !== document.body && !el.contains(now)) return;
        focusViewer();
      });
    },
    find() {
      if (!viewer || !docId) return true;
      run('search:find');
      return true;
    },
    // Ctrl+A selects all of the PDF's text, as in any reader; the Edit menu's Copy copies the
    // selected text, as Ctrl+C does (it fell to the window's own copy, which had nothing to copy).
    selectAll() {
      try {
        viewer?.forDocument(docId).tryGet('selection')?.selectAll();
      } catch {
        /* no document yet, or its text may not be selected */
      }
    },
    copy() {
      run('selection:copy');
    },
    selectedText: () => selected,
    save,
    fullScreen: () => fullScreen(!isFull()),
    readingMode: () => readingMode(!reading),
    // The last change, whichever it was: a change to the text (Edit text) when nothing was
    // marked after it, else the viewer's own.
    undo: () => (textUndo.length && !viewerUnfolded() ? void undoText() : run('history:undo')),
    redo: () => run('history:redo'),
    here: () => hereNow(),
    reveal(at: number) {
      revealAt(at);
    },
    restore(at: number) {
      // (Before the PDF is open: kept for when it is, if nothing better is known. After: the
      // view has already taken its place.)
      if (!docId) leftAt = at;
    },
    keepView: () => saveViewNow(),
    where(): Crumb[] {
      if (!docId) return [];
      const ch = chapterAt(page);
      return ch ? [{ label: ch.label, at: ch.at }] : [];
    },
    placeLabel: (at: number) => labelOf(at),
    near: (a: number, b: number) => Math.abs(a - b) < PER_PAGE * 0.6,
    status() {
      if (waitingLocked) return 'Protected with a password';
      if (failed) return 'Could not be read';
      if (!docId) return 'Opening…';
      // (Saved or not is said once, at the right of the status bar.)
      if (!pageCount) return 'No pages';
      return `Page ${(page + 1).toLocaleString()} of ${pageCount.toLocaleString()} · ${Math.round(zoom * 100)}%`;
    },
    outline() {
      return outline.map((o) => ({ label: o.label, level: o.level, at: o.at }));
    },
    destroy() {
      window.removeEventListener('keydown', textKeys, true);
      window.removeEventListener('keydown', onWindowEsc, true);
      saveViewNow();
      barsWatch.disconnect();
      window.clearTimeout(viewTimer);
      destroyed = true;
      setPassword(undefined);
      offs.forEach((f) => f());
      stops.forEach((f) => f());
      if (isFull()) fullScreen(false);
      element?.remove();
      element = null;
      viewer = null;
    },
  } as RichView;
}
