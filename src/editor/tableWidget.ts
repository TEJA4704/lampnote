// The table grid editor. A Markdown table is shown as a real table whose
// cells can be typed in. Editing one cell changes only that cell's text in the
// file; adding or removing rows and columns rewrites just that one table.

import { EditorView, WidgetType } from '@codemirror/view';
import { redo, undo } from '@codemirror/commands';
import { h, icon } from '../ui/dom';
import { renderInline } from '../render/markdown';
import { sanitizeHtml } from '../render/blocks';
import { previewMode } from './context';

export type Align = null | 'left' | 'center' | 'right';

export interface TCell {
  text: string;
  from: number;
  to: number;
}

export interface TRow {
  cells: TCell[];
  from: number;
  to: number;
}

export interface TableModel {
  rows: TRow[]; // rows[0] is the header
  align: Align[];
  cols: number;
}

function splitRow(text: string, base: number): TCell[] {
  const pipes: number[] = [];
  let inCode = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    else if (ch === '|' && !inCode) pipes.push(i);
  }
  const bounds = [-1, ...pipes, text.length];
  const segs: { from: number; to: number }[] = [];
  for (let i = 0; i < bounds.length - 1; i++) segs.push({ from: bounds[i] + 1, to: bounds[i + 1] });
  if (segs.length > 1 && !text.slice(segs[0].from, segs[0].to).trim()) segs.shift();
  if (segs.length > 1 && !text.slice(segs[segs.length - 1].from, segs[segs.length - 1].to).trim()) segs.pop();
  return segs.map((s) => {
    const raw = text.slice(s.from, s.to);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (!trimmed) {
      const at = s.from + Math.min(1, raw.length);
      return { text: '', from: base + at, to: base + at };
    }
    return { text: trimmed, from: base + s.from + lead, to: base + s.from + lead + trimmed.length };
  });
}

export function parseTable(src: string): TableModel | null {
  const lines: { text: string; from: number }[] = [];
  let pos = 0;
  for (const text of src.split('\n')) {
    lines.push({ text, from: pos });
    pos += text.length + 1;
  }
  while (lines.length && !lines[lines.length - 1].text.trim()) lines.pop();
  if (lines.length < 2) return null;
  const delim = splitRow(lines[1].text, lines[1].from);
  if (!delim.length || !delim.every((c) => /^:?-+:?$/.test(c.text))) return null;
  const align: Align[] = delim.map((c) => {
    const l = c.text.startsWith(':');
    const r = c.text.endsWith(':');
    return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
  });
  const rows: TRow[] = [];
  lines.forEach((ln, i) => {
    if (i === 1) return;
    rows.push({ cells: splitRow(ln.text, ln.from), from: ln.from, to: ln.from + ln.text.length });
  });
  return { rows, align, cols: Math.max(align.length, rows[0].cells.length) };
}

const unescapeCell = (s: string) => s.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n');
const escapeCell = (s: string) => s.replace(/\r?\n/g, '<br>').replace(/\\?\|/g, '\\|').trim();

export function serializeTable(rows: string[][], align: Align[]): string {
  const cols = Math.max(align.length, ...rows.map((r) => r.length));
  const widths: number[] = [];
  for (let c = 0; c < cols; c++) widths[c] = Math.max(3, ...rows.map((r) => (r[c] ?? '').length));
  const pad = (s: string, c: number) => {
    const gap = widths[c] - s.length;
    if (gap <= 0) return s;
    if (align[c] === 'right') return ' '.repeat(gap) + s;
    if (align[c] === 'center') return ' '.repeat(Math.floor(gap / 2)) + s + ' '.repeat(Math.ceil(gap / 2));
    return s + ' '.repeat(gap);
  };
  const line = (cells: string[]) => '| ' + Array.from({ length: cols }, (_, c) => pad(cells[c] ?? '', c)).join(' | ') + ' |';
  const delim = Array.from({ length: cols }, (_, c) => {
    const w = widths[c];
    const a = align[c];
    if (a === 'center') return ':' + '-'.repeat(Math.max(1, w - 2)) + ':';
    if (a === 'right') return '-'.repeat(Math.max(2, w - 1)) + ':';
    if (a === 'left') return ':' + '-'.repeat(Math.max(2, w - 1));
    return '-'.repeat(w);
  });
  return [line(rows[0] ?? []), '| ' + delim.join(' | ') + ' |', ...rows.slice(1).map(line)].join('\n');
}

export function tableToMatrix(model: TableModel): string[][] {
  return model.rows.map((r) => Array.from({ length: model.cols }, (_, c) => r.cells[c]?.text ?? ''));
}

interface TableDom extends HTMLDivElement {
  _src: string;
  _model: TableModel;
  _active?: { r: number; c: number };
  /** Drawn for looking only (reading view, or a document that cannot be changed). */
  _locked?: boolean;
}

let pendingFocus: { r: number; c: number } | null = null;

function cellHtml(text: string): string {
  if (!text) return '';
  return sanitizeHtml(renderInline(unescapeCell(text).replace(/\n/g, '<br>')));
}

/** The words a cell shows when it is drawn (bold without its stars, a link without its address…). */
function shownText(text: string): string {
  const el = document.createElement('div');
  el.innerHTML = cellHtml(text);
  return el.textContent ?? '';
}

/**
 * True when what a cell shows is exactly what the file holds for it. Then it
 * can be typed in as it is. Otherwise typing must happen on the file's own
 * text (the "raw" text), or the hidden symbols would be lost on saving.
 */
function showsItsSource(text: string): boolean {
  return shownText(text) === unescapeCell(text);
}

/**
 * A place in the shown words, as a place in the file's text for that cell.
 * Walks both together and steps over the symbols that are not shown. Returns
 * null when the two cannot be lined up (then the caret goes to the end).
 */
function rawOffset(raw: string, shown: string, shownOffset: number): number | null {
  let i = 0;
  let j = 0;
  while (j < shownOffset) {
    if (i >= raw.length) return null;
    if (raw[i] === shown[j]) j++;
    i++;
  }
  return i;
}

/** How far into the cell's shown words a point of the page's selection is. */
function offsetIn(el: HTMLElement, node: Node, offset: number): number {
  const r = document.createRange();
  r.selectNodeContents(el);
  try {
    r.setEnd(node, offset);
  } catch {
    return (el.textContent ?? '').length;
  }
  return r.toString().length;
}

function setCaret(el: HTMLElement, from: number, to = from) {
  const text = el.firstChild;
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (text && text.nodeType === Node.TEXT_NODE) {
    const len = (text as Text).data.length;
    range.setStart(text, Math.min(from, len));
    range.setEnd(text, Math.min(to, len));
  } else {
    range.selectNodeContents(el);
    range.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Show the file's own text in a cell, ready for typing. The caret (or the
 * selected words) stays on the same words where that can be worked out.
 */
function showRaw(wrap: TableDom, el: HTMLElement, keep: 'selection' | 'end') {
  if (el.dataset.raw === '1') return;
  const r = +el.dataset.r!;
  const c = +el.dataset.c!;
  const text = wrap._model.rows[r]?.cells[c]?.text ?? '';
  const raw = unescapeCell(text);
  el.dataset.raw = '1';
  if (showsItsSource(text)) return; // already the same words: nothing moves
  const shown = el.textContent ?? '';
  const sel = window.getSelection();
  let from: number | null = null;
  let to: number | null = null;
  if (keep === 'selection' && sel && sel.rangeCount && el.contains(sel.anchorNode) && el.contains(sel.focusNode)) {
    const a = offsetIn(el, sel.anchorNode!, sel.anchorOffset);
    const b = offsetIn(el, sel.focusNode!, sel.focusOffset);
    from = rawOffset(raw, shown, Math.min(a, b));
    to = rawOffset(raw, shown, Math.max(a, b));
  }
  el.textContent = raw;
  if (from !== null && to !== null) setCaret(el, from, to);
  else setCaret(el, raw.length);
}

/** Store what was typed in a cell. A cell that was only looked at or selected from is left exactly as it is in the file. */
function commitFrom(view: EditorView, wrap: TableDom, el: HTMLElement) {
  const r = +el.dataset.r!;
  const c = +el.dataset.c!;
  const text = wrap._model.rows[r]?.cells[c]?.text ?? '';
  if (el.dataset.raw !== '1' && !showsItsSource(text)) return;
  commitCell(view, wrap, r, c, el.textContent ?? '');
}

function cellEl(wrap: TableDom, r: number, c: number): HTMLElement | null {
  return wrap.querySelector(`[data-r="${r}"][data-c="${c}"]`);
}

function focusCell(wrap: TableDom, r: number, c: number) {
  const el = cellEl(wrap, r, c);
  if (!el) return;
  el.focus();
  const sel = window.getSelection();
  if (sel) {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

function tableRange(view: EditorView, wrap: TableDom): { from: number; to: number } {
  const from = view.posAtDOM(wrap);
  return { from, to: from + wrap._src.length };
}

function replaceTable(view: EditorView, wrap: TableDom, rows: string[][], align: Align[], focus?: { r: number; c: number }) {
  const { from, to } = tableRange(view, wrap);
  pendingFocus = focus ?? null;
  view.dispatch({ changes: { from, to, insert: serializeTable(rows, align) }, userEvent: 'input.table' });
}

function commitCell(view: EditorView, wrap: TableDom, r: number, c: number, value: string) {
  const model = wrap._model;
  const row = model.rows[r];
  if (!row) return;
  const next = escapeCell(value);
  const cell = row.cells[c];
  if (!cell) {
    if (!next) return;
    // The row is shorter than the header: rewrite just this row.
    const texts = Array.from({ length: model.cols }, (_, i) => row.cells[i]?.text ?? '');
    texts[c] = next;
    const base = view.posAtDOM(wrap);
    view.dispatch({ changes: { from: base + row.from, to: base + row.to, insert: '| ' + texts.join(' | ') + ' |' }, userEvent: 'input.table' });
    return;
  }
  if (next === cell.text) return;
  const base = view.posAtDOM(wrap);
  let insert = next;
  if (cell.from === cell.to) {
    const src = wrap._src;
    const before = src[cell.from - 1];
    const after = src[cell.from];
    insert = (before === '|' ? ' ' : '') + next + (after === '|' || after === undefined || after === '\n' ? ' ' : '');
  }
  view.dispatch({ changes: { from: base + cell.from, to: base + cell.to, insert }, userEvent: 'input.table' });
}

function build(wrap: TableDom, view: EditorView, readOnly: boolean) {
  const model = wrap._model;
  wrap.textContent = '';
  const table = h('table', { class: 'cm-table' });
  const makeRow = (r: number) => {
    const tr = h('tr');
    for (let c = 0; c < model.cols; c++) {
      const text = model.rows[r].cells[c]?.text ?? '';
      const cell = h(r === 0 ? 'th' : 'td', { style: model.align[c] ? { textAlign: model.align[c] } : null });
      const inner = h('div', {
        class: 'cm-cell',
        dataset: { r: String(r), c: String(c) },
        contentEditable: readOnly ? 'false' : 'plaintext-only',
        // Reading view: a cell cannot be typed in, but it can take the focus, so that words in
        // it can be selected and copied. (Without this the editor takes the selection straight back.)
        tabIndex: readOnly ? -1 : null,
        spellcheck: false,
        html: cellHtml(text),
      });
      cell.appendChild(inner);
      tr.appendChild(cell);
    }
    return tr;
  };
  const thead = h('thead', null, makeRow(0));
  const tbody = h('tbody');
  for (let r = 1; r < model.rows.length; r++) tbody.appendChild(makeRow(r));
  table.append(thead, tbody);
  wrap.appendChild(h('div', { class: 'cm-table-scroll' }, table));

  if (!readOnly) {
    const act = (title: string, name: string, fn: (m: string[][], a: Align[], r: number, c: number) => { r: number; c: number } | void) =>
      h(
        'button',
        {
          class: 'cm-table-btn',
          title,
          'aria-label': title,
          onmousedown: (e: MouseEvent) => e.preventDefault(),
          onclick: () => {
            const m = tableToMatrix(wrap._model);
            const a = [...wrap._model.align];
            while (a.length < wrap._model.cols) a.push(null);
            const at = wrap._active ?? { r: m.length - 1, c: wrap._model.cols - 1 };
            const focus = fn(m, a, at.r, at.c) ?? at;
            replaceTable(view, wrap, m, a, focus);
          },
        },
        icon(name, 14),
      );
    const tools = h(
      'div',
      { class: 'cm-table-tools' },
      act('Add row below', 'rows', (m, _a, r) => {
        m.splice(r + 1, 0, []);
        return { r: r + 1, c: 0 };
      }),
      act('Add column to the right', 'columns', (m, a, r, c) => {
        m.forEach((row) => row.splice(c + 1, 0, ''));
        a.splice(c + 1, 0, null);
        return { r, c: c + 1 };
      }),
      act('Delete row', 'minus', (m, _a, r, c) => {
        if (r > 0 && m.length > 2) m.splice(r, 1);
        return { r: Math.min(r, m.length - 1), c };
      }),
      act('Delete column', 'x', (m, a, r, c) => {
        if (a.length > 1) {
          m.forEach((row) => row.splice(c, 1));
          a.splice(c, 1);
        }
        return { r, c: Math.max(0, c - 1) };
      }),
      act('Align left', 'alignLeft', (_m, a, _r, c) => void (a[c] = 'left')),
      act('Align centre', 'alignCenter', (_m, a, _r, c) => void (a[c] = 'center')),
      act('Align right', 'alignRight', (_m, a, _r, c) => void (a[c] = 'right')),
      h(
        'button',
        {
          class: 'cm-table-btn',
          title: 'Edit as text',
          'aria-label': 'Edit as text',
          onmousedown: (e: MouseEvent) => e.preventDefault(),
          onclick: () => {
            const { from } = tableRange(view, wrap);
            view.dispatch({ selection: { anchor: from } });
            view.focus();
          },
        },
        icon('code', 14),
      ),
    );
    wrap.appendChild(tools);
  }
}

function attach(wrap: TableDom, view: EditorView) {
  // A cell shows formatted words (bold without its stars). To type in it, it has to show the
  // file's own text instead, and that moves the words. So the switch never happens while the
  // mouse button is down: a click or a drag always works on words that stay where they are.
  //   - click            -> after release, the cell shows its own text with the caret where you clicked
  //   - drag over words  -> the words stay formatted and selected, ready to copy
  //   - start typing     -> the cell shows its own text first, then takes the key
  //   - Tab / arrow keys -> the cell shows its own text at once
  let pressedCell: HTMLElement | null = null;
  const onRelease = () => {
    const el = pressedCell;
    pressedCell = null;
    window.removeEventListener('mouseup', onRelease, true);
    if (!el || !el.isConnected || document.activeElement !== el) return;
    const sel = window.getSelection();
    if (sel && sel.isCollapsed) showRaw(wrap, el, 'selection');
  };
  /** Cells of the reading view are only for looking at and copying from: nothing below applies to them. */
  const canType = (el: HTMLElement) => el.isContentEditable;
  wrap.addEventListener(
    'mousedown',
    (e) => {
      const el = (e.target as HTMLElement).closest?.('.cm-cell') as HTMLElement | null;
      if (!el || e.button !== 0 || !canType(el)) return;
      pressedCell = el;
      window.addEventListener('mouseup', onRelease, true);
    },
    true,
  );
  wrap.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement;
    if (!el.classList?.contains('cm-cell') || !canType(el)) return;
    const r = +el.dataset.r!;
    const c = +el.dataset.c!;
    wrap._active = { r, c };
    wrap.classList.add('is-active');
    el.classList.add('editing');
    if (pressedCell !== el) showRaw(wrap, el, 'end'); // reached by keyboard
  });
  for (const type of ['beforeinput', 'compositionstart']) {
    wrap.addEventListener(
      type,
      (e) => {
        const el = e.target as HTMLElement;
        if (el.classList?.contains('cm-cell')) showRaw(wrap, el, 'selection');
      },
      true,
    );
  }
  wrap.addEventListener('focusout', (e) => {
    const el = e.target as HTMLElement;
    if (!el.classList?.contains('cm-cell') || !canType(el)) return;
    el.classList.remove('editing');
    const r = +el.dataset.r!;
    const c = +el.dataset.c!;
    const value = el.textContent ?? '';
    const wasRaw = el.dataset.raw === '1';
    if (!wrap.contains(e.relatedTarget as Node)) wrap.classList.remove('is-active');
    commitFrom(view, wrap, el);
    delete el.dataset.raw;
    // Draw the cell again from the file's text (commitCell may have updated it through updateDOM).
    const text = wrap._model.rows[r]?.cells[c]?.text ?? (wasRaw ? escapeCell(value) : '');
    if (document.activeElement !== el && wasRaw) el.innerHTML = cellHtml(text);
  });
  wrap.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    if (!el.classList?.contains('cm-cell') || !canType(el)) return;
    const r = +el.dataset.r!;
    const c = +el.dataset.c!;
    const model = wrap._model;
    const go = (nr: number, nc: number) => {
      e.preventDefault();
      commitFrom(view, wrap, el);
      if (nr >= wrap._model.rows.length) {
        const m = tableToMatrix(wrap._model);
        m.push([]);
        replaceTable(view, wrap, m, [...wrap._model.align], { r: nr, c: nc });
        return;
      }
      focusCell(wrap, nr, nc);
    };
    if (e.key === 'Tab') {
      if (e.shiftKey) {
        if (c > 0) go(r, c - 1);
        else if (r > 0) go(r - 1, model.cols - 1);
        else e.preventDefault();
      } else if (c < model.cols - 1) go(r, c + 1);
      else go(r + 1, 0);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      go(r + 1, c);
    } else if (e.key === 'ArrowDown' && !e.shiftKey) {
      if (r < model.rows.length - 1) go(r + 1, c);
      else {
        e.preventDefault();
        el.blur();
        const { to } = tableRange(view, wrap);
        const pos = Math.min(to + 1, view.state.doc.length);
        if (to >= view.state.doc.length) view.dispatch({ changes: { from: to, insert: '\n' }, selection: { anchor: to + 1 } });
        else view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        view.focus();
      }
    } else if (e.key === 'ArrowUp' && !e.shiftKey) {
      if (r > 0) go(r - 1, c);
      else {
        e.preventDefault();
        el.blur();
        const { from } = tableRange(view, wrap);
        view.dispatch({ selection: { anchor: Math.max(0, from - 1) }, scrollIntoView: true });
        view.focus();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      el.textContent = unescapeCell(model.rows[r]?.cells[c]?.text ?? '');
      el.dataset.raw = '1'; // the cell holds the file's own text again, so nothing is stored and it is redrawn
      el.blur();
      view.focus();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
      // Undo and redo belong to the document, so that one history covers cells and text alike.
      // The cell is stored first (its typing becomes one step), then the step is taken back.
      // Left to the browser, the cell on screen went back while the document kept the typing.
      e.preventDefault();
      const { from } = tableRange(view, wrap);
      commitFrom(view, wrap, el);
      const back = e.key.toLowerCase() === 'z' && !e.shiftKey;
      (back ? undo : redo)(view);
      // The table is drawn again from the document. Stay in the same cell, showing what the document now holds.
      const again =
        (Array.from(view.contentDOM.querySelectorAll('.cm-table-wrap')) as TableDom[]).find((w) => {
          try {
            return view.posAtDOM(w) === from;
          } catch {
            return false;
          }
        }) ?? null;
      const cell = again && cellEl(again, r, c);
      if (again && cell && cell.isContentEditable) {
        cell.textContent = unescapeCell(again._model.rows[r]?.cells[c]?.text ?? '');
        cell.dataset.raw = '1';
        focusCell(again, r, c);
      } else view.focus();
    }
    e.stopPropagation();
  });
  // Keep typed characters, pastes and drops inside the cell.
  for (const type of ['keypress', 'keyup', 'input', 'beforeinput', 'paste', 'cut', 'copy', 'mousedown', 'compositionstart', 'compositionend']) {
    wrap.addEventListener(type, (e) => e.stopPropagation());
  }
}

/**
 * Store the table cell that is being typed in, if there is one. Called before every command
 * (Save, Export, a menu entry): pressing Ctrl+S in a cell used to save the text from before
 * the cell was opened, because the cell is only stored when the cursor leaves it.
 */
export function commitActiveCell() {
  const el = document.activeElement as HTMLElement | null;
  if (!el?.classList?.contains('cm-cell')) return;
  const wrap = el.closest('.cm-table-wrap') as TableDom | null;
  const view = wrap && EditorView.findFromDOM(wrap);
  if (wrap && view && el.isContentEditable) commitFrom(view, wrap, el);
}

export class TableWidget extends WidgetType {
  /**
   * `locked`: the reading view, or a document that cannot be changed. It is part of what makes two
   * tables "the same", so switching between the reading view and the writing view draws the table
   * again. (Without it a table drawn for reading stayed locked after switching back to writing.)
   */
  constructor(
    readonly src: string,
    readonly locked = false,
  ) {
    super();
  }

  eq(other: TableWidget) {
    return other.src === this.src && other.locked === this.locked;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = h('div', { class: 'cm-table-wrap' }) as TableDom;
    wrap._src = this.src;
    const model = parseTable(this.src);
    if (!model) {
      wrap.textContent = this.src;
      return wrap;
    }
    wrap._model = model;
    wrap._locked = this.isLocked(view);
    build(wrap, view, wrap._locked);
    attach(wrap, view);
    if (pendingFocus) {
      const target = pendingFocus;
      pendingFocus = null;
      setTimeout(() => focusCell(wrap, Math.min(target.r, model.rows.length - 1), Math.min(target.c, model.cols - 1)), 0);
    }
    return wrap;
  }

  isLocked(view: EditorView): boolean {
    return this.locked || view.state.facet(previewMode) === 'read' || view.state.readOnly;
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const wrap = dom as TableDom;
    // A table drawn for reading cannot be reused for writing, or the other way round: draw it again.
    if (wrap._locked !== this.isLocked(view)) return false;
    const prev = wrap._model;
    const next = parseTable(this.src);
    if (!prev || !next || next.cols !== prev.cols || next.rows.length !== prev.rows.length) return false;
    if (next.align.some((a, i) => a !== prev.align[i])) return false;
    wrap._src = this.src;
    wrap._model = next;
    const active = document.activeElement;
    // Compare the text first and look a cell up only when its text changed. Looking every cell up
    // (each look-up searches the whole table) made one cell edit in a 3,000-row table take 5 seconds.
    for (let r = 0; r < next.rows.length; r++) {
      for (let c = 0; c < next.cols; c++) {
        const text = next.rows[r].cells[c]?.text ?? '';
        if ((prev.rows[r].cells[c]?.text ?? '') === text) continue;
        const el = cellEl(wrap, r, c);
        if (!el || el === active) continue;
        el.innerHTML = cellHtml(text);
      }
    }
    void view;
    return true;
  }

  get estimatedHeight() {
    return Math.max(2, this.src.split('\n').length - 1) * 38 + 8;
  }

  ignoreEvent() {
    return true;
  }
}

/** Put the keyboard focus into the first (or last) cell of the table widget at `from`. */
export function focusTableAt(view: EditorView, from: number, last = false): boolean {
  for (const el of Array.from(view.contentDOM.querySelectorAll('.cm-table-wrap'))) {
    const wrap = el as TableDom;
    if (!wrap._model) continue;
    if (view.posAtDOM(wrap) === from) {
      const r = last ? wrap._model.rows.length - 1 : 0;
      focusCell(wrap, r, 0);
      return true;
    }
  }
  return false;
}
