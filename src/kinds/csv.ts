// Reading and writing delimited tables (CSV, TSV and their relatives) without ever changing a
// byte that was not edited. The same rules are written in Rust for very large files
// (native/src/table.rs); the two must agree, and scripts/probes check that they do.
//
// A "dialect" is how one particular file is written: its separator, and how a quote inside a
// quoted cell is written (doubled, as the CSV standard says, or with a backslash, as PostgreSQL
// and many exports do). It is worked out from the file itself, never assumed.

export interface Dialect {
  delimiter: string;
  /** How a quote is written inside a quoted cell: '"' doubled ("") or '\\' (\"). */
  escape: '"' | '\\';
  /** The first row names the columns. */
  header: boolean;
}

export interface CellSpan {
  /** Where the cell's text starts and ends in the row, quotes included. */
  from: number;
  to: number;
  quoted: boolean;
}

const Q = 34; // "
const BS = 92; // \
const NL = 10;
const CR = 13;

/** Cells of one line (or one row) of text, by position. Used for colouring and for reading a row. */
export function splitLine(text: string, d: Dialect): CellSpan[] {
  const out: CellSpan[] = [];
  const delim = d.delimiter.charCodeAt(0);
  const n = text.length;
  let i = 0;
  for (;;) {
    const from = i;
    let quoted = false;
    if (i < n && text.charCodeAt(i) === Q) {
      quoted = true;
      i++;
      while (i < n) {
        const c = text.charCodeAt(i);
        if (d.escape === '\\' && c === BS) i += 2;
        else if (c === Q) {
          if (d.escape === '"' && text.charCodeAt(i + 1) === Q) i += 2;
          else {
            i++;
            break;
          }
        } else i++;
      }
    }
    while (i < n && text.charCodeAt(i) !== delim) i++;
    out.push({ from, to: Math.min(i, n), quoted });
    if (i >= n) break;
    i++; // past the separator
    if (i === n) {
      out.push({ from: n, to: n, quoted: false });
      break;
    }
  }
  return out;
}

/** The value a cell holds: quotes taken off and escaped quotes turned back into quotes. */
export function cellValue(raw: string, quoted: boolean, d: Dialect): string {
  if (!quoted) return raw;
  let body = raw.length >= 2 && raw.endsWith('"') ? raw.slice(1, -1) : raw.slice(1);
  // Text after the closing quote (lenient files): keep it.
  const close = closingQuote(raw, d);
  if (close > 0 && close < raw.length - 1) body = raw.slice(1, close) + raw.slice(close + 1);
  return d.escape === '\\' ? body.replace(/\\(.)/gs, '$1') : body.replace(/""/g, '"');
}

function closingQuote(raw: string, d: Dialect): number {
  for (let i = 1; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (d.escape === '\\' && c === BS) i++;
    else if (c === Q) {
      if (d.escape === '"' && raw.charCodeAt(i + 1) === Q) i++;
      else return i;
    }
  }
  return -1;
}

/**
 * The text to write for a cell that was changed. A cell that was quoted stays quoted; a cell that
 * was not stays as it was unless the new value needs quotes (it holds the separator, a quote or a
 * line break).
 */
export function encodeCell(value: string, wasQuoted: boolean, d: Dialect): string {
  const needs = value.includes(d.delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r') || (d.escape === '\\' && value.includes('\\') && wasQuoted);
  if (!wasQuoted && !needs) return value;
  const body = d.escape === '\\' ? value.replace(/[\\"]/g, (m) => '\\' + m) : value.replace(/"/g, '""');
  return '"' + body + '"';
}

/**
 * Where each row starts, for the whole text. A line break inside a quoted cell does not end a row.
 * Returns the row starts and where the last row ends (without its line break).
 */
export function indexRows(text: string, d: Dialect): { starts: Float64Array; count: number } {
  const delim = d.delimiter.charCodeAt(0);
  let starts = new Float64Array(1024);
  let count = 0;
  const n = text.length;
  if (n === 0) return { starts, count: 0 };
  starts[count++] = 0;
  let atFieldStart = true;
  let inQuote = false;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (inQuote) {
      if (d.escape === '\\' && c === BS) i++;
      else if (c === Q) {
        if (d.escape === '"' && text.charCodeAt(i + 1) === Q) i++;
        else inQuote = false;
      }
      continue;
    }
    if (c === Q && atFieldStart) {
      inQuote = true;
      atFieldStart = false;
    } else if (c === delim) atFieldStart = true;
    else if (c === NL) {
      if (i + 1 < n) {
        if (count === starts.length) {
          const grown = new Float64Array(starts.length * 2);
          grown.set(starts);
          starts = grown;
        }
        starts[count++] = i + 1;
      }
      atFieldStart = true;
    } else atFieldStart = false;
  }
  return { starts, count };
}

/** The end of row `r` without its line break. */
export function rowEnd(text: string, starts: Float64Array, count: number, r: number): number {
  let end = r + 1 < count ? starts[r + 1] : text.length;
  if (end > starts[r] && text.charCodeAt(end - 1) === NL) end--;
  if (end > starts[r] && text.charCodeAt(end - 1) === CR) end--;
  return end;
}

/** Work out a file's dialect from its first part. `ext` gives a hint: .tsv is tab-separated. */
export function sniffDialect(sample: string, ext: string | null): Dialect {
  const candidates = ext === 'tsv' || ext === 'tab' ? ['\t'] : ext === 'psv' ? ['|'] : [',', '\t', ';', '|'];
  let best: { d: Dialect; score: number } = { d: { delimiter: candidates[0], escape: '"', header: true }, score: -1 };
  // Look at whole rows only: cut the sample at its last line break.
  const cut = sample.lastIndexOf('\n');
  const text = cut > 0 ? sample.slice(0, cut + 1) : sample;
  for (const delimiter of candidates) {
    for (const escape of ['"', '\\'] as const) {
      const d: Dialect = { delimiter, escape, header: true };
      const { starts, count } = indexRows(text, d);
      const rows = Math.min(count, 200);
      if (!rows) continue;
      const counts = new Map<number, number>();
      for (let r = 0; r < rows; r++) {
        const n = splitLine(text.slice(starts[r], rowEnd(text, starts, count, r)), d).length;
        counts.set(n, (counts.get(n) ?? 0) + 1);
      }
      let mode = 1;
      let modeRows = 0;
      for (const [n, k] of counts) if (k > modeRows || (k === modeRows && n > mode)) [mode, modeRows] = [n, k];
      if (mode < 2) continue;
      // Rows that agree on the number of cells, a little extra for more columns; doubled quotes win a tie.
      const score = modeRows / rows + Math.min(mode, 50) / 1000 + (escape === '"' ? 0.0001 : 0);
      if (score > best.score) best = { d, score };
    }
  }
  best.d.header = looksLikeHeader(text, best.d);
  return best.d;
}

/** The first row is a header when none of its cells is a number while the rows below have numbers. */
function looksLikeHeader(text: string, d: Dialect): boolean {
  const { starts, count } = indexRows(text, d);
  if (count < 2) return true;
  const cells = (r: number) => splitLine(text.slice(starts[r], rowEnd(text, starts, count, r)), d).map((c) => cellValue(text.slice(starts[r] + c.from, starts[r] + c.to), c.quoted, d).trim());
  const first = cells(0);
  // A name or two left empty is common (the row-number column written by pandas, R and many
  // exports starts the header with nothing). Mostly empty cells are a row of data with gaps.
  const empty = first.filter((v) => v === '').length;
  if (empty === first.length || empty * 2 > first.length) return false;
  const num = (v: string) => v !== '' && !isNaN(Number(v.replace(/,/g, '')));
  if (first.some(num)) return false;
  return true;
}

/** The kind of values a column holds, from a sample. */
export type ColumnType = 'number' | 'date' | 'bool' | 'text' | 'empty';

export function columnType(values: string[]): ColumnType {
  let num = 0;
  let date = 0;
  let bool = 0;
  let filled = 0;
  for (const v0 of values) {
    const v = v0.trim();
    if (!v) continue;
    filled++;
    if (/^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?([eE][-+]?\d+)?%?$/.test(v)) num++;
    else if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?/.test(v) || /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(v)) date++;
    else if (/^(true|false|yes|no|t|f|y|n)$/i.test(v)) bool++;
  }
  if (!filled) return 'empty';
  if (num / filled > 0.9) return 'number';
  if (date / filled > 0.9) return 'date';
  if (bool / filled > 0.9) return 'bool';
  return 'text';
}
