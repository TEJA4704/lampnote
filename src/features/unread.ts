// "Changed since I last read it."
//
// For every document in the open folder Lampnote remembers which sections you
// have read (as short fingerprints of their text) and keeps a copy of the text
// as it was then. When a section's text changes, by you in another program or
// by an AI agent, even while Lampnote was closed, it shows up:
//   - as a dot beside the heading in the outline, and
//   - in the "Changes" panel, across the whole folder.
// The record lives in the app's data folder, never in your documents.

import { backend } from '../backend/api';
import { debounce, emit, on } from '../app/bus';
import { register, run } from '../app/commands';
import { active, findDoc, openFile, type Doc } from '../app/docs';
import { index, inRoot } from '../app/index';
import { workspace } from '../app/workspace';
import { norm, rekeyPaths, stem } from '../core/path';
import { scan } from '../core/scan';
import { scanOf } from '../editor/context';
import { clear, h, icon, iconButton } from '../ui/dom';
import { toast } from '../ui/overlays';
import { registerSidePanel, showSide } from '../ui/shell';
import { startReview } from './review';

interface Entry {
  /** Fingerprints of the sections that have been read. */
  hashes: string[];
  t: number;
  /** Id (under Versions) of the text as it was when last read. */
  snap?: string;
}

let state: Record<string, Entry> = {};
/** Folders whose documents have been recorded once as "read" (the starting point). */
let folders: Record<string, number> = {};

const persist = debounce(() => {
  const keys = Object.keys(state);
  if (keys.length > 8000) keys.sort((a, b) => state[a].t - state[b].t).slice(0, keys.length - 8000).forEach((k) => delete state[k]);
  backend().storeSet('readstate', state).catch(() => {});
  backend().storeSet('readfolders', folders).catch(() => {});
}, 900);

async function keepCopy(path: string, text: string, reason: 'Read' | 'Baseline'): Promise<void> {
  try {
    const id = await backend().historyAdd(path, text, reason);
    const e = state[norm(path)];
    if (e && typeof id === 'string') {
      e.snap = id;
      persist();
    }
  } catch {
    /* versions are best effort */
  }
}

function entry(doc: Doc): Entry | null {
  // Reading records follow Markdown sections. A log, a table or plain text has none, and reading
  // a big one as Markdown every second would freeze typing.
  if (!doc.path || doc.kind.id !== 'markdown') return null;
  const key = norm(doc.path);
  let e = state[key];
  if (!e) {
    // First time this file is seen: everything counts as read.
    e = state[key] = { hashes: scanOf(doc.view.state).sections.map((s) => s.hash), t: Date.now() };
    persist();
    keepCopy(key, doc.view.state.doc.toString(), 'Baseline');
  }
  return e;
}

/** Indices (into the heading list) of sections that changed since last read. */
export function unreadHeadings(doc: Doc): Set<number> {
  const out = new Set<number>();
  const e = entry(doc);
  if (!e) return out;
  const known = new Set(e.hashes);
  const sc = scanOf(doc.view.state);
  for (const s of sc.sections) {
    if (!s.heading || known.has(s.hash)) continue;
    out.add(sc.headings.indexOf(s.heading));
  }
  return out;
}

function mark(doc: Doc, hashes: string[]) {
  const e = entry(doc);
  if (!e || !hashes.length) return;
  const set = new Set(e.hashes);
  let added = false;
  for (const hsh of hashes) {
    if (!set.has(hsh)) {
      set.add(hsh);
      added = true;
    }
  }
  if (!added) return;
  // Keep only fingerprints that still exist, plus the new ones.
  const sections = scanOf(doc.view.state).sections;
  const live = new Set(sections.map((s) => s.hash));
  e.hashes = [...set].filter((x) => live.has(x));
  e.t = Date.now();
  persist();
  // Once nothing is left unread, this text becomes the new "as last read" copy.
  if (sections.every((s) => set.has(s.hash))) keepCopy(doc.path!, doc.view.state.doc.toString(), 'Read');
  emit('unread:changed', doc);
}

export function markHeadingRead(doc: Doc, headingIndex: number) {
  const sc = scanOf(doc.view.state);
  const s = sc.sections.find((x) => x.heading === sc.headings[headingIndex]);
  if (s) mark(doc, [s.hash]);
}

export function markAllRead(doc: Doc) {
  mark(doc, scanOf(doc.view.state).sections.map((s) => s.hash));
  emit('unread:changed', doc);
}

// ---------- the whole folder ----------

export interface FileChange {
  path: string;
  isNew: boolean;
  sections: { hash: string; text: string; line: number }[];
}

/** The current text of a file: the open editor if there is one, otherwise the index. */
function currentText(path: string): string | null {
  const d = findDoc(path);
  if (d) return d.view.state.doc.toString();
  const f = index.files.get(norm(path));
  return f ? f.text.replace(/\r\n?/g, '\n') : null;
}

export function folderChanges(): FileChange[] {
  const root = workspace.folder;
  if (!root || !folders[norm(root)]) return [];
  const out: FileChange[] = [];
  for (const f of index.files.values()) {
    const text = currentText(f.path);
    if (text === null) continue;
    const sections = findDoc(f.path) ? scan(text).sections : f.scan.sections;
    const e = state[norm(f.path)];
    if (!e) {
      out.push({ path: f.path, isNew: true, sections: [] });
      continue;
    }
    const known = new Set(e.hashes);
    const changed = sections.filter((s) => !known.has(s.hash));
    if (changed.length) {
      out.push({
        path: f.path,
        isNew: false,
        sections: changed.map((s) => ({ hash: s.hash, text: s.heading ? s.heading.text || '(empty heading)' : '(before the first heading)', line: s.heading ? s.heading.line : 0 })),
      });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function markFile(path: string, hashes?: string[]) {
  const key = norm(path);
  const text = currentText(key);
  if (text === null) return;
  const all = scan(text).sections.map((s) => s.hash);
  const e = (state[key] ??= { hashes: [], t: Date.now() });
  const set = new Set([...e.hashes, ...(hashes ?? all)]);
  e.hashes = all.filter((x) => set.has(x));
  e.t = Date.now();
  persist();
  if (e.hashes.length === all.length) keepCopy(key, text, 'Read');
  const d = findDoc(key);
  emit('unread:changed', d ?? null);
}

async function lastRead(path: string): Promise<string | null> {
  const e = state[norm(path)];
  if (!e?.snap) return null;
  return backend().historyGet(e.snap, path);
}

/** Open a document at a changed section and show what changed since it was last read. */
async function showChange(path: string, line: number) {
  const before = await lastRead(path);
  const doc = await openFile(path, { line: line + 1 });
  if (!doc) return;
  if (before !== null && before.replace(/\r\n?/g, '\n') !== doc.view.state.doc.toString()) {
    startReview(doc, before, 'Showing what changed since you last read this.');
    doc.view.dispatch({ effects: [], selection: { anchor: doc.view.state.doc.line(Math.min(line + 1, doc.view.state.doc.lines)).from }, scrollIntoView: true });
  }
}

let baselining = false;

/** The first time a folder is opened, record every document in it as read. */
async function baselineFolder() {
  const root = workspace.folder;
  if (!root || !index.ready || baselining) return;
  const key = norm(root);
  if (folders[key]) return;
  baselining = true;
  try {
    const fresh: { path: string; text: string }[] = [];
    for (const f of index.files.values()) {
      if (state[norm(f.path)]) continue;
      state[norm(f.path)] = { hashes: f.scan.sections.map((s) => s.hash), t: Date.now() };
      if (f.text.length < 400_000) fresh.push({ path: f.path, text: f.text });
    }
    folders[key] = Date.now();
    persist();
    emit('unread:changed', null);
    // Keep the "as last read" copies in the background, a few at a time.
    for (let i = 0; i < fresh.length; i++) {
      if (workspace.folder !== root) break;
      await keepCopy(fresh[i].path, fresh[i].text, 'Baseline');
      if (i % 20 === 19) await new Promise((r) => setTimeout(r, 15));
    }
  } finally {
    baselining = false;
  }
}

function changesPanel(el: HTMLElement) {
  const body = h('div');
  const rel = (p: string) => (workspace.folder && p.startsWith(workspace.folder + '/') ? p.slice(workspace.folder.length + 1) : p);
  const render = () => {
    clear(body);
    if (!workspace.folder) {
      body.append(h('div', { class: 'side-empty' }, 'Open a folder to see what changed since you last read it.'), h('button', { class: 'btn', onclick: () => run('file.openFolder') }, icon('folderOpen'), 'Open a folder'));
      return;
    }
    if (!index.ready || !folders[norm(workspace.folder)]) {
      body.append(h('div', { class: 'side-empty' }, 'Reading the folder…'));
      return;
    }
    const changes = folderChanges();
    if (!changes.length) {
      body.append(h('div', { class: 'side-empty' }, 'Nothing has changed since you last read these documents.'));
      return;
    }
    const sections = changes.reduce((n, c) => n + c.sections.length, 0);
    const fresh = changes.filter((c) => c.isNew).length;
    const edited = changes.length - fresh;
    const parts: string[] = [];
    if (edited) parts.push(`${edited} document${edited === 1 ? '' : 's'} changed (${sections} section${sections === 1 ? '' : 's'})`);
    if (fresh) parts.push(`${fresh} new document${fresh === 1 ? '' : 's'}`);
    body.append(h('div', { class: 'side-empty', style: { padding: '0 6px 4px' } }, parts.join(', ')));
    for (const c of changes.slice(0, 200)) {
      body.append(
        h(
          'div',
          { class: 'row', title: c.path },
          icon('fileText', 14),
          h('span', { class: 'label', style: { fontWeight: '600' }, onclick: () => (c.isNew ? openFile(c.path) : showChange(c.path, c.sections[0]?.line ?? 0)) }, stem(c.path)),
          h('span', { class: 'meta' }, c.isNew ? 'new' : rel(c.path).includes('/') ? rel(c.path).slice(0, rel(c.path).lastIndexOf('/')) : ''),
          iconButton('check', 'Mark this document as read', () => markFile(c.path)),
        ),
      );
      for (const s of c.sections.slice(0, 40)) {
        body.append(
          h(
            'div',
            { class: 'row', style: { paddingLeft: '26px' }, title: 'Show what changed in this section' },
            h('span', { class: 'unread-dot' }),
            h('span', { class: 'label', onclick: () => showChange(c.path, s.line) }, s.text),
            iconButton('check', 'Mark this section as read', () => markFile(c.path, [s.hash])),
          ),
        );
      }
      if (c.sections.length > 40) body.append(h('div', { class: 'row muted', style: { paddingLeft: '26px' } }, `…and ${c.sections.length - 40} more sections`));
    }
  };
  el.append(
    h(
      'div',
      { class: 'side-title' },
      h('span', null, 'Changed since last read'),
      iconButton('check', 'Mark everything in the folder as read', () => {
        for (const c of folderChanges()) markFile(c.path);
        toast('Everything is marked as read.');
      }),
    ),
    body,
  );
  const rerender = debounce(render, 250);
  const offs = [on('unread:changed', rerender), on('index:updated', rerender), on('workspace:changed', rerender), on('doc:saved', rerender)];
  render();
  return () => offs.forEach((off) => off());
}

export function registerChanges() {
  registerSidePanel({ id: 'changes', title: 'Changed since last read', icon: 'refresh', render: changesPanel });
  register({ id: 'changes.show', title: 'Show what changed since I last read', group: 'Go', run: () => showSide('changes') });
}

export async function initUnread() {
  state = (await backend().storeGet<Record<string, Entry>>('readstate')) ?? {};
  folders = (await backend().storeGet<Record<string, number>>('readfolders')) ?? {};

  on('index:updated', debounce(baselineFolder, 400));
  on('workspace:changed', debounce(baselineFolder, 400));
  baselineFolder();

  // A renamed file keeps its reading record.
  on('path:renamed', (from: string, to: string) => {
    if (rekeyPaths(state, from, to)) persist();
    emit('unread:changed', null);
  });

  // Your own typing counts as reading the section you are in.
  const ownEdit = debounce((doc: Doc) => {
    if (doc.kind.id !== 'markdown') return;
    const sc = scanOf(doc.view.state);
    const pos = doc.view.state.selection.main.head;
    const s = sc.sections.find((x) => pos >= x.from && pos <= x.to);
    if (s) mark(doc, [s.hash]);
  }, 700);
  on('doc:changed', (doc: Doc, userEdit: boolean) => {
    if (userEdit) ownEdit(doc);
    else emit('unread:changed', doc);
  });

  // A section counts as read once its heading has stayed on screen for a moment.
  const seen = new Map<string, number>();
  window.setInterval(() => {
    const doc = active();
    if (!doc || !doc.path || !document.hasFocus() || document.hidden) return;
    // While you are comparing versions, nothing is marked as read for you.
    if (doc.handle.reviewing) return;
    const unread = unreadHeadings(doc);
    if (!unread.size) {
      seen.clear();
      return;
    }
    const view = doc.view;
    const rect = view.scrollDOM.getBoundingClientRect();
    const sc = scanOf(view.state);
    const done: string[] = [];
    for (const i of unread) {
      const hd = sc.headings[i];
      const s = sc.sections.find((x) => x.heading === hd);
      if (!hd || !s) continue;
      const coords = view.coordsAtPos(Math.min(hd.from, view.state.doc.length));
      const visible = !!coords && coords.top >= rect.top && coords.bottom <= rect.bottom;
      const key = doc.id + ':' + s.hash;
      if (!visible) {
        seen.delete(key);
        continue;
      }
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n >= 3) {
        done.push(s.hash);
        seen.delete(key);
      }
    }
    if (done.length) mark(doc, done);
  }, 1200);
  void inRoot;
}
