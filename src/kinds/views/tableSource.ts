// Where a table's rows come from. Two sources answer the same questions:
//
// - TextTableSource: a table of ordinary size. The text is in the editor; rows are found in it,
//   and every change is made to the text as the smallest change that does what was asked
//   (one cell's characters, one row's line).
// - LargeTableSource: a very large table, read through the large-file core (native/). Changes
//   are kept until saved, then written by copying the file through.
//
// Both also read "JSON lines" files (one JSON object per line) as a table: the columns are the
// keys found in the first lines.

import type { Doc } from '../../app/docs';
import { backend, type LargeRow, type LargeStats } from '../../backend/api';
import { cellValue, columnType, encodeCell, indexRows, rowEnd, sniffDialect, splitLine, type ColumnType, type Dialect } from '../csv';
import {
  editCount, insertRow as largeInsertRow, largeOf, onLargeChange, redoLarge, replaceInserted, replaceRow, runJob, setLargeHeader, toggleDeleteRow, undoLarge,
  type LargeState,
} from '../large';
import { emit, on } from '../../app/bus';
import { undo as cmUndo, redo as cmRedo } from '@codemirror/commands';
import { setTableHeaderChoice, tableHeaderChoice } from '../tablePrefs';

export interface GridRow {
  /** Unique while shown: the row's number in the file, or "new" rows' place. */
  key: string;
  /** The row's number in the file as it is on disk (null for a new row not saved yet). */
  fileRow: number | null;
  cells: string[];
  /** Cells cut for showing (the whole value is fetched when opened). */
  cut: boolean[];
  state: 'normal' | 'edited' | 'deleted' | 'new';
  /** Holds bytes that are not text: shown, not editable. */
  damaged?: boolean;
}

export interface Stats extends Omit<LargeStats, 'column'> {}

export interface RowSource {
  kind: 'csv' | 'jsonl';
  large: boolean;
  /** Column names: the header row, or the keys of JSON lines, or A, B, C… */
  columns(): string[];
  types(): ColumnType[];
  hasHeader(): boolean;
  /** Rows shown now (a filter or sort may hide or order them). */
  count(): number;
  /** All data rows in the file, whatever is shown. */
  total(): number;
  /** Rows [from, from+n) if at hand; null while they are being read. */
  rowsAt(from: number, n: number): (GridRow | null)[];
  /** Make sure rows [from, from+n) are at hand; calls back when they are. */
  ensure(from: number, n: number): void;
  editable(): boolean;
  setCell(at: number, col: number, value: string): Promise<void>;
  /** A new empty row above or below the shown row `at` (at = -1: before the first). */
  insertRow(at: number, below: boolean): Promise<void>;
  deleteRow(at: number): Promise<void>;
  fullCell(at: number, col: number): Promise<string>;
  filter(query: string, column: number, caseSensitive: boolean): Promise<void>;
  sort(column: number, numeric: boolean, descending: boolean): Promise<void>;
  clearView(): Promise<void>;
  viewActive(): boolean;
  stats(column: number): Promise<Stats>;
  undo(): boolean;
  redo(): boolean;
  /** What is going on: rows, size, and any work in progress. */
  status(): { text: string; busy: { label: string; fraction: number } | null };
  /** Places worth marking on the scroll map, as fractions of the shown rows. */
  marks(): { at: number; kind: 'edit' | 'deleted' | 'new' }[];
  onChange(fn: () => void): () => void;
  /** The text changed outside the view (typing in Source, undo, an outside change). */
  refresh(): void;
  dispose(): void;
  /** A place for the trail and pins: where shown row `at` starts in the text, or (very large files) its row in the file. */
  placeOf(at: number): number | null;
  /** The shown row holding a place, or null when it is not shown (a filter hides it). */
  rowOfPlace(place: number): number | null;
  /** A cell exactly as the file has it written (its quotes and escapes), for the value bar. Null while it is being read. */
  rawCell(at: number, col: number): Promise<string | null>;
  /** Whether the person can say if the first row holds the column names (not for JSON lines). */
  canSetHeader(): boolean;
  setHeader(on: boolean): Promise<void>;
}

const MAX_CELL = 400;
const letters = (n: number) => Array.from({ length: n }, (_, i) => colName(i));
function colName(i: number): string {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

// ---------------------------------------------------------------- JSON lines

/** The keys of a JSON object line in order, with where each value is written in the line. */
export function jsonFields(line: string): { key: string; from: number; to: number }[] | null {
  const out: { key: string; from: number; to: number }[] = [];
  let i = 0;
  const n = line.length;
  const ws = () => {
    while (i < n && /\s/.test(line[i])) i++;
  };
  const str = (): string | null => {
    if (line[i] !== '"') return null;
    let j = i + 1;
    while (j < n && line[j] !== '"') j += line[j] === '\\' ? 2 : 1;
    if (j >= n) return null;
    const raw = line.slice(i, j + 1);
    i = j + 1;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };
  const skipValue = (): boolean => {
    ws();
    const c = line[i];
    if (c === '"') return str() !== null;
    if (c === '{' || c === '[') {
      let depth = 0;
      for (; i < n; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (str() === null) return false;
          i--;
        } else if (ch === '{' || ch === '[') depth++;
        else if (ch === '}' || ch === ']') {
          depth--;
          if (depth === 0) {
            i++;
            return true;
          }
        }
      }
      return false;
    }
    const m = /^[^,}\]\s]+/.exec(line.slice(i));
    if (!m) return false;
    i += m[0].length;
    return true;
  };
  ws();
  if (line[i] !== '{') return null;
  i++;
  ws();
  if (line[i] === '}') return out;
  for (;;) {
    ws();
    const key = str();
    if (key === null) return null;
    ws();
    if (line[i] !== ':') return null;
    i++;
    ws();
    const from = i;
    if (!skipValue()) return null;
    out.push({ key, from, to: i });
    ws();
    if (line[i] === ',') {
      i++;
      continue;
    }
    if (line[i] === '}') return out;
    return null;
  }
}

function jsonCell(raw: string): string {
  if (raw.startsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** The text to write for a changed JSON value: kept a number, true/false/null or JSON when it reads as one, else a string. */
function jsonValueText(value: string, wasString: boolean): string {
  if (!wasString) {
    const v = value.trim();
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v) || v === 'true' || v === 'false' || v === 'null') return v;
    if ((v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']'))) {
      try {
        JSON.parse(v);
        return v;
      } catch {
        /* not JSON: a string */
      }
    }
  }
  return JSON.stringify(value);
}

function jsonColumns(lines: string[]): string[] {
  const seen = new Map<string, number>();
  for (const l of lines) for (const f of jsonFields(l) ?? []) if (!seen.has(f.key)) seen.set(f.key, seen.size);
  return [...seen.keys()];
}

function jsonRowCells(line: string, cols: string[]): { cells: string[]; ok: boolean } {
  const fields = jsonFields(line);
  if (!fields) return { cells: cols.length ? [line, ...cols.slice(1).map(() => '')] : [line], ok: false };
  const by = new Map(fields.map((f) => [f.key, f]));
  return { cells: cols.map((c) => (by.has(c) ? jsonCell(line.slice(by.get(c)!.from, by.get(c)!.to)) : '')), ok: true };
}

function setJsonCell(line: string, cols: string[], col: number, value: string): string {
  const fields = jsonFields(line);
  if (!fields) throw new Error('This line is not a JSON object, so its cells cannot be edited one by one. Edit it in the Source view.');
  const key = cols[col];
  const f = fields.find((x) => x.key === key);
  if (f) {
    const was = line.slice(f.from, f.to);
    return line.slice(0, f.from) + jsonValueText(value, was.startsWith('"')) + line.slice(f.to);
  }
  // A key this line does not have: added at its end.
  const close = line.lastIndexOf('}');
  const sep = fields.length ? ', ' : '';
  return line.slice(0, close).replace(/\s*$/, '') + sep + JSON.stringify(key) + ': ' + jsonValueText(value, false) + line.slice(close);
}

// ---------------------------------------------------------------- shared helpers

function compareFor(numeric: boolean, descending: boolean) {
  return (a: string, b: string) => {
    let o: number;
    if (numeric) {
      const x = parseFloat(a.replace(/,/g, ''));
      const y = parseFloat(b.replace(/,/g, ''));
      const xn = isNaN(x);
      const yn = isNaN(y);
      if (xn || yn) return xn && yn ? 0 : xn ? 1 : -1;
      o = x - y;
    } else {
      if (!a || !b) return !a && !b ? 0 : !a ? 1 : -1;
      o = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    }
    return descending ? -o : o;
  };
}

function statsOf(values: string[]): Stats {
  const s: Stats = { rows: values.length, empty: 0, numbers: 0, min: null, max: null, sum: null, shortest: Infinity, longest: 0 };
  for (const v0 of values) {
    const v = v0.trim();
    if (!v) {
      s.empty++;
      continue;
    }
    s.shortest = Math.min(s.shortest, v.length);
    s.longest = Math.max(s.longest, v.length);
    const n = Number(v.replace(/,/g, '').replace(/%$/, ''));
    if (v && !isNaN(n)) {
      s.numbers++;
      s.min = s.min === null || s.min === undefined ? n : Math.min(s.min, n);
      s.max = s.max === null || s.max === undefined ? n : Math.max(s.max, n);
      s.sum = (s.sum ?? 0) + n;
    }
  }
  if (s.shortest === Infinity) s.shortest = 0;
  return s;
}

/** One cell of a row exactly as it is written: with its quotes (CSV) or as its JSON text (JSON lines). */
function rawCellOf(raw: string, col: number, kind: 'csv' | 'jsonl', cols: string[], d: Dialect | null): string {
  if (kind === 'jsonl') {
    const f = (jsonFields(raw) ?? []).find((x) => x.key === cols[col]);
    return f ? raw.slice(f.from, f.to) : '';
  }
  if (!d) return '';
  const spans = splitLine(raw, d);
  return col < spans.length ? raw.slice(spans[col].from, spans[col].to) : '';
}

function emptyRowText(d: Dialect | null, ncols: number, kind: 'csv' | 'jsonl'): string {
  if (kind === 'jsonl') return '{}';
  return Array(Math.max(1, ncols)).fill('').join(d?.delimiter ?? ',');
}

// ---------------------------------------------------------------- ordinary size: the text in the editor

export class TextTableSource implements RowSource {
  large = false;
  private text = '';
  private dialect: Dialect;
  private starts: Float64Array<ArrayBufferLike> = new Float64Array(0);
  private n = 0;
  private cols: string[] = [];
  private colTypes: ColumnType[] = [];
  private view: Int32Array | null = null;
  private cache = new Map<number, GridRow>();
  private listeners = new Set<() => void>();
  private viewQuery: { query: string; column: number; cs: boolean } | null = null;
  private viewSort: { column: number; numeric: boolean; descending: boolean } | null = null;

  constructor(private doc: Doc, public kind: 'csv' | 'jsonl') {
    const ext = (doc.path?.split('.').pop() ?? '').toLowerCase();
    const head = doc.view.state.doc.sliceString(0, Math.min(doc.view.state.doc.length, 256 * 1024));
    this.dialect = kind === 'jsonl' ? { delimiter: '\n', escape: '"', header: false } : sniffDialect(head, ext);
    // What the person said about the first row wins over the guess.
    const said = kind === 'csv' ? tableHeaderChoice(doc.path) : null;
    if (said !== null) this.dialect.header = said;
    this.read();
  }

  canSetHeader() {
    return this.kind === 'csv';
  }
  /** The person says whether the first row holds the column names. Only the view changes. */
  async setHeader(on: boolean) {
    if (this.kind !== 'csv' || this.dialect.header === on) return;
    this.dialect.header = on;
    setTableHeaderChoice(this.doc.path, on);
    this.read();
    if (this.viewQuery || this.viewSort) this.applyView();
    else this.emit();
  }

  private read() {
    this.text = this.doc.view.state.doc.toString();
    if (this.kind === 'jsonl') {
      const starts: number[] = this.text.length ? [0] : [];
      for (let i = this.text.indexOf('\n'); i !== -1 && i + 1 < this.text.length; i = this.text.indexOf('\n', i + 1)) starts.push(i + 1);
      this.starts = Float64Array.from(starts);
      this.n = starts.length;
      this.cols = jsonColumns(Array.from({ length: Math.min(this.n, 500) }, (_, r) => this.line(r))).slice(0, MAX_COLUMNS);
    } else {
      const { starts, count } = indexRows(this.text, this.dialect);
      this.starts = starts;
      this.n = count;
      const header = this.dialect.header && this.n > 0 ? this.cellsOf(0) : null;
      // A file that is not really a table (one endless line full of commas) would make a column
      // for each of them and bring the window to a stop: the table shows the first few thousand.
      const width = Math.min(MAX_COLUMNS, Math.max(header?.length ?? 0, ...Array.from({ length: Math.min(this.n, 50) }, (_, r) => this.cellsOf(r).length)));
      this.cols = header ? [...header.slice(0, MAX_COLUMNS), ...letters(width).slice(header.length)] : letters(width);
    }
    this.cache.clear();
    const sample = Array.from({ length: Math.min(this.dataRows(), 300) }, (_, i) => this.cellsOf(i + this.base()));
    this.colTypes = this.cols.map((_, c) => columnType(sample.map((r) => r[c] ?? '')));
  }

  private base() {
    return this.kind === 'csv' && this.dialect.header ? 1 : 0;
  }
  private dataRows() {
    return Math.max(0, this.n - this.base());
  }
  private line(r: number): string {
    const end = r + 1 < this.n ? this.starts[r + 1] - 1 : this.text.length;
    return this.text.slice(this.starts[r], end).replace(/\r$/, '');
  }
  private rawRow(r: number): string {
    return this.kind === 'jsonl' ? this.line(r) : this.text.slice(this.starts[r], rowEnd(this.text, this.starts, this.n, r));
  }
  private cellsOf(r: number): string[] {
    if (this.kind === 'jsonl') return jsonRowCells(this.line(r), this.cols).cells;
    const raw = this.rawRow(r);
    return splitLine(raw, this.dialect).map((c) => cellValue(raw.slice(c.from, c.to), c.quoted, this.dialect));
  }
  private fileRow(at: number): number {
    return this.view ? this.view[at] : at + this.base();
  }

  columns() {
    return this.cols;
  }
  types() {
    return this.colTypes;
  }
  hasHeader() {
    return this.kind === 'jsonl' || this.dialect.header;
  }
  count() {
    return this.view ? this.view.length : this.dataRows();
  }
  total() {
    return this.dataRows();
  }
  rowsAt(from: number, n: number) {
    const out: GridRow[] = [];
    for (let i = from; i < Math.min(from + n, this.count()); i++) {
      const r = this.fileRow(i);
      let row = this.cache.get(r);
      if (!row) {
        const cells = this.cellsOf(r);
        row = { key: 'r' + r, fileRow: r, cells, cut: cells.map(() => false), state: 'normal' };
        if (this.cache.size > 4000) this.cache.clear();
        this.cache.set(r, row);
      }
      out.push(row);
    }
    return out;
  }
  ensure() {}
  editable() {
    return this.doc.handle.mode !== 'read';
  }
  private change(from: number, to: number, insert: string) {
    this.doc.view.dispatch({ changes: { from, to, insert }, userEvent: 'input.table' });
  }
  async setCell(at: number, col: number, value: string) {
    const r = this.fileRow(at);
    this.setCellOfRow(r, col, value);
  }
  /** Header names are cells of row 0. */
  async renameColumn(col: number, name: string) {
    if (this.kind !== 'csv' || !this.dialect.header) return;
    this.setCellOfRow(0, col, name);
  }
  private setCellOfRow(r: number, col: number, value: string) {
    const from = this.starts[r];
    const raw = this.rawRow(r);
    if (this.kind === 'jsonl') {
      const next = setJsonCell(raw, this.cols, col, value);
      return this.change(from, from + raw.length, next);
    }
    const spans = splitLine(raw, this.dialect);
    if (col < spans.length) {
      const s = spans[col];
      if (cellValue(raw.slice(s.from, s.to), s.quoted, this.dialect) === value) return;
      return this.change(from + s.from, from + s.to, encodeCell(value, s.quoted, this.dialect));
    }
    // A row with fewer cells than the column: the missing ones are added, empty.
    const pad = this.dialect.delimiter.repeat(col - spans.length + 1);
    this.change(from + raw.length, from + raw.length, pad + encodeCell(value, false, this.dialect));
  }
  async insertRow(at: number, below: boolean) {
    const blank = emptyRowText(this.dialect, this.cols.length, this.kind);
    if (this.count() === 0 || at < 0) {
      const pos = this.n > this.base() ? this.starts[this.base()] : this.text.length;
      const needsBreak = pos === this.text.length && this.text.length > 0 && !this.text.endsWith('\n');
      return this.change(pos, pos, (needsBreak ? '\n' : '') + blank + (pos === this.text.length ? '' : '\n'));
    }
    const r = this.fileRow(at);
    if (!below) return this.change(this.starts[r], this.starts[r], blank + '\n');
    const end = r + 1 < this.n ? this.starts[r + 1] : this.text.length;
    if (end === this.text.length && !this.text.endsWith('\n')) return this.change(end, end, '\n' + blank);
    this.change(end, end, blank + '\n');
  }
  async deleteRow(at: number) {
    const r = this.fileRow(at);
    const from = this.starts[r];
    const to = r + 1 < this.n ? this.starts[r + 1] : this.text.length;
    // The last row of a file that ends without a line break: the break before the row goes with
    // it. With a line break at the end, the row's own break goes and the file still ends in one.
    if (r + 1 >= this.n && from > 0 && !this.text.endsWith('\n')) this.change(from - 1, to, '');
    else this.change(from, to, '');
  }
  async fullCell(at: number, col: number) {
    return this.cellsOf(this.fileRow(at))[col] ?? '';
  }
  async rawCell(at: number, col: number) {
    if (at < 0 || at >= this.count()) return null;
    return rawCellOf(this.rawRow(this.fileRow(at)), col, this.kind, this.cols, this.dialect);
  }
  async filter(query: string, column: number, cs: boolean) {
    this.viewQuery = query ? { query, column, cs } : null;
    this.applyView();
  }
  async sort(column: number, numeric: boolean, descending: boolean) {
    this.viewSort = { column, numeric, descending };
    this.applyView();
  }
  async clearView() {
    this.viewQuery = null;
    this.viewSort = null;
    this.applyView();
  }
  viewActive() {
    return !!this.view;
  }
  private applyView() {
    if (!this.viewQuery && !this.viewSort) {
      this.view = null;
      return this.emit();
    }
    let rows: number[] = Array.from({ length: this.dataRows() }, (_, i) => i + this.base());
    if (this.viewQuery) {
      const { query, column, cs } = this.viewQuery;
      const q = cs ? query : query.toLowerCase();
      rows = rows.filter((r) => {
        const cells = this.cellsOf(r);
        const pick = column >= 0 ? [cells[column] ?? ''] : cells;
        return pick.some((c) => (cs ? c : c.toLowerCase()).includes(q));
      });
    }
    if (this.viewSort) {
      const { column, numeric, descending } = this.viewSort;
      const cmp = compareFor(numeric, descending);
      const keyed = rows.map((r) => [this.cellsOf(r)[column] ?? '', r] as const);
      keyed.sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]);
      rows = keyed.map((k) => k[1]);
    }
    this.view = Int32Array.from(rows);
    this.emit();
  }
  async stats(column: number) {
    const values: string[] = [];
    for (let i = 0; i < this.count(); i++) values.push(this.cellsOf(this.fileRow(i))[column] ?? '');
    return statsOf(values);
  }
  undo() {
    return cmUndo(this.doc.view);
  }
  redo() {
    return cmRedo(this.doc.view);
  }
  status() {
    const rows = this.dataRows();
    const shown = this.view ? `${this.view.length.toLocaleString()} of ${rows.toLocaleString()} rows shown` : `${rows.toLocaleString()} row${rows === 1 ? '' : 's'}`;
    return { text: `${shown} · ${this.cols.length} column${this.cols.length === 1 ? '' : 's'}`, busy: null };
  }
  marks() {
    return [];
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }
  refresh() {
    if (this.doc.view.state.doc.length === this.text.length && this.doc.view.state.doc.toString() === this.text) return;
    this.read();
    if (this.viewQuery || this.viewSort) this.applyView();
    else this.emit();
  }
  dispose() {
    this.listeners.clear();
  }
  dialectOf() {
    return this.dialect;
  }
  placeOf(at: number) {
    if (at < 0 || at >= this.count()) return null;
    return this.starts[this.fileRow(at)] ?? null;
  }
  rowOfPlace(pos: number) {
    // The last row starting at or before the place.
    let lo = 0;
    let hi = this.n - 1;
    let r = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.starts[mid] <= pos) {
        r = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    r = Math.max(r, this.base());
    if (this.view) {
      const i = this.view.indexOf(r);
      return i < 0 ? null : i;
    }
    const at = r - this.base();
    return at >= 0 && at < this.count() ? at : null;
  }
}

// ---------------------------------------------------------------- very large: the large-file core

const BLOCK = 120;
const MAX_COLUMNS = 4096;

export class LargeTableSource implements RowSource {
  large = true;
  private st: LargeState;
  private cols: string[] = [];
  private colTypes: ColumnType[] = [];
  private blocks = new Map<string, (GridRow | null)[]>();
  private pending = new Set<string>();
  private listeners = new Set<() => void>();
  private off: () => void;
  private gen = -1;
  private headerRead = false;
  private headerFinal = false;
  private sortedBy: string | null = null;

  constructor(private doc: Doc, public kind: 'csv' | 'jsonl') {
    this.st = largeOf(doc)!;
    const offChange = onLargeChange(doc, () => this.changed());
    // The file was opened again in the core (another program rewrote it, or the first row changed
    // its meaning): nothing read before is true any more.
    const offReload = on('large:reloaded', (d: Doc) => {
      if (d !== doc) return;
      this.blocks.clear();
      this.pending.clear();
      this.sortedBy = null;
      this.headerRead = false;
      this.headerFinal = false;
      this.readHeader();
    });
    this.off = () => {
      offChange();
      offReload();
    };
    this.readHeader();
  }

  canSetHeader() {
    return this.kind === 'csv';
  }
  async setHeader(on: boolean) {
    await setLargeHeader(this.doc, on);
  }

  private async readHeader() {
    const b = backend();
    // Read once the file is fully read too: the first look may come while rows are still being found.
    if (this.st.info.done) this.headerFinal = true;
    const first = await b.largeRows(this.st.id, 0, 400, 200, false).catch(() => [] as LargeRow[]);
    if (!first.length) return;
    if (this.kind === 'jsonl') {
      this.cols = jsonColumns(first.map((r) => r.text ?? ''));
    } else {
      const header = this.st.info.header ? first[0].cells ?? [] : null;
      // A row cut short while being read can look like thousands of cells: tables wider than this are not real.
      const width = Math.min(MAX_COLUMNS, Math.max(header?.length ?? 0, ...first.map((r) => r.cells?.length ?? 0)));
      this.cols = header ? [...header.slice(0, MAX_COLUMNS), ...letters(width).slice(header.length)] : letters(width);
    }
    const sample = first.slice(this.base()).map((r) => this.cellsOfLarge(r).cells);
    this.colTypes = this.cols.map((_, c) => columnType(sample.map((r) => r[c] ?? '')));
    this.headerRead = true;
    this.emit();
  }

  private base() {
    return this.kind === 'csv' && this.st.info.header ? 1 : 0;
  }
  private cellsOfLarge(r: LargeRow): { cells: string[]; cut: boolean[] } {
    if (this.kind === 'jsonl') {
      const { cells } = jsonRowCells(r.text ?? '', this.cols);
      return { cells: cells.map((c) => (c.length > MAX_CELL ? c.slice(0, MAX_CELL) : c)), cut: cells.map((c) => c.length > MAX_CELL || r.rowCut) };
    }
    return { cells: r.cells ?? [], cut: r.cut ?? [] };
  }
  private cellsOfRaw(raw: string): string[] {
    if (this.kind === 'jsonl') return jsonRowCells(raw, this.cols).cells;
    const d = this.st.dialect!;
    return splitLine(raw, d).map((c) => cellValue(raw.slice(c.from, c.to), c.quoted, d));
  }

  /** Shown row `at` → a row of the file, or a new row (after `after`, at `index`). */
  private locate(at: number): { fileRow: number } | { after: number; index: number } {
    if (this.st.info.viewRows !== null && this.st.info.viewRows !== undefined) return { fileRow: -1 - at }; // read through the view
    const base = this.base();
    let shift = 0;
    const anchors = [...this.st.inserted.entries()].filter(([, l]) => l.length).sort((a, b) => a[0] - b[0]);
    for (const [a, list] of anchors) {
      const pos = a - base + 1 + shift; // shown position where the new rows after `a` begin
      if (at < pos) break;
      if (at < pos + list.length) return { after: a, index: at - pos };
      shift += list.length;
    }
    return { fileRow: at - shift + base };
  }

  columns() {
    return this.cols.length ? this.cols : ['…'];
  }
  types() {
    return this.colTypes;
  }
  hasHeader() {
    return this.kind === 'jsonl' || this.st.info.header;
  }
  private inView() {
    return this.st.info.viewRows !== null && this.st.info.viewRows !== undefined;
  }
  count() {
    if (this.inView()) return this.st.info.viewRows!;
    const inserted = [...this.st.inserted.values()].reduce((n, l) => n + l.length, 0);
    return Math.max(0, this.st.info.rows - this.base()) + inserted;
  }
  total() {
    return Math.max(0, this.st.info.rows - this.base());
  }

  private blockKey(inView: boolean, block: number) {
    return `${this.st.info.generation}:${inView ? 'v' + this.sortedBy : 'f'}:${block}`;
  }

  /** Rows of the file (or of the view) [from, from+n), read from the core in blocks. */
  private fetched(inView: boolean, from: number, n: number): (LargeRow | null)[] {
    const out: (LargeRow | null)[] = [];
    for (let i = from; i < from + n; i++) {
      const b = Math.floor(i / BLOCK);
      const block = this.blocks.get(this.blockKey(inView, b)) as unknown as (LargeRow | null)[] | undefined;
      out.push(block?.[i - b * BLOCK] ?? null);
    }
    return out;
  }

  private request(inView: boolean, from: number, n: number) {
    const first = Math.floor(Math.max(0, from) / BLOCK);
    const last = Math.floor(Math.max(0, from + n - 1) / BLOCK);
    for (let b = first; b <= last; b++) {
      const key = this.blockKey(inView, b);
      if (this.blocks.has(key) || this.pending.has(key)) continue;
      this.pending.add(key);
      backend()
        .largeRows(this.st.id, b * BLOCK, BLOCK, this.kind === 'jsonl' ? 20000 : MAX_CELL, inView)
        .then((rows) => {
          this.pending.delete(key);
          if (this.blocks.size > 400) this.blocks.clear();
          // A block that is not full yet (the file is still being read) is asked for again later.
          if (rows.length === BLOCK || this.st.info.done) this.blocks.set(key, rows as any);
          this.emit();
        })
        .catch(() => this.pending.delete(key));
    }
  }

  rowsAt(from: number, n: number): (GridRow | null)[] {
    const out: (GridRow | null)[] = [];
    const count = this.count();
    const inView = this.inView();
    for (let at = from; at < Math.min(from + n, count); at++) {
      if (inView) {
        const r = this.fetched(true, at, 1)[0];
        out.push(r ? this.gridRow(r) : null);
        continue;
      }
      const loc = this.locate(at);
      if ('after' in loc) {
        const text = this.st.inserted.get(loc.after)![loc.index];
        const cells = this.cellsOfRaw(text);
        out.push({ key: `n${loc.after}:${loc.index}`, fileRow: null, cells, cut: cells.map(() => false), state: 'new' });
        continue;
      }
      const r = this.fetched(false, loc.fileRow, 1)[0];
      out.push(r ? this.gridRow(r) : null);
    }
    return out;
  }

  private gridRow(r: LargeRow): GridRow {
    const row = r.row;
    const edited = this.st.replaced.get(row);
    if (edited !== undefined) {
      const cells = this.cellsOfRaw(edited);
      return { key: 'r' + row, fileRow: row, cells, cut: cells.map(() => false), state: this.st.deleted.has(row) ? 'deleted' : 'edited' };
    }
    const { cells, cut } = this.cellsOfLarge(r);
    return { key: 'r' + row, fileRow: row, cells, cut, state: this.st.deleted.has(row) ? 'deleted' : 'normal', damaged: r.damaged || r.rowCut };
  }

  ensure(from: number, n: number) {
    if (this.inView()) return this.request(true, from, n);
    // Shown rows → rows of the file (new rows need nothing).
    let lo = Infinity;
    let hi = -1;
    for (let at = from; at < Math.min(from + n, this.count()); at++) {
      const loc = this.locate(at);
      if ('fileRow' in loc) {
        lo = Math.min(lo, loc.fileRow);
        hi = Math.max(hi, loc.fileRow);
      }
    }
    if (hi >= 0) this.request(false, lo, hi - lo + 1);
  }

  editable() {
    return true;
  }

  private async rawOf(row: number): Promise<string> {
    const edited = this.st.replaced.get(row);
    if (edited !== undefined) return edited;
    return backend().largeRowRaw(this.st.id, row);
  }

  private rowAt(at: number): GridRow | null {
    return this.rowsAt(at, 1)[0] ?? null;
  }

  async setCell(at: number, col: number, value: string) {
    const g = this.rowAt(at);
    if (!g) return;
    if (g.state === 'new') {
      const [after, index] = g.key.slice(1).split(':').map(Number);
      const raw = this.st.inserted.get(after)![index];
      replaceInserted(this.doc, after, index, this.withCell(raw, col, value));
      return;
    }
    const raw = await this.rawOf(g.fileRow!);
    const next = this.withCell(raw, col, value);
    if (next !== raw) replaceRow(this.doc, g.fileRow!, next);
  }

  async renameColumn(col: number, name: string) {
    if (this.kind !== 'csv' || !this.st.info.header) return;
    const raw = await this.rawOf(0);
    replaceRow(this.doc, 0, this.withCell(raw, col, name));
    this.cols[col] = name;
  }

  private withCell(raw: string, col: number, value: string): string {
    if (this.kind === 'jsonl') return setJsonCell(raw, this.cols, col, value);
    const d = this.st.dialect!;
    const spans = splitLine(raw, d);
    if (col < spans.length) {
      const s = spans[col];
      if (cellValue(raw.slice(s.from, s.to), s.quoted, d) === value) return raw;
      return raw.slice(0, s.from) + encodeCell(value, s.quoted, d) + raw.slice(s.to);
    }
    return raw + d.delimiter.repeat(col - spans.length + 1) + encodeCell(value, false, d);
  }

  async insertRow(at: number, below: boolean) {
    if (this.inView()) throw new Error('New rows are added with all rows shown. Clear the filter or the order first.');
    const blank = emptyRowText(this.st.dialect, this.cols.length, this.kind);
    if (at < 0 || this.count() === 0) return largeInsertRow(this.doc, this.base() - 1, blank, 0);
    const loc = this.locate(at);
    if ('after' in loc) return largeInsertRow(this.doc, loc.after, blank, loc.index + (below ? 1 : 0));
    const row = loc.fileRow;
    if (below) return largeInsertRow(this.doc, row, blank, 0);
    // Above row r: after row r - 1 (the header, or "before the first row"), at the end of what is already there.
    largeInsertRow(this.doc, row - 1, blank);
  }

  async deleteRow(at: number) {
    // Where the row is in the file is known without its text. (Looked up through the rows read
    // from the core, a row whose block had not arrived yet, just after a save on a slow machine,
    // was shown as an empty row and "Remove this row" on it did nothing at all.)
    if (!this.inView()) {
      const loc = this.locate(at);
      if ('fileRow' in loc) {
        if (loc.fileRow >= 0 && loc.fileRow < this.st.info.rows) toggleDeleteRow(this.doc, loc.fileRow);
        return;
      }
    }
    const g = this.rowAt(at);
    if (!g) return void emit('toast', 'That row is still being read. Try again in a moment.');
    if (g.state === 'new') {
      const [after, index] = g.key.slice(1).split(':').map(Number);
      const list = this.st.inserted.get(after)!;
      list.splice(index, 1);
      if (!list.length) this.st.inserted.delete(after);
      this.doc.dirty = editCount(this.st) > 0;
      this.emit();
      return;
    }
    toggleDeleteRow(this.doc, g.fileRow!);
  }

  async rawCell(at: number, col: number) {
    const g = this.rowAt(at);
    if (!g) return null;
    let raw: string;
    if (g.state === 'new') {
      const [after, index] = g.key.slice(1).split(':').map(Number);
      raw = this.st.inserted.get(after)?.[index] ?? '';
    } else raw = await this.rawOf(g.fileRow!);
    return rawCellOf(raw, col, this.kind, this.cols, this.st.dialect);
  }

  async fullCell(at: number, col: number) {
    const g = this.rowAt(at);
    if (!g) return '';
    if (g.state === 'new' || g.state === 'edited') return g.cells[col] ?? '';
    if (this.kind === 'jsonl') return jsonRowCells(await backend().largeCell(this.st.id, g.fileRow!, 0), this.cols).cells[col] ?? '';
    return backend().largeCell(this.st.id, g.fileRow!, col);
  }

  async filter(query: string, column: number, cs: boolean) {
    if (!query) return this.clearView();
    const col = this.kind === 'jsonl' ? -1 : column;
    this.sortedBy = `f:${query}:${column}`;
    await runJob(this.doc, () => backend().largeFilter(this.st.id, query, col, cs));
    this.blocks.clear();
    this.emit();
  }
  async sort(column: number, numeric: boolean, descending: boolean) {
    if (this.kind === 'jsonl') throw new Error('JSON lines this large are not sorted yet; filtering works.');
    this.sortedBy = `s:${column}:${numeric}:${descending}:${this.sortedBy ?? ''}`;
    await runJob(this.doc, () => backend().largeSort(this.st.id, column, numeric, descending));
    this.blocks.clear();
    this.emit();
  }
  async clearView() {
    this.sortedBy = null;
    await backend().largeClearView(this.st.id);
    this.st.info = await backend().largeInfo(this.st.id);
    this.blocks.clear();
    this.emit();
  }
  viewActive() {
    return this.inView();
  }
  async stats(column: number): Promise<Stats> {
    if (this.kind === 'jsonl') throw new Error('A summary of very large JSON lines is not available yet.');
    const j = await runJob(this.doc, () => backend().largeStats(this.st.id, column));
    return j.stats!;
  }
  undo() {
    return undoLarge(this.doc);
  }
  redo() {
    return redoLarge(this.doc);
  }
  status() {
    const info = this.st.info;
    const gb = info.size / 1073741824;
    const size = gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(info.size / 1048576)} MB`;
    const rows = this.total();
    let text = this.inView() ? `${(info.viewRows ?? 0).toLocaleString()} of ${rows.toLocaleString()} rows shown` : `${rows.toLocaleString()} rows`;
    text += ` · ${size}`;
    const edits = editCount(this.st);
    if (edits) text += ` · ${edits} unsaved change${edits === 1 ? '' : 's'} (Ctrl+S)`;
    let busy: { label: string; fraction: number } | null = null;
    if (!info.done) busy = { label: `Reading the file… ${Math.floor((info.indexed / Math.max(1, info.size)) * 100)}%`, fraction: info.indexed / Math.max(1, info.size) };
    else if (this.st.job?.running) {
      const what = { filter: 'Filtering', sort: 'Sorting', stats: 'Counting', save: 'Saving' }[this.st.job.name] ?? 'Working';
      busy = { label: `${what}… ${Math.floor(this.st.job.progress * 100)}%`, fraction: this.st.job.progress };
    }
    return { text, busy };
  }
  marks() {
    if (this.inView()) return [];
    const n = Math.max(1, this.count());
    const out: { at: number; kind: 'edit' | 'deleted' | 'new' }[] = [];
    const base = this.base();
    for (const r of this.st.replaced.keys()) out.push({ at: (r - base) / n, kind: 'edit' });
    for (const r of this.st.deleted) out.push({ at: (r - base) / n, kind: 'deleted' });
    for (const a of this.st.inserted.keys()) out.push({ at: Math.max(0, a - base + 1) / n, kind: 'new' });
    return out.slice(0, 2000);
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }
  private changed() {
    if (this.st.info.generation !== this.gen) {
      this.gen = this.st.info.generation;
      this.blocks.clear();
      if (!this.headerRead || this.cols.length === 0) this.readHeader();
    }
    if (!this.st.info.done) {
      // Blocks near the end may still be filling.
      for (const k of [...this.blocks.keys()]) if ((this.blocks.get(k)?.length ?? 0) < BLOCK) this.blocks.delete(k);
    }
    if ((!this.headerRead && this.st.info.rows > 0) || (this.st.info.done && !this.headerFinal)) this.readHeader();
    this.emit();
  }
  refresh() {
    this.emit();
  }
  dispose() {
    this.off();
    this.listeners.clear();
  }
  placeOf(at: number) {
    if (at < 0 || at >= this.count()) return null;
    if (this.inView()) return this.rowsAt(at, 1)[0]?.fileRow ?? null;
    const loc = this.locate(at);
    return 'fileRow' in loc ? loc.fileRow : loc.after;
  }
  rowOfPlace(row: number) {
    // While a filter or a sort is shown, rows are not where the file has them.
    if (this.inView()) return null;
    let shift = 0;
    for (const [a, list] of this.st.inserted) if (a < row) shift += list.length;
    const at = row - this.base() + shift;
    return at >= 0 && at < this.count() ? at : null;
  }
}
