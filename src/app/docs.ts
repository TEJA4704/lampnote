// Open documents: loading, faithful saving, autosave, crash recovery, and
// what happens when another program (such as an AI agent) changes a file.

import { EditorView } from '@codemirror/view';
import { backend, type FsEvent, type LoadedFile } from '../backend/api';
import { debounce, emit } from './bus';
import { settings } from './settings';
import { reportError } from './commands';
import { updateIndexed } from './index';
import { hashText, splitEol } from '../core/fidelity';
import { basename, dirname, isMarkdown, norm, rekeyPaths } from '../core/path';
import { createEditor, type EditorHandle } from '../editor/editor';
import type { DocContext, PreviewMode } from '../editor/context';
import { scanOf } from '../editor/context';
// Loaded with the app, not at the moment it is needed: see reloadFromDisk.
import { mergeDiff3 } from 'node-diff3';
import {
  applyTextUpdate, clearFresh, eolStateFor, originRanges, serializeDoc, setEol, setOrigins, type OriginRange,
} from '../editor/extras';
import { makeAssetResolver } from '../render/blocks';

export interface Doc {
  id: number;
  path: string | null;
  title: string;
  host: HTMLElement;
  handle: EditorHandle;
  view: EditorView;
  /** Text (with "\n" line breaks) as it is on disk right now, as far as we know. */
  saved: string;
  /** Text the user last looked at; used to review outside changes. */
  seen: string;
  bom: boolean;
  encoding: LoadedFile['encoding'];
  mtime: number;
  dirty: boolean;
  conflict: string | null;
  /** True when the file's old encoding cannot hold a character now in the text; saving waits for a choice. */
  encodingBlocked: boolean;
  deletedOnDisk: boolean;
  /** The last try to save failed. Autosave then stays quiet instead of repeating the message every few seconds. */
  saveFailed?: boolean;
  outsideChanges: number;
  lastSnapshot: number;
  review: { label: string } | null;
}

export const docs: Doc[] = [];
let activeDoc: Doc | null = null;
let hostEl: HTMLElement;
let seq = 0;
let untitled = 0;
let navigate: { openLink(doc: Doc, href: string): void; openWiki(doc: Doc, target: string): void } = { openLink() {}, openWiki() {} };

export function initDocs(host: HTMLElement, nav: typeof navigate) {
  hostEl = host;
  navigate = nav;
}

export function active(): Doc | null {
  return activeDoc;
}

export function findDoc(path: string): Doc | undefined {
  const p = norm(path).toLowerCase();
  return docs.find((d) => d.path && norm(d.path).toLowerCase() === p);
}

function contextFor(doc: () => Doc, path: string | null): DocContext {
  return {
    path,
    resolveAsset: makeAssetResolver(path),
    openLink: (href) => navigate.openLink(doc(), href),
    openWiki: (target) => navigate.openWiki(doc(), target),
    themeKey: () => document.documentElement.dataset.theme + '|' + document.documentElement.dataset.dark,
  };
}

// ---------- side stores (kept outside the user's folder) ----------

interface SideData {
  positions: Record<string, { head: number; top: number; t: number }>;
  authorship: Record<string, { hash: string; ranges: OriginRange[]; t: number }>;
}

const side: SideData = { positions: {}, authorship: {} };

export async function loadSideData() {
  side.positions = (await backend().storeGet<SideData['positions']>('positions')) ?? {};
  side.authorship = (await backend().storeGet<SideData['authorship']>('authorship')) ?? {};
}

function trim<T extends { t: number }>(map: Record<string, T>, max: number) {
  const keys = Object.keys(map);
  if (keys.length <= max) return;
  keys.sort((a, b) => map[a].t - map[b].t).slice(0, keys.length - max).forEach((k) => delete map[k]);
}

const persistSide = debounce(() => {
  trim(side.positions, 500);
  trim(side.authorship, 300);
  backend().storeSet('positions', side.positions).catch(() => {});
  backend().storeSet('authorship', side.authorship).catch(() => {});
}, 800);

function rememberPosition(doc: Doc) {
  if (!doc.path) return;
  side.positions[norm(doc.path)] = { head: doc.view.state.selection.main.head, top: doc.view.scrollDOM.scrollTop, t: Date.now() };
  persistSide();
}

function rememberAuthorship(doc: Doc) {
  if (!doc.path) return;
  const ranges = originRanges(doc.view.state);
  const key = norm(doc.path);
  if (!ranges.length) delete side.authorship[key];
  else side.authorship[key] = { hash: hashText(doc.view.state.doc.toString()), ranges: ranges.slice(0, 4000), t: Date.now() };
  persistSide();
}

// ---------- open / create ----------

function makeDoc(path: string | null, title: string, raw: string, file: Partial<LoadedFile>, mode: PreviewMode): Doc {
  const { text, eol } = splitEol(raw, settings.defaultEol === 'crlf' ? '\r\n' : '\n');
  const host = document.createElement('div');
  host.className = 'editor-host';
  hostEl.appendChild(host);
  let doc: Doc;
  const handle = createEditor({
    parent: host,
    text,
    eol,
    mode,
    context: contextFor(() => doc, path),
    onUpdate: (u) => onEditorUpdate(doc, u),
  });
  doc = {
    id: ++seq,
    path,
    title,
    host,
    handle,
    view: handle.view,
    saved: text,
    seen: text,
    bom: file.bom ?? false,
    encoding: file.encoding ?? 'utf8',
    mtime: file.mtime ?? 0,
    dirty: false,
    conflict: null,
    encodingBlocked: false,
    deletedOnDisk: false,
    outsideChanges: 0,
    lastSnapshot: 0,
    review: null,
  };
  docs.push(doc);
  return doc;
}

export interface OpenOptions {
  line?: number; // 1-based
  anchor?: string;
  pos?: number;
  mode?: PreviewMode;
  background?: boolean;
}

export async function openFile(path: string, opts: OpenOptions = {}): Promise<Doc | null> {
  const p = norm(path);
  let doc = findDoc(p);
  if (!doc) {
    let file: LoadedFile;
    try {
      file = await backend().readText(p);
    } catch (err) {
      reportError('Could not open ' + basename(p), err);
      return null;
    }
    doc = makeDoc(p, basename(p), file.text, file, opts.mode ?? 'live');
    const d = doc;
    const stored = side.authorship[p];
    if (stored && stored.hash === hashText(d.view.state.doc.toString())) d.view.dispatch({ effects: setOrigins.of(stored.ranges) });
    const where = side.positions[p];
    if (where && opts.line === undefined && !opts.anchor && opts.pos === undefined) {
      const head = Math.min(where.head, d.view.state.doc.length);
      d.view.dispatch({ selection: { anchor: head } });
      requestAnimationFrame(() => (d.view.scrollDOM.scrollTop = where.top));
    }
    backend().historyAdd(p, file.text, 'Opened').catch(() => {});
    d.lastSnapshot = Date.now();
    if (file.encoding === 'latin1') emit('toast', `${basename(p)} is not UTF-8. It was opened byte-for-byte and will be saved the same way.`);
    emit('docs:changed');
  }
  if (!opts.background) activate(doc);
  if (opts.line !== undefined || opts.anchor || opts.pos !== undefined) goTo(doc, opts);
  return doc;
}

export function goTo(doc: Doc, opts: OpenOptions) {
  const state = doc.view.state;
  let pos: number | null = null;
  if (opts.pos !== undefined) pos = Math.min(opts.pos, state.doc.length);
  else if (opts.line !== undefined) pos = state.doc.line(Math.max(1, Math.min(opts.line, state.doc.lines))).from;
  else if (opts.anchor) {
    const a = decodeURIComponent(opts.anchor).toLowerCase();
    const hd = scanOf(state).headings.find((x) => x.slug === a || x.text.toLowerCase() === a);
    if (hd) pos = hd.from;
  }
  if (pos === null) return;
  doc.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }) });
  doc.view.focus();
}

export function newDoc(text = ''): Doc {
  untitled++;
  const doc = makeDoc(null, untitled === 1 ? 'Untitled' : `Untitled ${untitled}`, text, {}, 'live');
  if (text) doc.dirty = true;
  emit('docs:changed');
  activate(doc);
  return doc;
}

export function activate(doc: Doc) {
  if (activeDoc && activeDoc !== doc) rememberPosition(activeDoc);
  activeDoc = doc;
  for (const d of docs) d.host.classList.toggle('active', d === doc);
  doc.view.requestMeasure();
  requestAnimationFrame(() => doc.view.focus());
  emit('doc:active', doc);
}

// ---------- save ----------

const autosavers = new Map<number, ReturnType<typeof debounce>>();

/** Characters that a one-byte legacy encoding cannot store. */
const BEYOND_ONE_BYTE = /[^\u0000-ÿ]/;

function scheduleAutosave(doc: Doc) {
  if (!settings.autosave || !doc.path || doc.conflict || doc.encodingBlocked || doc.handle.reviewing) return;
  let fn = autosavers.get(doc.id);
  if (!fn) {
    fn = debounce(() => {
      if (docs.includes(doc) && doc.dirty && !doc.conflict && !doc.encodingBlocked && !doc.handle.reviewing && settings.autosave) saveDoc(doc, true);
    }, Math.max(400, settings.autosaveDelay));
    autosavers.set(doc.id, fn);
  }
  fn();
}

/** Start the autosave timer again (after a review or a conflict is finished). */
export function nudgeAutosave(doc: Doc) {
  const now = doc.view.state.doc.toString() !== doc.saved;
  if (now !== doc.dirty) {
    doc.dirty = now;
    emit('docs:changed');
  }
  if (doc.dirty) scheduleAutosave(doc);
}

/**
 * Text found at start-up that was not saved last time and has not been restored yet. It stays in
 * the safety copy until the writer restores it; before 0.1.1 the first edit in any document
 * replaced the safety copy, so an offer that was not taken within seconds was gone for good.
 */
let heldRecovery: { path: string | null; title: string; text: string; t: number }[] = [];

export function holdRecovery(list: typeof heldRecovery) {
  heldRecovery = list;
}

const recover = debounce(() => {
  const unsaved = docs.filter((d) => d.dirty).map((d) => ({ path: d.path, title: d.title, text: serializeDoc(d.view.state), t: Date.now() }));
  backend().storeSet('recovery', [...heldRecovery, ...unsaved]).catch(() => {});
}, 2500);

function onEditorUpdate(doc: Doc, u: { docChanged: boolean; selectionSet: boolean; focusChanged: boolean; userEdit: boolean }) {
  if (u.docChanged) {
    const text = doc.view.state.doc.toString();
    const now = text !== doc.saved;
    if (now !== doc.dirty) {
      doc.dirty = now;
      emit('docs:changed');
    }
    if (doc.encoding === 'latin1') {
      // The file is in an old one-byte encoding. Text such as Telugu cannot be
      // stored in it, so saving must wait until the writer chooses UTF-8.
      const blocked = BEYOND_ONE_BYTE.test(text);
      if (blocked !== doc.encodingBlocked) {
        doc.encodingBlocked = blocked;
        emit('doc:conflict', doc);
        emit('docs:changed');
      }
    }
    if (doc.dirty) {
      scheduleAutosave(doc);
      recover();
    }
    emit('doc:changed', doc, u.userEdit);
  }
  if (u.selectionSet && doc === activeDoc) emit('doc:selection', doc);
}

export async function saveDoc(doc: Doc, auto = false, again = false): Promise<boolean> {
  if (!doc.path) return auto ? false : saveDocAs(doc);
  if (doc.conflict) {
    if (!auto) emit('toast', 'This file changed on disk. Choose what to keep in the bar above the document first.');
    return false;
  }
  const text = serializeDoc(doc.view.state);
  const normalized = doc.view.state.doc.toString();
  if (normalized === doc.saved && !doc.deletedOnDisk) {
    doc.dirty = false;
    emit('docs:changed');
    return true;
  }
  if (doc.encoding === 'latin1' && BEYOND_ONE_BYTE.test(normalized)) {
    // Writing now would silently replace these characters with wrong ones.
    doc.encodingBlocked = true;
    emit('doc:conflict', doc);
    if (!auto) emit('toast', 'Not saved yet: this file uses an old text encoding. Choose "Save as UTF-8" in the bar above the document.');
    return false;
  }
  try {
    const { mtime } = await backend().writeText(doc.path, text, { bom: doc.bom, encoding: doc.encoding, ifMtime: doc.deletedOnDisk ? 0 : doc.mtime });
    doc.mtime = mtime;
    doc.saved = normalized;
    doc.seen = normalized;
    doc.deletedOnDisk = false;
    doc.saveFailed = false;
    doc.dirty = doc.view.state.doc.toString() !== normalized;
    updateIndexed(doc.path, normalized);
    rememberAuthorship(doc);
    if (Date.now() - doc.lastSnapshot > 180000 || !auto) {
      doc.lastSnapshot = Date.now();
      backend().historyAdd(doc.path, text, auto ? 'Autosaved' : 'Saved').catch(() => {});
    }
    recover();
    emit('docs:changed');
    emit('doc:saved', doc);
    return true;
  } catch (err) {
    if (/ECHANGED/.test(String((err as any)?.message ?? err))) {
      // Another program wrote the file a moment ago. Take its change in first (merge, or show the clash);
      // saving on top of it would have thrown that change away without a word.
      await reloadFromDisk(doc);
      if (!docs.includes(doc) || doc.conflict !== null) return false;
      if (!doc.dirty) return true;
      if (!again) return saveDoc(doc, auto, true);
      scheduleAutosave(doc);
      return false;
    }
    // Said once for a run of failed autosaves, and every time the writer asks for a save.
    if (!auto || !doc.saveFailed) reportError('Could not save ' + doc.title, err);
    else console.warn('Could not save ' + doc.title, err);
    doc.saveFailed = true;
    return false;
  }
}

/**
 * Turn a file that was opened byte-for-byte (an old one-byte encoding) into
 * UTF-8, so that any character can be saved. The old bytes are read as
 * Windows-1252, the usual encoding of such files on Windows. A copy of the
 * file as it was is kept under Versions first.
 */
export async function convertToUtf8(doc: Doc): Promise<boolean> {
  if (!doc.path || doc.encoding !== 'latin1') return false;
  try {
    const before = await backend().readText(doc.path);
    await backend().historyAdd(doc.path, before.text, 'Before converting to UTF-8');
  } catch {
    /* the file may not exist yet */
  }
  const dec = new TextDecoder('windows-1252');
  const text = doc.view.state.doc.toString();
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x80 && code <= 0x9f) {
      const ch = dec.decode(Uint8Array.of(code));
      if (ch !== text[i]) changes.push({ from: i, to: i + 1, insert: ch });
    }
  }
  doc.encoding = 'utf8';
  doc.bom = false;
  doc.encodingBlocked = false;
  if (changes.length) doc.view.dispatch({ changes, userEvent: 'input.encoding' });
  doc.saved = '\u0000'; // force a write even if the visible text did not change
  const ok = await saveDoc(doc);
  emit('doc:conflict', doc);
  emit('docs:changed');
  return ok;
}

let askReplaceOpen: (other: Doc) => Promise<'replace' | 'cancel'> = async () => 'cancel';

export function setReplaceOpenPrompt(fn: typeof askReplaceOpen) {
  askReplaceOpen = fn;
}

export async function saveDocAs(doc: Doc): Promise<boolean> {
  const start = doc.path ?? (dirnameOfActiveFolder() ? dirnameOfActiveFolder() + '/' + suggestName(doc) : suggestName(doc));
  const target = await backend().pickSave(start, [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }]);
  if (!target) return false;
  const p = norm(target);
  const same = !!doc.path && norm(doc.path).toLowerCase() === p.toLowerCase();
  const other = findDoc(p);
  if (other && other !== doc) {
    if (other.dirty) {
      // The place being written to is open in another tab with edits that are
      // not on disk. Never throw those away without asking.
      if ((await askReplaceOpen(other)) !== 'replace') return false;
      await backend()
        .historyAdd(p, serializeDoc(other.view.state), 'Unsaved edits, before Save As replaced this file')
        .catch(() => {});
    }
    await closeDoc(other, true);
  }
  if (!same && (await backend().exists(p))) {
    // Keep what is about to be overwritten, so it can be brought back from Versions.
    try {
      const old = await backend().readText(p);
      await backend().historyAdd(p, old.text, 'Before Save As replaced this file');
    } catch {
      /* unreadable: nothing to keep */
    }
  }
  doc.path = p;
  doc.title = basename(p);
  doc.saved = '\u0000';
  // A new place: the file time remembered belongs to the old file. With it, the "only if nobody
  // else has written it since" guard in saveDoc would take the file being replaced for an outside
  // change and try to merge with it.
  if (!same) doc.mtime = 0;
  doc.handle.setContext(contextFor(() => doc, p));
  const ok = await saveDoc(doc);
  emit('docs:changed');
  emit('doc:active', doc);
  return ok;
}

let folderGetter: () => string | null = () => null;

export function setFolderGetter(fn: () => string | null) {
  folderGetter = fn;
}

function dirnameOfActiveFolder(): string | null {
  return (activeDoc?.path ? dirname(activeDoc.path) : null) ?? folderGetter();
}

function suggestName(doc: Doc): string {
  const title = scanOf(doc.view.state).title.replace(/[\\/:*?"<>|]/g, ' ').trim();
  return (title || doc.title) + '.md';
}

export async function closeDoc(doc: Doc, force = false): Promise<boolean> {
  if (doc.dirty && !force) {
    if (doc.path && !doc.conflict) await saveDoc(doc, true);
    if (doc.dirty) {
      const choice = await askUnsaved(doc);
      if (choice === 'cancel') return false;
      if (choice === 'save' && !(await saveDoc(doc))) return false;
    }
  }
  if (doc.path) {
    rememberPosition(doc);
    rememberAuthorship(doc);
    // A tab closed with edits that never reached the disk still leaves a copy under Versions.
    await backend()
      .historyAdd(doc.path, serializeDoc(doc.view.state), doc.dirty ? 'Unsaved edits when the tab was closed' : 'Closed')
      .catch(() => {});
  }
  const i = docs.indexOf(doc);
  if (i >= 0) docs.splice(i, 1);
  autosavers.get(doc.id)?.cancel();
  autosavers.delete(doc.id);
  doc.handle.destroy();
  doc.host.remove();
  if (activeDoc === doc) {
    activeDoc = null;
    const next = docs[Math.min(i, docs.length - 1)];
    if (next) activate(next);
    else emit('doc:active', null);
  }
  emit('docs:changed');
  recover();
  return true;
}

let askUnsaved: (doc: Doc) => Promise<'save' | 'discard' | 'cancel'> = async () => 'discard';

export function setUnsavedPrompt(fn: typeof askUnsaved) {
  askUnsaved = fn;
}

export async function saveAll(): Promise<void> {
  for (const d of docs) if (d.dirty && d.path) await saveDoc(d, true);
}

/** A file or folder was renamed: keep open documents pointing at the right place. */
export function retarget(from: string, to: string) {
  // Cursor places and who-wrote-what marks follow the file to its new name.
  const movedPlaces = rekeyPaths(side.positions, from, to);
  const movedMarks = rekeyPaths(side.authorship, from, to);
  if (movedPlaces || movedMarks) persistSide();
  const a = norm(from).toLowerCase();
  for (const d of docs) {
    if (!d.path) continue;
    const p = norm(d.path);
    if (p.toLowerCase() === a || p.toLowerCase().startsWith(a + '/')) {
      d.path = norm(to) + p.slice(a.length);
      d.title = basename(d.path);
      d.handle.setContext(contextFor(() => d, d.path));
    }
  }
  emit('docs:changed');
}

// ---------- changes made outside the editor ----------

const pendingFs = new Map<string, number>();

export function handleFsEvent(e: FsEvent) {
  if (!isMarkdown(e.path)) return;
  const doc = findDoc(e.path);
  if (!doc) return;
  if (e.type === 'unlink') {
    // Editors and agents often save by replacing the file: wait to see if it comes back.
    window.clearTimeout(pendingFs.get(doc.path!));
    pendingFs.set(
      doc.path!,
      window.setTimeout(async () => {
        if (!(await backend().exists(doc.path!))) {
          doc.deletedOnDisk = true;
          doc.dirty = true;
          emit('docs:changed');
          emit('toast', `${doc.title} was deleted or moved on disk. It stays open here; saving will bring it back.`);
        } else reloadFromDisk(doc);
      }, 500),
    );
    return;
  }
  window.clearTimeout(pendingFs.get(doc.path!));
  pendingFs.set(doc.path!, window.setTimeout(() => reloadFromDisk(doc), 120));
}

async function reloadFromDisk(doc: Doc) {
  if (!doc.path || !docs.includes(doc)) return;
  let file: LoadedFile;
  try {
    file = await backend().readText(doc.path);
  } catch {
    return;
  }
  const { text: theirs, eol } = splitEol(file.text, '\n');
  doc.mtime = file.mtime;
  doc.deletedOnDisk = false;
  if (theirs === doc.saved) return; // our own save, or nothing really changed
  const mine = doc.view.state.doc.toString();
  const base = doc.saved;
  doc.bom = file.bom;
  doc.encoding = file.encoding;

  if (mine === theirs) {
    doc.saved = theirs;
    doc.dirty = false;
    emit('docs:changed');
    return;
  }

  backend().historyAdd(doc.path, serializeDoc(doc.view.state), 'Before outside change').catch(() => {});

  if (mine === base) {
    doc.saved = theirs;
    applyOutside(doc, theirs);
    doc.view.dispatch({ effects: setEol.of(eolStateFor(doc.view.state.doc, eol)) });
    doc.dirty = false;
  } else {
    // Nothing may wait between reading the text on screen ("mine", above) and writing the merged text
    // back. This line used to fetch the merge code first; letters typed during that moment were not in
    // "mine", so the merged text did not have them and they vanished from the screen and the file.
    // Found on 1 Dec 2026 by typing while another program rewrote the file every 0.2 seconds.
    const result = mergeDiff3(mine.split('\n'), base.split('\n'), theirs.split('\n'), { label: { a: 'mine', o: 'base', b: 'disk' } });
    if (!result.conflict) {
      doc.saved = theirs;
      applyOutside(doc, result.result.join('\n'));
      doc.dirty = doc.view.state.doc.toString() !== theirs;
      if (doc.dirty) scheduleAutosave(doc);
    } else {
      doc.conflict = theirs;
      emit('doc:conflict', doc);
    }
  }
  updateIndexed(doc.path, theirs);
  emit('docs:changed');
}

function applyOutside(doc: Doc, next: string) {
  const top = doc.view.scrollDOM.scrollTop;
  applyTextUpdate(doc.view, next, 'outside', 'external');
  requestAnimationFrame(() => (doc.view.scrollDOM.scrollTop = top));
  doc.outsideChanges++;
  emit('doc:outside', doc);
}

export function resolveConflict(doc: Doc, choice: 'mine' | 'disk') {
  if (doc.conflict === null) return;
  const theirs = doc.conflict;
  doc.conflict = null;
  doc.saved = theirs;
  if (choice === 'disk') {
    applyTextUpdate(doc.view, theirs, 'outside', 'external');
    doc.dirty = false;
  } else {
    doc.dirty = doc.view.state.doc.toString() !== theirs;
    if (doc.dirty) scheduleAutosave(doc);
  }
  emit('docs:changed');
  emit('doc:conflict', doc);
}

export function markSeen(doc: Doc) {
  doc.seen = doc.view.state.doc.toString();
  doc.outsideChanges = 0;
  doc.view.dispatch({ effects: clearFresh.of(null) });
  emit('doc:outside', doc);
}

/** Replace the whole text (used by AI edits and "restore version"); only real differences change. */
export function replaceText(doc: Doc, next: string, origin: 'ai' | null) {
  applyTextUpdate(doc.view, next, origin, origin === 'ai' ? 'input.ai' : 'input.restore');
}

export function docText(doc: Doc): string {
  return doc.view.state.doc.toString();
}

export async function recoverable(): Promise<{ path: string | null; title: string; text: string; t: number }[]> {
  const list = (await backend().storeGet<any[]>('recovery')) ?? [];
  if (!Array.isArray(list)) return [];
  // Only entries of the right shape: this file is read at every start, and a wrong entry must not stop the app.
  return list
    .filter((x) => x && typeof x === 'object' && typeof x.text === 'string' && (x.path === null || x.path === undefined || typeof x.path === 'string'))
    .map((x) => ({ path: typeof x.path === 'string' ? x.path : null, title: typeof x.title === 'string' ? x.title : 'Untitled', text: x.text, t: typeof x.t === 'number' ? x.t : 0 }));
}

export function clearRecovery() {
  heldRecovery = [];
  recover();
}
