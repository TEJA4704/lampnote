// Formatting commands: bold, italic, headings, lists, links, tables and the
// other things a writer inserts. Each one edits only the text it has to.

import { EditorSelection } from '@codemirror/state';
import type { ChangeSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { emit } from '../app/bus';

type Cmd = (view: EditorView) => boolean;

/** Wrap the selection in a marker (or remove it when already wrapped). */
export function toggleWrap(open: string, close = open): Cmd {
  return (view) => {
    const { state } = view;
    const tr = state.changeByRange((range) => {
      let { from, to } = range;
      if (range.empty) {
        const word = state.wordAt(from);
        if (word) {
          from = word.from;
          to = word.to;
        }
      }
      const before = state.sliceDoc(Math.max(0, from - open.length), from);
      const after = state.sliceDoc(to, to + close.length);
      if (before === open && after === close) {
        return {
          changes: [
            { from: from - open.length, to: from },
            { from: to, to: to + close.length },
          ],
          range: EditorSelection.range(range.anchor - open.length, range.head - open.length),
        };
      }
      const inner = state.sliceDoc(from, to);
      if (inner.startsWith(open) && inner.endsWith(close) && inner.length >= open.length + close.length) {
        return {
          changes: { from, to, insert: inner.slice(open.length, inner.length - close.length) },
          range: EditorSelection.range(from, to - open.length - close.length),
        };
      }
      if (from === to) {
        return { changes: { from, insert: open + close }, range: EditorSelection.cursor(from + open.length) };
      }
      return {
        changes: [
          { from, insert: open },
          { from: to, insert: close },
        ],
        range: range.empty ? EditorSelection.cursor(range.head + open.length) : EditorSelection.range(from + open.length, to + open.length),
      };
    });
    view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }));
    view.focus();
    return true;
  };
}

function eachSelectedLine(view: EditorView, fn: (text: string, index: number) => string | null): boolean {
  const { state } = view;
  const changes: ChangeSpec[] = [];
  const done = new Set<number>();
  let index = 0;
  for (const r of state.selection.ranges) {
    let line = state.doc.lineAt(r.from);
    for (;;) {
      if (!done.has(line.number)) {
        done.add(line.number);
        const next = fn(line.text, index++);
        if (next !== null && next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
      }
      if (line.to >= r.to || line.number >= state.doc.lines) break;
      line = state.doc.line(line.number + 1);
    }
  }
  if (!changes.length) return true;
  view.dispatch({ changes, userEvent: 'input.format', scrollIntoView: true });
  view.focus();
  return true;
}

const PREFIX = /^(\s*)((?:#{1,6}\s+)|(?:[-*+]\s+\[[ xX]\]\s+)|(?:[-*+]\s+)|(?:\d+[.)]\s+)|(?:>\s?))?/;

export function setHeading(level: number): Cmd {
  return (view) =>
    eachSelectedLine(view, (text) => {
      const m = /^(\s{0,3})(#{1,6})?\s*(.*)$/.exec(text)!;
      const current = m[2]?.length ?? 0;
      if (level === 0 || current === level) return m[1] + m[3];
      return `${m[1]}${'#'.repeat(level)} ${m[3]}`;
    });
}

export function shiftHeading(delta: number): Cmd {
  return (view) =>
    eachSelectedLine(view, (text) => {
      const m = /^(\s{0,3})(#{1,6})\s+(.*)$/.exec(text);
      if (!m) return delta > 0 ? `# ${text.trim()}` : null;
      const next = Math.min(6, Math.max(0, m[2].length + delta));
      return next === 0 ? m[1] + m[3] : `${m[1]}${'#'.repeat(next)} ${m[3]}`;
    });
}

export function toggleLinePrefix(kind: 'bullet' | 'number' | 'task' | 'quote'): Cmd {
  return (view) =>
    eachSelectedLine(view, (text, i) => {
      if (!text.trim() && kind !== 'bullet' && kind !== 'task' && kind !== 'number') return null;
      const m = PREFIX.exec(text)!;
      const indent = m[1];
      const existing = m[2] ?? '';
      const rest = text.slice(m[0].length);
      const is = {
        bullet: /^[-*+]\s+$/.test(existing),
        number: /^\d+[.)]\s+$/.test(existing),
        task: /^[-*+]\s+\[[ xX]\]\s+$/.test(existing),
        quote: /^>\s?$/.test(existing),
      };
      if (is[kind]) return indent + rest;
      const keep = /^#{1,6}\s+$/.test(existing) ? existing : '';
      const prefix = { bullet: '- ', number: `${i + 1}. `, task: '- [ ] ', quote: '> ' }[kind];
      return indent + prefix + keep + rest;
    });
}

export const toggleTaskDone: Cmd = (view) =>
  eachSelectedLine(view, (text) => {
    const m = /^(\s*[-*+]\s+\[)([ xX])(\]\s)/.exec(text);
    if (!m) return null;
    return m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + text.slice(m[0].length);
  });

/** Insert a block on its own lines, with a blank line around it when needed. */
export function insertBlock(view: EditorView, text: string, cursorOffset?: number) {
  const { state } = view;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const atEmptyLine = !line.text.trim();
  const from = atEmptyLine ? line.from : line.to;
  const to = atEmptyLine ? line.to : line.to;
  const prevBlank = line.number === 1 || !state.doc.line(line.number - 1).text.trim();
  const nextBlank = line.number === state.doc.lines || !state.doc.line(line.number + 1).text.trim();
  const lead = atEmptyLine ? (prevBlank ? '' : '\n') : '\n\n';
  const trail = nextBlank ? '' : '\n';
  const insert = lead + text + (line.number === state.doc.lines ? '\n' : '') + trail;
  const pos = from + lead.length + (cursorOffset ?? text.length);
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: pos }, scrollIntoView: true, userEvent: 'input.insert' });
  view.focus();
}

export function insertText(view: EditorView, text: string, selectFrom?: number, selectTo?: number) {
  const sel = view.state.selection.main;
  const anchor = sel.from + (selectFrom ?? text.length);
  const head = sel.from + (selectTo ?? selectFrom ?? text.length);
  view.dispatch({ changes: { from: sel.from, to: sel.to, insert: text }, selection: { anchor, head }, scrollIntoView: true, userEvent: 'input.insert' });
  view.focus();
}

export const insertLink: Cmd = (view) => {
  const { state } = view;
  const sel = state.selection.main;
  const text = state.sliceDoc(sel.from, sel.to);
  if (/^https?:\/\/\S+$/.test(text)) insertText(view, `[](${text})`, 1);
  else if (text) insertText(view, `[${text}](url)`, text.length + 3, text.length + 6);
  else insertText(view, '[text](url)', 1, 5);
  return true;
};

export const insertTable: Cmd = (view) => {
  insertBlock(view, '| Column 1 | Column 2 | Column 3 |\n| -------- | -------- | -------- |\n|          |          |          |\n|          |          |          |');
  return true;
};

export const insertCodeBlock: Cmd = (view) => {
  const sel = view.state.selection.main;
  const selected = view.state.sliceDoc(sel.from, sel.to);
  if (selected.includes('\n') || selected) {
    view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '```\n' + selected + '\n```' }, selection: { anchor: sel.from + 3 }, userEvent: 'input.insert' });
    view.focus();
  } else insertBlock(view, '```\n\n```', 3);
  return true;
};

export const insertMathBlock: Cmd = (view) => {
  insertBlock(view, '$$\n\n$$', 3);
  return true;
};

export const insertRule: Cmd = (view) => {
  insertBlock(view, '---');
  return true;
};

export const insertToc: Cmd = (view) => {
  insertBlock(view, '[toc]');
  return true;
};

export function insertCallout(type: string): Cmd {
  return (view) => {
    const head = `> [!${type.toUpperCase()}]\n> `;
    insertBlock(view, head);
    return true;
  };
}

export const insertFootnote: Cmd = (view) => {
  const { state } = view;
  const text = state.doc.toString();
  let n = 1;
  while (new RegExp(`\\[\\^${n}\\]`).test(text)) n++;
  const sel = state.selection.main;
  const endsWithNewline = text.endsWith('\n');
  const def = `${endsWithNewline ? '' : '\n'}\n[^${n}]: `;
  view.dispatch({
    changes: [
      { from: sel.to, insert: `[^${n}]` },
      { from: state.doc.length, insert: def },
    ],
    selection: { anchor: state.doc.length + `[^${n}]`.length + def.length },
    scrollIntoView: true,
    userEvent: 'input.insert',
  });
  view.focus();
  return true;
};

export const insertMermaid: Cmd = (view) => {
  insertBlock(view, '```mermaid\nflowchart LR\n  A[Start] --> B{Choice}\n  B -->|Yes| C[Do it]\n  B -->|No| D[Stop]\n```');
  return true;
};

export function insertComment(view: EditorView) {
  const sel = view.state.selection.main;
  const text = view.state.sliceDoc(sel.from, sel.to);
  if (text) {
    const insert = `{==${text}==}{>><<}`;
    view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length - 3 }, userEvent: 'input.insert' });
  } else {
    view.dispatch({ changes: { from: sel.from, insert: '{>><<}' }, selection: { anchor: sel.from + 3 }, userEvent: 'input.insert' });
  }
  view.focus();
  return true;
}

export function suggestChange(kind: 'insert' | 'delete' | 'replace'): Cmd {
  return (view) => {
    const sel = view.state.selection.main;
    const text = view.state.sliceDoc(sel.from, sel.to);
    if (kind === 'insert') insertText(view, '{++++}', 3);
    // Nothing selected: said, not done in silence.
    else if (!text) emit('toast', `Select the words to suggest ${kind === 'delete' ? 'deleting' : 'replacing'} first.`);
    else if (kind === 'delete') insertText(view, `{--${text}--}`);
    else insertText(view, `{~~${text}~>~~}`, text.length + 5);
    return true;
  };
}

/** Accept or reject every CriticMarkup suggestion in the selection (or whole document). */
export function resolveSuggestions(accept: boolean): Cmd {
  return (view) => {
    const sel = view.state.selection.main;
    const from = sel.empty ? 0 : sel.from;
    const to = sel.empty ? view.state.doc.length : sel.to;
    const text = view.state.sliceDoc(from, to);
    const out = text
      .replace(/\{\+\+([\s\S]*?)\+\+\}/g, (_m, a) => (accept ? a : ''))
      .replace(/\{--([\s\S]*?)--\}/g, (_m, a) => (accept ? '' : a))
      .replace(/\{~~([\s\S]*?)~>([\s\S]*?)~~\}/g, (_m, a, b) => (accept ? b : a))
      .replace(/\{==([\s\S]*?)==\}/g, '$1')
      .replace(/\{>>[\s\S]*?<<\}/g, '');
    if (out !== text) view.dispatch({ changes: { from, to, insert: out }, userEvent: 'input.review' });
    else emit('toast', sel.empty ? 'There are no suggestions in this document.' : 'There are no suggestions in the selected words.');
    view.focus();
    return true;
  };
}

export function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function nowTime(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function expandSnippet(text: string): string {
  return text.replace(/\{\{date\}\}/g, today()).replace(/\{\{time\}\}/g, nowTime());
}
