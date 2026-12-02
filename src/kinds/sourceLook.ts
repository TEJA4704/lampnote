// Gentle colouring of the plain text view for kinds the code colouring does not cover:
// each column of a table in its own colour, and the time and level of each log line.
// Only the lines on screen are looked at, so a long file costs nothing extra.

import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Kind } from './kinds';
import { LOG_LEVEL, LOG_TIME } from './kinds';
import { sniffDialect, splitLine } from './csv';

const COLUMN_MARKS = Array.from({ length: 8 }, (_, i) => Decoration.mark({ class: `cm-col cm-col-${i}` }));
const LEVEL_MARKS: Record<string, Decoration> = {};
const levelClass = (word: string) => {
  const w = word.toUpperCase();
  if (/^(ERROR|ERR|FATAL|CRITICAL|CRIT|SEVERE|ALERT|EMERG)$/.test(w)) return 'error';
  if (/^WARN/.test(w)) return 'warn';
  if (/^(INFO|NOTICE)$/.test(w)) return 'info';
  return 'debug';
};
const levelMark = (word: string) => (LEVEL_MARKS[levelClass(word)] ??= Decoration.mark({ class: `cm-log-level cm-log-${levelClass(word)}` }));
const timeMark = Decoration.mark({ class: 'cm-log-time' });

function tableDecorations(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  const dialect = sniffDialect(doc.sliceString(0, Math.min(doc.length, 64 * 1024)), null);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      if (line.length && line.length < 20000) {
        let col = 0;
        for (const cell of splitLine(line.text, dialect)) {
          if (cell.to > cell.from) b.add(line.from + cell.from, line.from + cell.to, COLUMN_MARKS[col % COLUMN_MARKS.length]);
          col++;
        }
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
  return b.finish();
}

function logDecorations(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      const text = line.text.slice(0, 400);
      const tm = LOG_TIME.exec(text);
      const lv = LOG_LEVEL.exec(text);
      if (tm && (!lv || tm.index + tm[0].length <= lv.index)) b.add(line.from + tm.index, line.from + tm.index + tm[0].length, timeMark);
      if (lv) b.add(line.from + lv.index, line.from + lv.index + lv[0].length, levelMark(lv[1]));
      else if (tm && tm.index + tm[0].length > 0) {
        /* time only */
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
  return b.finish();
}

function plugin(build: (v: EditorView) => DecorationSet): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

export function kindDecorations(kind: Kind): Extension {
  if (kind.id === 'table') return plugin(tableDecorations);
  if (kind.id === 'log') return plugin(logDecorations);
  return [];
}
