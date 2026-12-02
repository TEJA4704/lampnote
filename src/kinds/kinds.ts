// What kind of text file a document is, and how it is shown.
//
// Lampnote opens text files only. Each kind decides three things: the view buttons in the
// title bar, how the source is coloured, and which "rich" view (a table, a tree, a log) is drawn
// in place of the plain text. The text itself is always the truth: every rich view reads it
// and changes it through the same editor, so saving, versions, notes and undo work the same
// for every kind.

import type { PreviewMode } from '../editor/context';

export type KindId = 'markdown' | 'text' | 'table' | 'json' | 'jsonl' | 'settings' | 'xml' | 'svg' | 'html' | 'log' | 'diff' | 'code' | ReaderKindId;

/** Kinds that are only read: PDFs, books, comics, pictures. They have no text and no way to be saved. */
export type ReaderKindId = 'pdf' | 'book' | 'comic' | 'picture';

export interface Kind {
  id: KindId;
  /** In plain words, for the status bar: "CSV table", "JSON data". */
  name: string;
  /** The view buttons: which mode, its label, its tooltip. One button means there is nothing to switch. */
  views: [PreviewMode, string, string][];
  /** How it opens. */
  defaultMode: PreviewMode;
  /** Read in the reading font with wrapped lines (prose), or in the fixed-width font (data and code). */
  prose: boolean;
  /** A file of this kind beyond the size limit can still be opened, through the large-file index. */
  large: 'table' | 'lines' | null;
  /** The settings family is one kind with several syntaxes. */
  syntax?: 'yaml' | 'toml' | 'ini' | 'properties' | 'env';
  /** Only read (a PDF, a book, a comic, a picture): read as bytes, shown by its view, never saved. */
  reader?: boolean;
}

const SOURCE: [PreviewMode, string, string] = ['source', 'Source', 'The file as it is, character for character (Ctrl+/)'];

export const KINDS: Record<KindId, Kind> = {
  markdown: {
    id: 'markdown',
    name: 'Markdown',
    views: [
      ['live', 'Write', 'Write with live preview'],
      ['read', 'Read', 'Reading view (Alt+R)'],
      ['source', 'Source', 'Plain Markdown source (Ctrl+/)'],
    ],
    defaultMode: 'live',
    prose: true,
    large: 'lines',
  },
  text: { id: 'text', name: 'Plain text', views: [['source', 'Text', 'Plain text']], defaultMode: 'source', prose: true, large: 'lines' },
  table: { id: 'table', name: 'Table', views: [['live', 'Table', 'The rows and columns as a table'], SOURCE], defaultMode: 'live', prose: false, large: 'table' },
  json: { id: 'json', name: 'JSON data', views: [['live', 'Tree', 'The data as a tree you can fold'], SOURCE], defaultMode: 'live', prose: false, large: 'lines' },
  jsonl: { id: 'jsonl', name: 'JSON lines', views: [['live', 'Table', 'One row per line'], SOURCE], defaultMode: 'live', prose: false, large: 'table' },
  settings: { id: 'settings', name: 'Settings', views: [['live', 'Sheet', 'Sections and settings, with their comments'], SOURCE], defaultMode: 'live', prose: false, large: 'lines' },
  xml: { id: 'xml', name: 'XML', views: [['live', 'Tree', 'The elements as a tree you can fold'], SOURCE], defaultMode: 'live', prose: false, large: 'lines' },
  svg: { id: 'svg', name: 'SVG picture', views: [['live', 'Picture', 'The picture, drawn safely'], SOURCE], defaultMode: 'live', prose: false, large: null },
  html: { id: 'html', name: 'Web page', views: [['live', 'Page', 'The page, drawn safely: nothing in it runs'], SOURCE], defaultMode: 'live', prose: false, large: 'lines' },
  log: { id: 'log', name: 'Log', views: [['live', 'Log', 'Levels in colour, times in their own column'], ['source', 'Text', 'The file as it is']], defaultMode: 'live', prose: false, large: 'lines' },
  diff: { id: 'diff', name: 'Changes', views: [['live', 'Changes', 'Old and new side by side'], SOURCE], defaultMode: 'live', prose: false, large: 'lines' },
  code: { id: 'code', name: 'Code', views: [['source', 'Code', 'The code, coloured']], defaultMode: 'source', prose: false, large: 'lines' },
  pdf: { id: 'pdf', name: 'PDF', views: [['live', 'Pages', 'The pages, as they are printed']], defaultMode: 'live', prose: false, large: null, reader: true },
  book: { id: 'book', name: 'Book', views: [['live', 'Book', 'The book, in the theme you read in']], defaultMode: 'live', prose: false, large: null, reader: true },
  comic: { id: 'comic', name: 'Comic', views: [['live', 'Pages', 'The pictures, page by page']], defaultMode: 'live', prose: false, large: null, reader: true },
  picture: { id: 'picture', name: 'Picture', views: [['live', 'Picture', 'The picture']], defaultMode: 'live', prose: false, large: null, reader: true },
};

/** True for a document that is only read (a PDF, a book, a comic, a picture). */
export function isReader(doc: { kind: Kind } | null | undefined): boolean {
  return !!doc?.kind.reader;
}

// The endings and names are kept in one file the desktop shell reads too (electron/text-kinds.json).
import table from '../../electron/text-kinds.json';

const BY_EXT: Record<string, KindId> = {};
for (const [kind, exts] of Object.entries(table.endings)) for (const e of exts.split(' ')) BY_EXT[e] = kind as KindId;
const BY_NAME = table.names as Record<string, KindId>;
const READER_EXT: Record<string, ReaderKindId> = {};
for (const [kind, exts] of Object.entries(table.readers)) if (kind !== '_') for (const e of exts.split(' ')) READER_EXT[e] = kind as ReaderKindId;

/** The reading kind a file's name says it is (pdf, book, comic, picture), or null. */
export function readerKindOf(path: string): ReaderKindId | null {
  const name = nameOf(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? (READER_EXT[name.slice(dot + 1)] ?? null) : null;
}

/** Endings of the files that are only read. */
export function readerEndings(): string[] {
  return Object.keys(READER_EXT);
}

/** Anything Lampnote opens: a text file, or a PDF, a book, a comic or a picture to read. */
export function isOpenable(path: string): boolean {
  return kindFromName(path) !== null;
}

function nameOf(path: string): string {
  return (path.split(/[\\/]/).pop() ?? path).toLowerCase();
}

/** The kind a file's name says it is, or null when the name says nothing. */
export function kindFromName(path: string): KindId | null {
  const name = nameOf(path);
  if (BY_NAME[name]) return BY_NAME[name];
  if (/^\.env(\.|$)/.test(name)) return 'settings';
  // Numbered and dated logs: app.log.1, app.log.2026-12-01, server.log.gz is not text.
  if (/\.log(\.\d+|\.\d{4}-\d{2}-\d{2})?$/.test(name)) return 'log';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return BY_NAME[name.replace(/\..*$/, '')] ?? null;
  const ext = name.slice(dot + 1);
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (READER_EXT[ext]) return READER_EXT[ext];
  // "CMakeLists.txt" is code, "notes.txt" is text: decided above by the ending; a few names refine it.
  return null;
}

/** Endings Lampnote opens as text. Used by the Open dialog, the file tree and the watcher. */
export function textEndings(): string[] {
  return Object.keys(BY_EXT);
}

export function isTextFile(path: string): boolean {
  const k = kindFromName(path);
  return k !== null && !KINDS[k].reader;
}

export function syntaxOf(path: string): Kind['syntax'] {
  const name = nameOf(path);
  if (/^\.env(\.|$)/.test(name) || name.endsWith('.env')) return 'env';
  const ext = name.slice(name.lastIndexOf('.') + 1);
  if (ext === 'yaml' || ext === 'yml') return 'yaml';
  if (ext === 'toml') return 'toml';
  if (ext === 'properties') return 'properties';
  return 'ini';
}

/**
 * The kind of a file, from its name and, when the name says nothing (no ending, an unknown
 * ending), from a look at its text. Returns null for a file that is not text at all.
 */
export function kindOf(path: string | null, text: string): Kind | null {
  const byName = path ? kindFromName(path) : 'markdown';
  if (byName && KINDS[byName].reader) return KINDS[byName];
  if (byName) {
    // A name can lie: a picture renamed "data.json", a program's own format called ".csv". Text
    // has no NUL characters; a file that has them is not shown as a table or a tree of rubbish
    // but as plain text, byte for byte (so a damaged file can still be looked at and mended).
    // Markdown stays Markdown: a note with a stray byte in it is still a note.
    if (byName !== 'markdown' && byName !== 'text' && notText(text)) return KINDS.text;
    const k = KINDS[byName];
    return byName === 'settings' ? { ...k, syntax: syntaxOf(path!) } : k;
  }
  if (!looksLikeText(text)) return null;
  const head = text.slice(0, 4000);
  if (/^\s*[{[]/.test(head) && /[}\]]\s*$/.test(text.slice(-200))) return KINDS.json;
  if (/^\s*<\?xml|^\s*<[a-zA-Z][\w:-]*[\s>]/.test(head)) return /^\s*<!doctype html|<html[\s>]/i.test(head) ? KINDS.html : KINDS.xml;
  if (looksLikeLog(head)) return KINDS.log;
  if (/^(diff --git|--- \S|Index: )/m.test(head) && /^@@ /m.test(head)) return KINDS.diff;
  return KINDS.text;
}

/** The kinds a file can be shown as ("Show as…"), in the order the menu lists them. */
export const SHOW_AS: KindId[] = ['markdown', 'text', 'code', 'table', 'jsonl', 'json', 'settings', 'xml', 'html', 'svg', 'log', 'diff'];

/** A kind by its id; the settings kind takes its syntax from the file's name. */
export function kindById(id: KindId, path: string | null): Kind {
  const k = KINDS[id];
  return id === 'settings' ? { ...k, syntax: path ? syntaxOf(path) : 'ini' } : k;
}

/** True for text that holds NUL characters near its start: no kind of text file has them. */
export function notText(text: string): boolean {
  return text.slice(0, 8000).includes('\u0000');
}

/** Text has no NUL characters and few control characters. */
export function looksLikeText(text: string): boolean {
  const head = text.slice(0, 8000);
  if (head.includes('\u0000')) return false;
  let odd = 0;
  for (let i = 0; i < head.length; i++) {
    const c = head.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27) odd++;
  }
  return odd <= head.length / 200;
}

/** Most lines start with a date or a time, or carry a level such as INFO or ERROR. */
export function looksLikeLog(head: string): boolean {
  // Colour codes from a terminal are looked past (see stripAnsi in views/logView.ts).
  const lines = head.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').split('\n').filter((l) => l.trim()).slice(0, 30);
  if (lines.length < 3) return false;
  const stamped = lines.filter((l) => LOG_TIME.test(l) || LOG_LEVEL.test(l)).length;
  return stamped / lines.length >= 0.6;
}

export const LOG_TIME = /^\[?(\d{4}[-/.]\d{2}[-/.]\d{2}[T _]\d{1,2}:\d{2}(:\d{2})?([.,]\d+)?(Z|[+-]\d{2}:?\d{2})?|\d{1,2}:\d{2}:\d{2}([.,]\d+)?|[A-Z][a-z]{2} +\d{1,2} \d{2}:\d{2}:\d{2}|\d{10}(\.\d+)?)\]?/;
export const LOG_LEVEL = /\b(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|ERR|FATAL|CRITICAL|CRIT|SEVERE|ALERT|EMERG)\b/;

/** The label shown on a mode button, or a sensible one for a mode the kind does not list. */
export function viewLabel(kind: Kind, mode: PreviewMode): string {
  return kind.views.find((v) => v[0] === mode)?.[1] ?? mode;
}

/** The mode a kind should be shown in, given the mode asked for (a kind without a reading view reads in its first view). */
export function modeFor(kind: Kind, wanted: PreviewMode): PreviewMode {
  if (kind.views.some((v) => v[0] === wanted)) return wanted;
  if (wanted === 'read' && kind.views.some((v) => v[0] === 'live')) return 'live';
  return kind.views[0][0];
}

/** True when the kind is shown by a rich view (a table, a tree…) in this mode, not by the plain text editor. */
export function richIn(kind: Kind, mode: PreviewMode): boolean {
  if (kind.reader) return true;
  return kind.id !== 'markdown' && mode !== 'source' && kind.views.some((v) => v[0] === mode);
}
