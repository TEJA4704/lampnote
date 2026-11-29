// Editor extras: faithful line endings, authorship marks, "fresh change"
// marks, focus on one section, section numbers, focus mode and typewriter mode.

import {
  EditorState, Extension, MapMode, Range, RangeSet, RangeValue, StateEffect, StateField, Text, Transaction,
} from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { presentableDiff } from '@codemirror/merge';
import type { EolInfo } from '../core/fidelity';
import { subtreeRange } from '../core/scan';
import { previewMode, scanOf } from './context';
import { h, icon } from '../ui/dom';
import { emit } from '../app/bus';

// ------------------------------------------------------------ line endings

class EolMark extends RangeValue {
  startSide = 1;
  endSide = 1;
  point = true;
  mapMode = MapMode.TrackAfter;
  constructor(readonly eol: string) {
    super();
  }
  eq(other: RangeValue) {
    return other instanceof EolMark && other.eol === this.eol;
  }
}

export interface EolState {
  dominant: string;
  marks: RangeSet<EolMark>;
}

export const setEol = StateEffect.define<EolState>();

export const eolField = StateField.define<EolState>({
  create: () => ({ dominant: '\n', marks: RangeSet.empty }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setEol)) return e.value;
    if (!tr.docChanged || !value.marks.size) return value;
    return { dominant: value.dominant, marks: value.marks.map(tr.changes) };
  },
});

/** Build the line-ending state for freshly loaded text. */
export function eolStateFor(doc: Text, info: EolInfo): EolState {
  if (!info.exceptions.length) return { dominant: info.dominant, marks: RangeSet.empty };
  const ranges: Range<EolMark>[] = [];
  for (const ex of info.exceptions) {
    if (ex.line + 1 > doc.lines) continue;
    const line = doc.line(ex.line + 1);
    ranges.push(new EolMark(ex.eol).range(line.to));
  }
  return { dominant: info.dominant, marks: RangeSet.of(ranges, true) };
}

/** The exact text to write to disk, with every line ending restored. */
export function serializeDoc(state: EditorState): string {
  const { dominant, marks } = state.field(eolField);
  const text = state.doc.toString();
  const fix = (s: string) => (dominant === '\n' ? s : s.replace(/\n/g, dominant));
  if (!marks.size) return fix(text);
  let out = '';
  let last = 0;
  const iter = marks.iter();
  while (iter.value) {
    const p = iter.from;
    if (text[p] === '\n' && p >= last) {
      out += fix(text.slice(last, p)) + iter.value.eol;
      last = p + 1;
    }
    iter.next();
  }
  return out + fix(text.slice(last));
}

// ------------------------------------------------------------ authorship

export type Origin = 'outside' | 'ai';

export interface OriginRange {
  from: number;
  to: number;
  origin: Origin;
  time: number;
}

export const addOrigins = StateEffect.define<OriginRange[]>();
export const setOrigins = StateEffect.define<OriginRange[]>();
export const clearFresh = StateEffect.define<null>();

function originDeco(r: OriginRange) {
  return Decoration.mark({ class: `cm-origin cm-origin-${r.origin}`, origin: r.origin, time: r.time, inclusive: false }).range(r.from, r.to);
}

export const originField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setOrigins)) value = Decoration.set(e.value.filter((r) => r.to > r.from).map(originDeco), true);
      else if (e.is(addOrigins)) {
        const add = e.value.filter((r) => r.to > r.from).map(originDeco);
        if (add.length) value = value.update({ add, sort: true });
      }
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function originRanges(state: EditorState): OriginRange[] {
  const out: OriginRange[] = [];
  const iter = state.field(originField).iter();
  while (iter.value) {
    if (iter.to > iter.from) out.push({ from: iter.from, to: iter.to, origin: iter.value.spec.origin, time: iter.value.spec.time });
    iter.next();
  }
  return out;
}

const freshLine = Decoration.line({ class: 'cm-fresh' });

/** Lines that changed outside the editor and have not been looked at yet. */
export const freshField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearFresh)) value = Decoration.none;
      else if (e.is(addOrigins)) {
        const starts = new Set<number>();
        for (const r of e.value) {
          let line = tr.state.doc.lineAt(r.from);
          for (;;) {
            starts.add(line.from);
            if (line.to >= r.to || line.number >= tr.state.doc.lines) break;
            line = tr.state.doc.line(line.number + 1);
          }
        }
        const add = [...starts].sort((a, b) => a - b).map((p) => freshLine.range(p));
        if (add.length) value = value.update({ add, sort: true });
      }
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function hasFresh(state: EditorState): boolean {
  return state.field(freshField).size > 0;
}

/**
 * Replace the document with `next`, changing only the parts that differ, and
 * mark the inserted text with where it came from.
 */
export function applyTextUpdate(view: EditorView, next: string, origin: Origin | null, userEvent: string) {
  const prev = view.state.doc.toString();
  if (prev === next) return;
  let changes: { from: number; to: number; insert: string }[];
  const marks: OriginRange[] = [];
  const time = Date.now();
  try {
    const diff = presentableDiff(prev, next, { scanLimit: 20000, timeout: 400 });
    changes = diff.map((c) => ({ from: c.fromA, to: c.toA, insert: next.slice(c.fromB, c.toB) }));
    if (origin) for (const c of diff) if (c.toB > c.fromB) marks.push({ from: c.fromB, to: c.toB, origin, time });
  } catch {
    changes = [{ from: 0, to: prev.length, insert: next }];
  }
  view.dispatch({
    changes,
    effects: marks.length ? addOrigins.of(marks) : [],
    userEvent,
    annotations: Transaction.remote.of(origin === 'outside'),
  });
}

// ------------------------------------------------------------ one section

export const setNarrow = StateEffect.define<{ from: number; to: number } | null>({
  map: (v, changes) => (v ? { from: changes.mapPos(v.from, -1), to: changes.mapPos(v.to, 1) } : v),
});

class NarrowBar extends WidgetType {
  constructor(readonly where: 'top' | 'bottom', readonly lines: number) {
    super();
  }
  eq(o: NarrowBar) {
    return o.where === this.where && o.lines === this.lines;
  }
  toDOM(view: EditorView) {
    const el = h(
      'div',
      { class: 'cm-narrow-bar', title: 'Show the whole document' },
      icon(this.where === 'top' ? 'up' : 'down', 13),
      `${this.lines} hidden line${this.lines === 1 ? '' : 's'} · show all`,
    );
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ effects: setNarrow.of(null) });
      emit('narrow:changed');
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export const narrowField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    if (value && tr.docChanged) value = { from: tr.changes.mapPos(value.from, -1), to: tr.changes.mapPos(value.to, 1) };
    for (const e of tr.effects) if (e.is(setNarrow)) value = e.value;
    return value;
  },
  provide: (f) =>
    EditorView.decorations.compute([f], (state: EditorState) => {
      const v = state.field(f);
      if (!v) return Decoration.none;
      const doc = state.doc;
      const ranges: Range<Decoration>[] = [];
      const first = doc.lineAt(Math.min(v.from, doc.length));
      const last = doc.lineAt(Math.min(Math.max(v.to - 1, v.from), doc.length));
      if (first.number > 1) {
        const end = doc.line(first.number - 1).to;
        ranges.push(Decoration.replace({ widget: new NarrowBar('top', first.number - 1), block: true }).range(0, end));
      }
      if (last.number < doc.lines) {
        const start = doc.line(last.number + 1).from;
        ranges.push(Decoration.replace({ widget: new NarrowBar('bottom', doc.lines - last.number), block: true }).range(start, doc.length));
      }
      return Decoration.set(ranges);
    }),
});

/** Show only the section (heading plus everything under it) around the cursor. */
export function narrowToSection(view: EditorView): boolean {
  const heads = scanOf(view.state).headings;
  const pos = view.state.selection.main.head;
  let idx = -1;
  heads.forEach((hd, i) => {
    if (hd.from <= pos) idx = i;
  });
  if (idx < 0) return false;
  const r = subtreeRange(heads, idx, view.state.doc.length);
  view.dispatch({ effects: setNarrow.of(r), selection: { anchor: Math.min(Math.max(pos, r.from), r.to) } });
  emit('narrow:changed');
  return true;
}

// ------------------------------------------------------------ section numbers

class NumberWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: NumberWidget) {
    return o.text === this.text;
  }
  toDOM() {
    return h('span', { class: 'cm-secnum', 'aria-hidden': 'true' }, this.text);
  }
}

export const sectionNumbers = ViewPlugin.fromClass(
  class {
    deco: DecorationSet;
    constructor(view: EditorView) {
      this.deco = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.startState.facet(previewMode) !== u.state.facet(previewMode)) this.deco = this.build(u.view);
    }
    build(view: EditorView) {
      if (view.state.facet(previewMode) === 'source') return Decoration.none;
      const ranges: Range<Decoration>[] = [];
      for (const hd of scanOf(view.state).headings) {
        if (!view.visibleRanges.some((r) => hd.from <= r.to && hd.to >= r.from)) continue;
        ranges.push(Decoration.widget({ widget: new NumberWidget(hd.number), side: -1 }).range(hd.from));
      }
      return Decoration.set(ranges, true);
    }
  },
  { decorations: (v) => v.deco },
);

// ------------------------------------------------------------ focus + typewriter

const dimLine = Decoration.line({ class: 'cm-focus-dim' });

export const focusMode = ViewPlugin.fromClass(
  class {
    deco: DecorationSet;
    constructor(view: EditorView) {
      this.deco = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet) this.deco = this.build(u.view);
    }
    build(view: EditorView) {
      const doc = view.state.doc;
      const head = view.state.selection.main.head;
      let a = doc.lineAt(head);
      let b = a;
      while (a.number > 1 && a.text.trim() && doc.line(a.number - 1).text.trim()) a = doc.line(a.number - 1);
      while (b.number < doc.lines && b.text.trim() && doc.line(b.number + 1).text.trim()) b = doc.line(b.number + 1);
      const ranges: Range<Decoration>[] = [];
      for (const { from, to } of view.visibleRanges) {
        let line = doc.lineAt(from);
        for (;;) {
          if (line.number < a.number || line.number > b.number) ranges.push(dimLine.range(line.from));
          if (line.to >= to || line.number >= doc.lines) break;
          line = doc.line(line.number + 1);
        }
      }
      return Decoration.set(ranges, true);
    }
  },
  { decorations: (v) => v.deco },
);

export const typewriterMode: Extension = EditorView.updateListener.of((u) => {
  if (!(u.selectionSet || u.docChanged) || !u.view.hasFocus) return;
  if (!u.transactions.some((tr) => tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('select') || tr.isUserEvent('move'))) return;
  const head = u.state.selection.main.head;
  requestAnimationFrame(() => {
    if (u.view.state.selection.main.head === head) u.view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) });
  });
});

// ------------------------------------------------------------ tracked places

const addAnchor = StateEffect.define<{ id: number; from: number; to: number }>();
const dropAnchor = StateEffect.define<number>();
let anchorSeq = 0;

/**
 * Places in the text that a dialog is working on. They move with the text
 * when anything else changes the document (your typing, or another program),
 * so a dialog that was opened earlier still points at the right words.
 */
export const anchorField = StateField.define<Map<number, { from: number; to: number }>>({
  create: () => new Map(),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.size) {
      next = new Map();
      for (const [id, r] of value) {
        const from = tr.changes.mapPos(r.from, 1);
        const to = Math.max(from, tr.changes.mapPos(r.to, -1));
        next.set(id, { from, to });
      }
    }
    for (const e of tr.effects) {
      if (e.is(addAnchor)) {
        if (next === value) next = new Map(value);
        next.set(e.value.id, { from: e.value.from, to: e.value.to });
      } else if (e.is(dropAnchor)) {
        if (next === value) next = new Map(value);
        next.delete(e.value);
      }
    }
    return next;
  },
});

export interface TrackedRange {
  /** Where the tracked text is now. */
  get(): { from: number; to: number };
  release(): void;
}

export function trackRange(view: EditorView, from: number, to = from): TrackedRange {
  const id = ++anchorSeq;
  view.dispatch({ effects: addAnchor.of({ id, from, to }) });
  return {
    get: () => {
      try {
        return view.state.field(anchorField).get(id) ?? { from, to };
      } catch {
        return { from, to };
      }
    },
    release: () => {
      try {
        view.dispatch({ effects: dropAnchor.of(id) });
      } catch {
        /* the editor is already closed */
      }
    },
  };
}
