// A document as Markdown, for everything that is exported, printed or copied as formatted text.
// Markdown is itself. A table becomes a table. Any other kind (JSON, a log, settings, code,
// plain text) becomes a listing of its text, letter for letter.
//
// Without this, "Export as PDF" read a CSV or a log as if it were Markdown: its lines ran
// together into paragraphs, and every * and _ in it turned into formatting.

import type { Doc } from '../app/docs';
import { cellValue, indexRows, rowEnd, sniffDialect, splitLine } from './csv';
import { tableHeaderChoice } from './tablePrefs';

const MAX_ROWS = 3000;
const MAX_COLS = 60;

const LANG: Record<string, string> = { json: 'json', jsonl: 'json', xml: 'xml', svg: 'xml', html: 'html', diff: 'diff', log: '', text: '' };

function listing(text: string, lang: string): string {
  let fence = '```';
  while (text.includes(fence)) fence += '`';
  return `${fence}${lang}\n${text.replace(/\n$/, '')}\n${fence}\n`;
}

/** A cell's text made safe inside a Markdown table: nothing in it is formatting, and it stays on one line. */
function cell(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/([\\`*_{}[\]#|~$])/g, '\\$1')
    .replace(/\r?\n/g, '<br>')
    .trim();
}

function tableMarkdown(doc: Doc, text: string): string | null {
  const ext = (doc.path?.split('.').pop() ?? '').toLowerCase();
  const d = sniffDialect(text.slice(0, 256 * 1024), ext);
  const said = tableHeaderChoice(doc.path);
  if (said !== null) d.header = said;
  const { starts, count } = indexRows(text, d);
  if (!count || count > MAX_ROWS + 1) return null;
  const rows: string[][] = [];
  for (let r = 0; r < count; r++) {
    const raw = text.slice(starts[r], rowEnd(text, starts, count, r));
    rows.push(splitLine(raw, d).map((c) => cellValue(raw.slice(c.from, c.to), c.quoted, d)));
  }
  const width = Math.max(...rows.map((r) => r.length));
  if (width > MAX_COLS) return null;
  const letters = (i: number) => {
    let s = '';
    for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
    return s;
  };
  const head = d.header ? rows.shift()! : Array.from({ length: width }, (_, i) => letters(i));
  const line = (r: string[]) => '| ' + Array.from({ length: width }, (_, i) => cell(r[i] ?? '') || ' ').join(' | ') + ' |';
  return [line(head), '|' + ' --- |'.repeat(width), ...rows.map(line)].join('\n') + '\n';
}

export function asMarkdown(doc: Doc, text: string): string {
  const k = doc.kind;
  if (k.id === 'markdown') return text;
  if (k.id === 'table') {
    const t = tableMarkdown(doc, text);
    if (t) return t;
  }
  const lang = k.id === 'settings' ? (k.syntax === 'yaml' ? 'yaml' : k.syntax === 'toml' ? 'toml' : 'ini') : k.id === 'code' ? (doc.path?.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9+#-]/g, '') : (LANG[k.id] ?? '');
  return listing(text, lang);
}
