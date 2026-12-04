// Puts a kind's rich view (a table, a tree, a log…) in a document's place, and takes it away
// when the plain text is wanted. The views are loaded only when a file of their kind is shown,
// so they cost nothing at start-up.
//
// A rich view never holds the document itself. It reads the text from the editor and makes
// every change through it, as the smallest change to the text that does what was asked.

import { emit, on } from '../app/bus';
import { settings } from '../app/settings';
import type { Doc } from '../app/docs';
import { active, docs } from '../app/docs';
import type { KindId } from './kinds';
import { richIn } from './kinds';
import { isLarge } from './large';

export interface RichView {
  el: HTMLElement;
  /** The text changed (typing in the source view, an outside change, undo, the AI helper). */
  refresh(): void;
  /** Read-only (the reading view) or not. */
  setReadOnly?(readOnly: boolean): void;
  focus(): void;
  destroy(): void;
  /** Find inside the view (Ctrl+F). Returns false to let the plain-text search take over. */
  find?(): boolean;
  /** Select all of the view's own text (Ctrl+A), where the view draws all of it. */
  selectAll?(): void;
  /**
   * The Edit menu's Copy, Cut and Paste in a view with a selection of its own (a cell, a key, a
   * line), as its Ctrl+C, Ctrl+X and Ctrl+V do. A view without one of them: that menu row is not
   * offered while the view is shown.
   */
  copy?(): void | Promise<void>;
  cut?(): void | Promise<void>;
  paste?(): void | Promise<void>;
  /** Where the reader is, outermost first ("orders", "[12]", "customer"), for the "you are here" bar. */
  where?(): Crumb[];
  /** Go to a place in the file's text (a pin, a trail stop): the view shows the row, the key… that holds it. */
  reveal?(pos: number): void;
  /**
   * The place the file was left at, when its tab opens again. A view that remembers how it was
   * looked at by itself (a PDF: its size, its layout and the exact spot) uses this only when it
   * has no memory of its own for the file. Without it, `reveal` is used.
   */
  restore?(pos: number): void;
  /** Write now what the view remembers by itself (before the window closes). */
  keepView?(): Promise<void> | void;
  /** The place in the file's text the reader is looking at, for the trail and pins. */
  here?(): number;
  /**
   * Views of files that are only read (PDFs, books…) have places that are not text positions
   * (a page and a spot on it, a point in a book). They say how to name one, and when two count
   * as the same place.
   */
  placeLabel?(at: number): string;
  near?(a: number, b: number): boolean;
  /** A few words for the status bar ("Page 12 of 2,288"). */
  status?(): string;
  /** The contents (a PDF's bookmarks, a book's chapters), for the Outline panel and Ctrl+Shift+O. */
  outline?(): { label: string; level: number; at: number }[];
  /** The text selected last in the view (a PDF's or a book's pages), kept while the keyboard is elsewhere. */
  selectedText?(): string;
  /** Views of files that are changed in their own way (a PDF's marks): write the change, undo, redo. */
  save?(): Promise<boolean>;
  undo?(): void;
  redo?(): void;
  /** Views with a full screen of their own (F11): into it, or out of it when it is on. */
  fullScreen?(): void;
  /** Reading mode: only the pages, the bars hidden until the mouse goes to the top (Alt+R). */
  readingMode?(): void;
}

/** One part of "you are here": a name, and the place it starts (to go there with a click). */
export interface Crumb {
  label: string;
  at?: number;
}

/** `second`: a second view of a file already shown (side by side). A view that can change the file is then for reading only. */
export type RichFactory = (doc: Doc, second?: boolean) => RichView;

const loaders: Partial<Record<KindId, () => Promise<RichFactory>>> = {
  table: () => import('./views/tableView').then((m) => m.createTableView),
  jsonl: () => import('./views/tableView').then((m) => m.createTableView),
  json: () => import('./views/treeView').then((m) => m.createJsonView),
  xml: () => import('./views/treeView').then((m) => m.createXmlView),
  settings: () => import('./views/settingsView').then((m) => m.createSettingsView),
  log: () => import('./views/logView').then((m) => m.createLogView),
  html: () => import('./views/pageView').then((m) => m.createPageView),
  svg: () => import('./views/pageView').then((m) => m.createSvgView),
  diff: () => import('./views/diffView').then((m) => m.createDiffView),
  picture: () => import('./views/pictureView').then((m) => m.createPictureView),
  // TRIAL: EmbedPDF 3.5's whole viewer when the setting says so.
  pdf: () => import('./views/pdfView').then((m) => m.createPdfView),
  book: () => import('./views/bookView').then((m) => m.createBookView),
  comic: () => import('./views/bookView').then((m) => m.createBookView),
};

interface Slot {
  box: HTMLElement;
  view: RichView | null;
  loading: Promise<void> | null;
  /** The kind the view was made for: another kind ("Show as…", Save As) needs another view. */
  kind: string;
}
const slots = new WeakMap<Doc, Slot>();

/** The document shows its rich view now, or its text. */
export function richShown(doc: Doc): boolean {
  if (isLarge(doc)) return true;
  // Comparing two versions ("Review changes") is done in the text: the table or tree steps aside
  // until it is over. (It used to stay in front, and the review went on unseen behind it.)
  if (doc.handle.reviewing) return false;
  return richIn(doc.kind, doc.handle.mode) && !!loaders[doc.kind.id];
}

/** Very large files: a table for tables (and JSON lines), lines for everything else. */
const largeLoaders: Partial<Record<KindId, () => Promise<RichFactory>>> = {
  table: () => import('./views/tableView').then((m) => m.createTableView),
  jsonl: () => import('./views/tableView').then((m) => m.createTableView),
  log: () => import('./views/logView').then((m) => m.createLogView),
};
const linesLoader = () => import('./views/logView').then((m) => m.createLinesView);

export function richViewOf(doc: Doc): RichView | null {
  return slots.get(doc)?.view ?? null;
}

/** Show the rich view or the text, as the document's mode says. */
export function syncRich(doc: Doc) {
  const want = richShown(doc);
  doc.host.classList.toggle('show-rich', want);
  let slot = slots.get(doc);
  const kindKey = doc.kind.id + ':' + (doc.kind.syntax ?? '');
  if (slot && slot.kind !== kindKey) {
    dropRich(doc);
    slot = undefined;
  }
  if (!want) {
    if (slot) slot.box.hidden = true;
    return;
  }
  if (!slot) {
    const box = document.createElement('div');
    box.className = 'rich-host';
    doc.host.appendChild(box);
    slot = { box, view: null, loading: null, kind: kindKey };
    slots.set(doc, slot);
  }
  slot.box.hidden = false;
  if (slot.view) {
    slot.view.setReadOnly?.(doc.handle.mode === 'read');
    slot.view.refresh();
    return;
  }
  if (slot.loading) return;
  const s = slot;
  slot.loading = factoryFor(doc)().then((make) => {
    s.loading = null;
    if (!docs.includes(doc) || slots.get(doc) !== s) return;
    // The kind may have changed while loading (Save As, "Show as…").
    if (!richShown(doc)) return;
    const view = make(doc);
    s.view = view;
    s.box.replaceChildren(view.el);
    view.setReadOnly?.(doc.handle.mode === 'read');
    // The keyboard was given to the document before its view existed: hand it to the view,
    // unless the person has moved on to something else (a search box, another dialog).
    const focused = document.activeElement;
    if (doc === active() && (!focused || focused === document.body || doc.host.contains(focused))) view.focus();
    emit('rich:ready', doc);
  });
}

function factoryFor(doc: Doc): () => Promise<RichFactory> {
  return isLarge(doc) ? (largeLoaders[doc.kind.id] ?? linesLoader) : loaders[doc.kind.id]!;
}

/** A second view of the same document, for side by side. It reads and changes the same text. */
export async function makeRichView(doc: Doc): Promise<RichView> {
  const make = await factoryFor(doc)();
  return make(doc, true);
}

/** Put the keyboard in the document: in its rich view when one is shown, else in the text. */
export function focusDoc(doc: Doc) {
  const v = richShown(doc) ? richViewOf(doc) : null;
  if (v) v.focus();
  else doc.view.focus();
}

/**
 * Store what is being typed in a table cell, a tree value, a setting or a line of a very large
 * file. Called before every command: Save, Export and the rest must see what is on the screen,
 * not the text from before the box was opened. (Those boxes store their text when they lose the
 * keyboard, so taking it away is all it needs.)
 */
export function commitRichEdits() {
  const a = document.activeElement as HTMLElement | null;
  if (!a?.matches) return;
  if (a.matches('.tv-edit, .tree-edit, .sheet-edit, .lv-edit, .vb-value')) a.blur();
  else if (a.matches('.tv-card-text') && !(a as HTMLTextAreaElement).readOnly) a.closest('.tv-card')?.querySelector<HTMLButtonElement>('button.primary')?.click();
}

/** The kind changed (Save As with another ending): the old rich view goes. */
export function dropRich(doc: Doc) {
  const slot = slots.get(doc);
  if (!slot) return;
  slot.view?.destroy();
  slot.box.remove();
  slots.delete(doc);
}

/** Find in the view shown now (Ctrl+F, Edit → Find). False when the document shows its plain text. */
export function findInRich(doc: Doc): boolean {
  if (!richShown(doc)) return false;
  const v = richViewOf(doc);
  if (!v) return true; // still loading: nothing to search yet, and the hidden text must not answer instead
  if (!v.find?.()) emit('toast', 'This view has no search of its own. The Source view (Ctrl+/) has Ctrl+F.');
  return true;
}

export function initRichViews() {
  // Keys that belong to the view when one is shown. Listened for at the window, before anything
  // else: the keyboard may be nowhere (after a click on a button that then went away), and
  // without this Ctrl+A would select the whole window, menus and sidebar included.
  window.addEventListener(
    'keydown',
    (e) => {
      const doc = active();
      if (!doc || !richShown(doc)) return;
      const a = document.activeElement as HTMLElement | null;
      const nowhere = !a || a === document.body;
      if (!nowhere && !doc.host.contains(a)) return; // the sidebar, a dialog, the AI helper
      if (document.querySelector('.modal, .palette, .menu')) return;
      // The box being typed in may sit inside a view's own shadow root (the PDF viewer's find
      // box, a text box on a page, a form field): there the document only names the viewer.
      let deep: HTMLElement | null = a;
      while (deep?.shadowRoot?.activeElement) deep = deep.shadowRoot.activeElement as HTMLElement;
      const typing = !!deep && (deep.tagName === 'INPUT' || deep.tagName === 'TEXTAREA' || deep.tagName === 'SELECT' || deep.isContentEditable);
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      const key = e.key.toLowerCase();
      if (mod && !e.shiftKey && key === 'f') {
        if (typing) return; // already in a box of the view: the box's own Ctrl+F
        e.preventDefault();
        e.stopPropagation();
        findInRich(doc);
      } else if (mod && !e.shiftKey && key === 'a' && !typing) {
        e.preventDefault();
        e.stopPropagation();
        getSelection()?.removeAllRanges();
        richViewOf(doc)?.selectAll?.();
      } else if (nowhere && !e.ctrlKey && !e.metaKey && !e.altKey && !['Shift', 'Tab', 'Escape'].includes(e.key) && !/^F\d+$/.test(e.key)) {
        // The keyboard was nowhere and a plain key was pressed (an arrow, a letter): it goes to the
        // view, so the next key lands there. Never for a shortcut: the command it runs may open a
        // box of its own, and the view must not take the keyboard back from that box.
        const v = richViewOf(doc);
        requestAnimationFrame(() => {
          const now = document.activeElement;
          if (v && (!now || now === document.body) && active() === doc) v.focus();
        });
      }
    },
    true,
  );
  on('doc:mode', (doc: Doc) => syncRich(doc));
  on('doc:changed', (doc: Doc) => {
    const v = richShown(doc) ? richViewOf(doc) : null;
    v?.refresh();
  });
  on('doc:closed', (doc: Doc) => dropRich(doc));
}
