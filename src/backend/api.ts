// The one doorway between the editor and the computer. The desktop shell
// (Electron) and the in-browser test folder both implement this interface.

export interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  children?: TreeNode[];
}

export interface FileStat {
  path: string;
  mtime: number;
  size: number;
}

export interface LoadedFile {
  /** Decoded text with its original line endings. */
  text: string;
  bom: boolean;
  encoding: 'utf8' | 'utf16le' | 'utf16be' | 'latin1';
  mtime: number;
  size: number;
}

export interface WriteOptions {
  bom?: boolean;
  encoding?: LoadedFile['encoding'];
  /** The file time last seen. When given (and not 0), the write is refused if the file on disk has another time. */
  ifMtime?: number;
}

export interface HistoryEntry {
  id: string;
  path: string;
  time: number;
  reason: string;
  size: number;
  hash: string;
}

export interface FsEvent {
  type: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir';
  path: string;
}

export interface GitInfo {
  repo: string | null;
  branch?: string;
  tracked?: boolean;
  dirty?: boolean;
  remote?: string;
}

export interface GitFile {
  path: string;
  index: string;
  working: string;
}

export interface GitLogEntry {
  hash: string;
  date: string;
  message: string;
  author: string;
}

/** An AI service a key can be saved for. `free`: true = has a free tier, false = paid per use, null = depends. */
export interface AiProviderInfo {
  id: string;
  name: string;
  free: boolean | null;
  note: string;
  keyUrl: string;
  hasKey: boolean;
}

export interface AiRequest {
  id: string;
  /** "ollama", "anthropic", or the id of one of the services in electron/ai-compat.cjs. */
  provider: string;
  model: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  maxTokens?: number;
}

export interface Initial {
  settings: Record<string, any>;
  session: { folder: string | null; files: string[]; active: string | null };
  cliFiles: string[];
  platform: string;
  version: string;
  pandoc: boolean;
  git: boolean;
  hasAnthropicKey: boolean;
  safeMode?: boolean;
}

/** How a very large table is written (worked out by src/kinds/csv.ts from its first part). */
export interface LargeOpenOptions {
  kind: 'table' | 'lines';
  delimiter?: string;
  escape?: '"' | '\\';
  header?: boolean;
}

export interface LargeInfo {
  size: number;
  mtime: number;
  rows: number;
  indexed: number;
  done: boolean;
  error?: string | null;
  latin1: boolean;
  bom: boolean;
  crlf: boolean;
  header: boolean;
  generation: number;
  viewRows?: number | null;
}

export interface LargeRow {
  row: number;
  text?: string | null;
  cells?: string[] | null;
  cut?: boolean[] | null;
  rowCut: boolean;
  damaged: boolean;
  bytes: number;
}

export interface LargeStats {
  column: number;
  rows: number;
  empty: number;
  numbers: number;
  min?: number | null;
  max?: number | null;
  sum?: number | null;
  shortest: number;
  longest: number;
}

export interface LargeJob {
  name: string;
  running: boolean;
  progress: number;
  error?: string | null;
  viewRows?: number | null;
  stats?: LargeStats | null;
  savedMtime?: number | null;
  savedSize?: number | null;
}

export interface LargeEdit {
  row: number;
  op: 'replace' | 'delete' | 'insert';
  text?: string;
}

export interface Backend {
  kind: 'electron' | 'web';

  init(): Promise<Initial>;
  saveSettings(settings: Record<string, any>): Promise<void>;
  saveSession(session: Initial['session']): Promise<void>;

  pickFolder(): Promise<string | null>;
  pickFiles(): Promise<string[] | null>;
  pickSave(defaultPath: string, filters: { name: string; extensions: string[] }[]): Promise<string | null>;

  readTree(root: string): Promise<TreeNode>;
  listFiles(root: string): Promise<{ md: FileStat[]; assets: FileStat[] }>;
  readText(path: string): Promise<LoadedFile>;
  readTexts(paths: string[]): Promise<{ path: string; text: string }[]>;
  /** With `ifMtime`, the write is refused ("ECHANGED") when the file on disk is not the one last seen. */
  writeText(path: string, text: string, opts?: WriteOptions): Promise<{ mtime: number }>;
  /** True when `text`, encoded the way it would be saved, equals the bytes on disk. */
  sameBytes(path: string, text: string, opts?: WriteOptions): Promise<boolean>;
  readBinary(path: string): Promise<string>; // base64
  /** Size and time of a file, or null when it is not there. */
  fileStat(path: string): Promise<{ size: number; mtime: number; dir: boolean } | null>;

  /**
   * Files that are only read (PDFs, books, comics, pictures). There is no call that writes them.
   * `readerOpen` says how big the file is (and lets pictures beside it be shown); `readBytes`
   * reads a piece of it, so a PDF of any size is read only where it is looked at.
   */
  readerOpen(path: string): Promise<{ size: number; mtime: number }>;
  readBytes(path: string, offset: number, length: number): Promise<Uint8Array>;
  /** The files of the same reading kind in the same folder, in name order (for next and previous). */
  readerSiblings(path: string): Promise<string[]>;
  /**
   * A PDF that was marked, filled in or changed: `bytes` must start with every byte of the file as
   * it is now (the change is added to the end), and the file must still have the size and time
   * given ("ECHANGED" otherwise; "EREWRITE" when the bytes would not keep the file as it was).
   */
  pdfAppend(path: string, bytes: Uint8Array, expect: { size: number; mtime: number }): Promise<{ size: number; mtime: number }>;
  /** A PDF made from another one, written as a new file ("ESAME" when it is the source's own path). */
  pdfWriteNew(path: string, bytes: Uint8Array, source: string | null): Promise<{ size: number; mtime: number }>;
  /** Back to an earlier save (the file cut back to `size`); a copy of it as it was is kept in the data folder. */
  pdfGoBack(path: string, size: number, expect: { size: number; mtime: number }): Promise<{ size: number; mtime: number; kept: string }>;
  /**
   * An address of the app's own from which the PDF viewer fetches this PDF, streamed from the
   * disk by the shell. Rejects where there is no shell (the browser preview): the bytes then.
   */
  pdfRangeUrl(path: string): Promise<string>;
  /**
   * A file a view hands over (a page saved as a picture, pages copied out of a PDF, a file that
   * was attached to it): the Save box, then the file written. The path it was saved at, or null
   * when the box was closed. Never onto `source` ("ESAME").
   */
  saveBytesAs(defaultPath: string, bytes: Uint8Array, source?: string | null): Promise<string | null>;
  /** Windows' Open dialog for one PDF. */
  pickPdf(title?: string): Promise<string | null>;
  /** A comic packed with 7-Zip (.cb7): its pictures, decoded once by the native core. */
  sevenOpen(path: string): Promise<{ id: number; entries: { name: string; size: number }[] }>;
  sevenRead(id: number, name: string): Promise<Uint8Array>;
  sevenClose(id: number): Promise<void>;

  /** Very large files, through the large-file core. Null from largeAvailable when this build has none. */
  largeAvailable(): Promise<string | null>;
  largeHead(path: string, bytes: number): Promise<string>;
  largeOpen(path: string, opts: LargeOpenOptions): Promise<number>;
  largeInfo(id: number): Promise<LargeInfo>;
  largeRows(id: number, from: number, count: number, maxCell: number, inView: boolean): Promise<LargeRow[]>;
  largeRowRaw(id: number, row: number): Promise<string>;
  largeCell(id: number, row: number, col: number): Promise<string>;
  largeFilter(id: number, query: string, column: number, caseSensitive: boolean): Promise<void>;
  largeSort(id: number, column: number, numeric: boolean, descending: boolean): Promise<void>;
  largeClearView(id: number): Promise<void>;
  largeStats(id: number, column: number): Promise<void>;
  largeJob(id: number): Promise<LargeJob>;
  largeCancelJob(id: number): Promise<void>;
  largeSave(id: number, edits: LargeEdit[], ifMtime: number): Promise<void>;
  largeRefresh(id: number): Promise<'same' | 'grown' | 'changed' | 'gone'>;
  largeClose(id: number): Promise<void>;
  writeBinary(path: string, base64: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  trash(path: string): Promise<void>;

  watch(root: string | null, extraFiles: string[]): Promise<void>;
  onFsEvent(cb: (e: FsEvent) => void): void;
  onOpenFile(cb: (path: string, line?: number) => void): void;
  onCommand(cb: (command: string) => void): void;

  /** Small JSON side files kept in the app's own data folder. */
  storeGet<T>(name: string): Promise<T | null>;
  storeSet(name: string, value: unknown): Promise<void>;

  /** Keep a copy of the text. Returns the id of the stored version (the newest one if the text is unchanged). */
  historyAdd(path: string, text: string, reason: string): Promise<string | void>;
  /** A file was renamed: its versions follow it. */
  historyMove(from: string, to: string): Promise<void>;
  historyList(path: string): Promise<HistoryEntry[]>;
  historyGet(id: string, path: string): Promise<string | null>;

  /** URL the page can use to show a local image. */
  assetUrl(path: string): string;
  openExternal(url: string): Promise<void>;
  showInFolder(path: string): Promise<void>;
  setWindow(opts: { title?: string; dark?: boolean; fullscreen?: boolean; background?: string; foreground?: string }): Promise<void>;
  closeWindow(): Promise<void>;
  /** Zoom the whole window, in percent (50 to 300). Resolves with the zoom now in use. */
  setZoom(percent: number): Promise<number>;
  /** Cut, copy, paste or select all, wherever the text cursor is (used by the Edit menu). */
  editAction(name: 'cut' | 'copy' | 'paste' | 'pastePlain' | 'selectAll'): Promise<void>;

  exportPdf(html: string, outPath: string, opts: { pageSize: string; landscape: boolean; margin: number; pageNumbers: boolean }): Promise<void>;
  pandoc(markdownPath: string, outPath: string, format: string, extraArgs: string[]): Promise<{ ok: boolean; message: string }>;

  gitInfo(path: string): Promise<GitInfo>;
  gitShow(path: string, ref: string): Promise<string | null>;
  gitStatus(repo: string): Promise<GitFile[]>;
  gitLog(path: string): Promise<GitLogEntry[]>;
  gitCommit(repo: string, files: string[], message: string): Promise<{ ok: boolean; message: string }>;
  gitSync(repo: string, action: 'pull' | 'push'): Promise<{ ok: boolean; message: string }>;

  /** `baseUrl`: the Ollama address for "ollama", your own address for "custom", ignored otherwise. */
  aiModels(provider: string, baseUrl: string): Promise<string[]>;
  /** The services a key can be saved for, with notes on cost. Never includes a key. */
  aiProviders(): Promise<AiProviderInfo[]>;
  /** Save (or, with an empty string, remove) the key for one service. Resolves true when a key is now saved. */
  setAiKey(provider: string, key: string): Promise<boolean>;
  aiStart(req: AiRequest, baseUrl: string): Promise<void>;
  aiStop(id: string): Promise<void>;
  onAiEvent(cb: (e: { id: string; type: 'delta' | 'done' | 'error'; text?: string }) => void): void;
  setAnthropicKey(key: string): Promise<boolean>;

  runCode(lang: string, code: string, cwd: string): Promise<{ ok: boolean; output: string }>;
  listPlugins(): Promise<{ name: string; code: string }[]>;
  listThemes(): Promise<{ name: string; css: string }[]>;
  /** The icon packs in the data folder's icon-packs folder, as text (checked by the page). */
  listIconPacks(): Promise<{ id: string; json: string }[]>;
  /** A pack chosen with Windows' Open box, copied in. */
  installIconPackFile(): Promise<{ id?: string; json?: string; canceled?: boolean; error?: string }>;
  /** A pack fetched from an https address (a GitHub page address is read as its raw file). */
  installIconPackUrl(url: string): Promise<{ id?: string; json?: string; error?: string }>;
  removeIconPack(id: string): Promise<void>;
}

let current: Backend;

export function setBackend(b: Backend) {
  current = b;
}

export function backend(): Backend {
  return current;
}
