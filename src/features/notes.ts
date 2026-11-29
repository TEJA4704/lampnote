// Private margin notes. They are kept in the app's own data folder and tied
// to a quote from the document, so the document itself is never touched.

import { Range } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { backend } from '../backend/api';
import { debounce, emit, on } from '../app/bus';
import { register } from '../app/commands';
import { active, docs, goTo, type Doc } from '../app/docs';
import { norm, rekeyPaths } from '../core/path';
import { clear, formatTime, h, iconButton } from '../ui/dom';
import { openMenu, promptDialog, toast } from '../ui/overlays';
import { registerSidePanel, showSide } from '../ui/shell';

interface Note {
  id: string;
  quote: string;
  pos: number;
  text: string;
  t: number;
}

let all: Record<string, Note[]> = {};

const persist = debounce(() => backend().storeSet('notes', all).catch(() => {}), 500);

function notesOf(doc: Doc | null): Note[] {
  return doc?.path ? (all[norm(doc.path)] ?? []) : [];
}

function locate(text: string, note: Note): { from: number; to: number } | null {
  if (!note.quote) return null;
  let best = -1;
  let i = text.indexOf(note.quote);
  while (i >= 0) {
    if (best < 0 || Math.abs(i - note.pos) < Math.abs(best - note.pos)) best = i;
    i = text.indexOf(note.quote, i + 1);
  }
  return best < 0 ? null : { from: best, to: best + note.quote.length };
}

function extensionFor(doc: Doc) {
  return [
    EditorView.decorations.compute(['doc'], (state) => {
      const notes = notesOf(doc);
      if (!notes.length) return Decoration.none;
      const text = state.doc.toString();
      const ranges: Range<Decoration>[] = [];
      for (const n of notes) {
        const r = locate(text, n);
        if (r) ranges.push(Decoration.mark({ class: 'cm-note-mark', attributes: { 'data-note': n.id, title: n.text } }).range(r.from, r.to));
      }
      return Decoration.set(ranges, true);
    }),
    EditorView.domEventHandlers({
      click(e) {
        const el = (e.target as HTMLElement).closest?.('.cm-note-mark') as HTMLElement | null;
        if (!el || !(e.ctrlKey || e.altKey)) return false;
        editNote(doc, el.dataset.note!);
        return true;
      },
    }),
  ];
}

function refresh(doc: Doc) {
  doc.handle.setSlot('notes', extensionFor(doc));
  emit('notes:changed');
}

async function addNote() {
  const doc = active();
  if (!doc) return;
  if (!doc.path) return toast('Save the document first; notes are stored per file.');
  const sel = doc.view.state.selection.main;
  if (sel.empty) return toast('Select the words the note is about first.');
  const quote = doc.view.state.sliceDoc(sel.from, sel.to);
  if (quote.includes('\n\n')) return toast('Select text inside one paragraph for a note.');
  const text = await promptDialog('Private note', 'Only you see this. It is not written into the document.', '', 'Add note', true);
  if (!text?.trim()) return;
  const key = norm(doc.path);
  (all[key] ??= []).push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), quote, pos: sel.from, text: text.trim(), t: Date.now() });
  persist();
  refresh(doc);
  showSide('notes');
}

async function editNote(doc: Doc, id: string) {
  const list = notesOf(doc);
  const n = list.find((x) => x.id === id);
  if (!n) return;
  const text = await promptDialog('Private note', 'Leave it empty to delete the note.', n.text, 'Save', true);
  if (text === null) return;
  if (!text.trim()) list.splice(list.indexOf(n), 1);
  else n.text = text.trim();
  persist();
  refresh(doc);
}

function panel(el: HTMLElement) {
  const list = h('div');
  const render = () => {
    clear(list);
    const doc = active();
    const notes = notesOf(doc);
    if (!doc || !notes.length) {
      list.append(h('div', { class: 'side-empty' }, 'No private notes here. Select some text and choose "Add a private note". Notes never change the document.'));
      return;
    }
    const text = doc.view.state.doc.toString();
    const placed = notes.map((n) => ({ n, at: locate(text, n) })).sort((a, b) => (a.at?.from ?? 1e12) - (b.at?.from ?? 1e12));
    for (const { n, at } of placed) {
      list.append(
        h(
          'div',
          {
            class: 'note-card',
            onclick: () => at && goTo(doc, { pos: at.from }),
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              openMenu(e.clientX, e.clientY, [
                { label: 'Edit note', icon: 'pencil', run: () => editNote(doc, n.id) },
                {
                  label: 'Delete note',
                  icon: 'trash',
                  run: () => {
                    notes.splice(notes.indexOf(n), 1);
                    persist();
                    refresh(doc);
                  },
                },
              ]);
            },
          },
          h('div', { class: 'quote' }, at ? n.quote : `(text no longer found) ${n.quote}`),
          h('div', null, n.text),
          h('div', { class: 'meta', style: { color: 'var(--faint)', fontSize: '11px', marginTop: '3px' } }, formatTime(n.t)),
        ),
      );
    }
  };
  el.append(h('div', { class: 'side-title' }, h('span', null, 'Private notes'), iconButton('plus', 'Add a note about the selected text', addNote)), list);
  const offs = [on('notes:changed', render), on('doc:changed', debounce(render, 500))];
  render();
  return () => offs.forEach((off) => off());
}

export async function registerNotes() {
  all = (await backend().storeGet<Record<string, Note[]>>('notes')) ?? {};
  registerSidePanel({ id: 'notes', title: 'Private notes', icon: 'note', render: panel });
  register({ id: 'notes.add', title: 'Add a private note about the selection', group: 'Notes', keys: 'Ctrl+Alt+N', run: addNote, when: () => !!active() });
  const attach = () => {
    for (const d of docs) if (!(d as any)._notes) {
      (d as any)._notes = true;
      d.handle.setSlot('notes', extensionFor(d));
    }
  };
  on('docs:changed', attach);
  attach();
  // A renamed file (or folder) keeps its private notes.
  on('path:renamed', (from: string, to: string) => {
    if (rekeyPaths(all, from, to)) persist();
    for (const d of docs) d.handle.setSlot('notes', extensionFor(d));
    emit('notes:changed');
  });
}
