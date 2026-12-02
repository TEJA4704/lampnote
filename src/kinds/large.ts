// Very large files: shown through the large-file core (native/, in Rust), never loaded whole.
//
// The core finds where each row starts, reads rows as they come on screen, and filters, sorts
// and counts on all processor cores. Edits are kept here, in the page, until they are saved:
// a changed row, a deleted row, a new row. Saving hands them to the core, which writes a copy
// of the file with only those rows changed and puts it in the file's place.
//
// There is no autosave for these files (each save rewrites the whole file), and no earlier
// versions (a copy of a file of several gigabytes is not kept). Unsaved edits are in the crash
// safety copy like any other unsaved text.

import { backend, type LargeEdit, type LargeInfo, type LargeJob } from '../backend/api';
import { emit } from '../app/bus';
import type { Doc } from '../app/docs';
import { sniffDialect, type Dialect } from './csv';
import { KINDS, type Kind } from './kinds';
import { setTableHeaderChoice, tableHeaderChoice } from './tablePrefs';

/** Files larger than this are opened through the large-file core. */
export const LARGE_AT = 24 * 1024 * 1024;

export interface LargeState {
  id: number;
  /** "table": rows of cells (CSV, TSV). "lines": lines (logs, text, JSON lines). */
  mode: 'table' | 'lines';
  dialect: Dialect | null;
  info: LargeInfo;
  /** Unsaved edits, by the row's number in the file as it is on disk. */
  replaced: Map<number, string>;
  deleted: Set<number>;
  /** New rows, after the given row (-1: before the first). */
  inserted: Map<number, string[]>;
  undo: Edit[];
  redo: Edit[];
  /** Busy with a filter, sort, count or save: what and how far. */
  job: LargeJob | null;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
  closed: boolean;
}

type Edit =
  | { op: 'replace'; row: number; before: string | undefined; after: string }
  | { op: 'delete'; row: number }
  | { op: 'insert'; after: number; index: number; text: string }
  | { op: 'editInserted'; after: number; index: number; before: string; text: string };

const states = new WeakMap<Doc, LargeState>();

export function largeOf(doc: Doc): LargeState | null {
  return states.get(doc) ?? null;
}

export function isLarge(doc: Doc | null | undefined): boolean {
  return !!doc && states.has(doc);
}

/** A version of the kind for very large files: one view only (the table or the lines). */
export function largeKind(kind: Kind): Kind {
  const live = kind.views.find((v) => v[0] === 'live');
  const label = kind.large === 'table' ? (live?.[1] ?? 'Table') : kind.id === 'log' ? 'Log' : 'Lines';
  return { ...kind, views: [['live', label, 'A very large file, read as it is shown']], defaultMode: 'live' };
}

/**
 * Open a very large file. `make` builds the document (in app/docs.ts) once the core has started.
 * Returns null when the file cannot be opened this way, after saying why.
 */
export async function openLarge(path: string, kind: Kind, make: (kind: Kind, info: LargeInfo) => Doc): Promise<Doc | null> {
  const b = backend();
  const version = await b.largeAvailable().catch(() => null);
  if (!version) {
    emit('toast', 'This file is too large to open whole, and this build of Lampnote cannot read very large files.');
    return null;
  }
  if (!kind.large) {
    emit('toast', `${kind.name} files this large cannot be opened yet.`);
    return null;
  }
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  const table = kind.id === 'table';
  let dialect: Dialect | null = null;
  if (table) dialect = sniffDialect(await b.largeHead(path, 1024 * 1024), ext);
  // What the person said about the first row wins over the guess.
  const said = table ? tableHeaderChoice(path) : null;
  if (dialect && said !== null) dialect.header = said;
  const id = await b.largeOpen(path, table ? { kind: 'table', delimiter: dialect!.delimiter, escape: dialect!.escape, header: dialect!.header } : { kind: 'lines' });
  const info = await b.largeInfo(id);
  const lk = largeKind(kind);
  const st: LargeState = {
    id,
    mode: table ? 'table' : 'lines',
    dialect,
    info,
    replaced: new Map(),
    deleted: new Set(),
    inserted: new Map(),
    undo: [],
    redo: [],
    job: null,
    listeners: new Set(),
    timer: null,
    closed: false,
  };
  const doc = make(lk, info);
  states.set(doc, st);
  watch(doc, st);
  return doc;
}

/** Ask the core how far it is, a few times a second while it is busy. */
function watch(doc: Doc, st: LargeState) {
  if (st.timer) return;
  st.timer = setInterval(async () => {
    if (st.closed) return stop(st);
    try {
      const before = st.info;
      st.info = await backend().largeInfo(st.id);
      if (st.job?.running || st.job === null) {
        const j = await backend().largeJob(st.id);
        if (j.name) st.job = j;
      }
      const busy = !st.info.done || !!st.job?.running;
      if (st.info.rows !== before.rows || st.info.done !== before.done || st.info.generation !== before.generation || st.job) notify(st);
      if (!busy) stop(st);
    } catch {
      stop(st);
    }
  }, 160);
}

function stop(st: LargeState) {
  if (st.timer) clearInterval(st.timer);
  st.timer = null;
}

export function onLargeChange(doc: Doc, fn: () => void): () => void {
  const st = largeOf(doc);
  if (!st) return () => {};
  st.listeners.add(fn);
  return () => st.listeners.delete(fn);
}

function notify(st: LargeState) {
  for (const fn of st.listeners) fn();
}

// ---------------------------------------------------------------- jobs

/** Start a filter, sort or count, and follow it until it ends. */
export async function runJob(doc: Doc, start: () => Promise<void>): Promise<LargeJob> {
  const st = largeOf(doc)!;
  await start();
  st.job = { name: '…', running: true, progress: 0 };
  notify(st);
  watch(doc, st);
  for (;;) {
    await new Promise((r) => setTimeout(r, 120));
    const j = await backend().largeJob(st.id);
    st.job = j;
    if (!j.running) {
      st.info = await backend().largeInfo(st.id);
      notify(st);
      if (j.error && j.error !== 'Stopped.') throw new Error(j.error);
      return j;
    }
  }
}

// ---------------------------------------------------------------- edits

function changed(doc: Doc, st: LargeState) {
  doc.dirty = st.replaced.size + st.deleted.size + [...st.inserted.values()].reduce((n, l) => n + l.length, 0) > 0;
  emit('docs:changed');
  emit('large:edited', doc);
  notify(st);
}

function apply(doc: Doc, st: LargeState, e: Edit, record = true) {
  if (e.op === 'replace') {
    if (e.after === undefined) st.replaced.delete(e.row);
    else st.replaced.set(e.row, e.after);
  } else if (e.op === 'delete') {
    if (st.deleted.has(e.row)) st.deleted.delete(e.row);
    else st.deleted.add(e.row);
  } else if (e.op === 'insert') {
    const list = st.inserted.get(e.after) ?? [];
    list.splice(e.index, 0, e.text);
    st.inserted.set(e.after, list);
  } else {
    const list = st.inserted.get(e.after);
    if (list && e.index < list.length) list[e.index] = e.text;
  }
  if (record) {
    st.undo.push(e);
    st.redo.length = 0;
  }
  changed(doc, st);
}

/** A row's new text (as written in the file, without its line break). */
export function replaceRow(doc: Doc, row: number, text: string) {
  const st = largeOf(doc)!;
  apply(doc, st, { op: 'replace', row, before: st.replaced.get(row), after: text });
}

/** Mark a row to be removed when saving, or unmark it. */
export function toggleDeleteRow(doc: Doc, row: number) {
  const st = largeOf(doc)!;
  apply(doc, st, { op: 'delete', row });
}

export function insertRow(doc: Doc, after: number, text: string, index = Infinity) {
  const st = largeOf(doc)!;
  const n = st.inserted.get(after)?.length ?? 0;
  apply(doc, st, { op: 'insert', after, index: Math.min(index, n), text });
}

/** Change a row that was added and not saved yet. */
export function replaceInserted(doc: Doc, after: number, index: number, text: string) {
  const st = largeOf(doc)!;
  const list = st.inserted.get(after);
  if (!list || index >= list.length) return;
  apply(doc, st, { op: 'editInserted', after, index, before: list[index], text });
}

export function undoLarge(doc: Doc): boolean {
  const st = largeOf(doc);
  const e = st?.undo.pop();
  if (!st || !e) return false;
  if (e.op === 'editInserted') {
    const list = st.inserted.get(e.after);
    if (list && e.index < list.length) list[e.index] = e.before;
  } else if (e.op === 'replace') {
    if (e.before === undefined) st.replaced.delete(e.row);
    else st.replaced.set(e.row, e.before);
  } else if (e.op === 'delete') {
    if (st.deleted.has(e.row)) st.deleted.delete(e.row);
    else st.deleted.add(e.row);
  } else {
    const list = st.inserted.get(e.after) ?? [];
    list.splice(e.index, 1);
    if (list.length) st.inserted.set(e.after, list);
    else st.inserted.delete(e.after);
  }
  st.redo.push(e);
  changed(doc, st);
  return true;
}

export function redoLarge(doc: Doc): boolean {
  const st = largeOf(doc);
  const e = st?.redo.pop();
  if (!st || !e) return false;
  apply(doc, st, e, false);
  st.undo.push(e);
  return true;
}

export function editCount(st: LargeState): number {
  return st.replaced.size + st.deleted.size + [...st.inserted.values()].reduce((n, l) => n + l.length, 0);
}

function editsFor(st: LargeState): LargeEdit[] {
  const out: LargeEdit[] = [];
  for (const [row, text] of st.replaced) if (!st.deleted.has(row)) out.push({ row, op: 'replace', text });
  for (const row of st.deleted) out.push({ row, op: 'delete' });
  for (const [after, list] of st.inserted) for (const text of list) out.push({ row: after, op: 'insert', text });
  return out;
}

/** Save the edits: the core copies the file through with only the edited rows changed. */
export async function saveLarge(doc: Doc, auto: boolean): Promise<boolean> {
  const st = largeOf(doc)!;
  if (auto) return false; // each save rewrites the whole file: only when asked
  if (!editCount(st)) {
    doc.dirty = false;
    emit('docs:changed');
    return true;
  }
  if (!st.info.done) {
    emit('toast', `${doc.title} is still being read. Your changes are kept; save again in a moment.`);
    return false;
  }
  const edits = editsFor(st);
  try {
    emit('toast', `Saving ${doc.title}: the file is written anew with your ${edits.length} change${edits.length === 1 ? '' : 's'}…`);
    const j = await runJob(doc, () => backend().largeSave(st.id, edits, st.info.mtime));
    doc.mtime = j.savedMtime ?? doc.mtime;
    st.replaced.clear();
    st.deleted.clear();
    st.inserted.clear();
    st.undo.length = 0;
    st.redo.length = 0;
    st.info = await backend().largeInfo(st.id);
    doc.saveFailed = false;
    changed(doc, st);
    emit('doc:saved', doc);
    emit('large:reloaded', doc);
    return true;
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    if (/ECHANGED/.test(msg)) emit('toast', `Not saved: another program changed ${doc.title} a moment ago. Your changes are still here.`);
    else emit('toast', `Could not save ${doc.title}: ${msg.replace(/^E[A-Z]+: /, '')}`);
    doc.saveFailed = true;
    return false;
  }
}

/** Another program changed the file. A file that only grew (a log) keeps going; one that was rewritten is read again. */
export async function refreshLarge(doc: Doc): Promise<void> {
  const st = largeOf(doc);
  if (!st || st.closed || st.job?.running) return;
  const what = await backend().largeRefresh(st.id).catch(() => 'same' as const);
  if (what === 'same') return;
  if (what === 'grown') {
    st.info = await backend().largeInfo(st.id);
    watch(doc, st);
    emit('large:grown', doc);
    notify(st);
    return;
  }
  if (what === 'gone') {
    doc.deletedOnDisk = true;
    emit('toast', `${doc.title} was deleted or moved on disk.`);
    emit('docs:changed');
    return;
  }
  // Rewritten: open it again. Unsaved edits point at rows that may not be where they were.
  const lost = editCount(st);
  const path = doc.path!;
  await backend().largeClose(st.id).catch(() => {});
  const kind = st.mode === 'table' ? KINDS.table : doc.kind;
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  const dialect = st.mode === 'table' ? sniffDialect(await backend().largeHead(path, 1024 * 1024), ext) : null;
  const said = dialect ? tableHeaderChoice(path) : null;
  if (dialect && said !== null) dialect.header = said;
  st.id = await backend().largeOpen(path, dialect ? { kind: 'table', delimiter: dialect.delimiter, escape: dialect.escape, header: dialect.header } : { kind: 'lines' });
  st.dialect = dialect;
  st.info = await backend().largeInfo(st.id);
  st.replaced.clear();
  st.deleted.clear();
  st.inserted.clear();
  st.undo.length = 0;
  st.redo.length = 0;
  void kind;
  changed(doc, st);
  watch(doc, st);
  emit('large:reloaded', doc);
  emit('toast', lost ? `${doc.title} was changed by another program and has been read again. Your ${lost} unsaved change${lost === 1 ? ' was' : 's were'} dropped, because the rows may have moved.` : `${doc.title} was changed by another program and has been read again.`);
}

export function closeLarge(doc: Doc) {
  const st = largeOf(doc);
  if (!st) return;
  st.closed = true;
  stop(st);
  backend().largeClose(st.id).catch(() => {});
  states.delete(doc);
}

/**
 * The person says whether a very large table's first row holds the column names. The file is
 * opened again in the core with that meaning; nothing in the file changes.
 */
export async function setLargeHeader(doc: Doc, on: boolean): Promise<void> {
  const st = largeOf(doc);
  if (!st || st.mode !== 'table' || !st.dialect || !doc.path || st.dialect.header === on) return;
  if (editCount(st)) throw new Error('Save or undo your changes first, then say what the first row is.');
  if (st.job?.running || !st.info.done) throw new Error('The file is still being worked on. Try again in a moment.');
  setTableHeaderChoice(doc.path, on);
  await backend().largeClose(st.id).catch(() => {});
  st.dialect = { ...st.dialect, header: on };
  st.id = await backend().largeOpen(doc.path, { kind: 'table', delimiter: st.dialect.delimiter, escape: st.dialect.escape, header: on });
  st.info = await backend().largeInfo(st.id);
  st.undo.length = 0;
  st.redo.length = 0;
  changed(doc, st);
  watch(doc, st);
  emit('large:reloaded', doc);
}

/** For the crash safety copy: the unsaved edits, small enough to store. */
export function largeEditsForRecovery(doc: Doc): { replaced: [number, string][]; deleted: number[]; inserted: [number, string[]][] } | null {
  const st = largeOf(doc);
  if (!st || !editCount(st)) return null;
  return { replaced: [...st.replaced], deleted: [...st.deleted], inserted: [...st.inserted] };
}

export function restoreLargeEdits(doc: Doc, saved: { replaced: [number, string][]; deleted: number[]; inserted: [number, string[]][] }) {
  const st = largeOf(doc);
  if (!st) return;
  for (const [r, t] of saved.replaced ?? []) st.replaced.set(r, t);
  for (const r of saved.deleted ?? []) st.deleted.add(r);
  for (const [a, l] of saved.inserted ?? []) st.inserted.set(a, l);
  changed(doc, st);
}
