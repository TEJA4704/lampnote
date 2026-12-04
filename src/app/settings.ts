// User settings: a plain object saved as settings.json in the app data folder.

import { backend } from '../backend/api';
import { debounce, emit } from './bus';

export type SyntaxLevel = 'hidden' | 'dimmed' | 'shown';

export interface Snippet {
  trigger: string;
  text: string;
}

export interface Settings {
  appearance: 'auto' | 'light' | 'dark';
  lightTheme: string;
  darkTheme: string;
  /** The four text controls. */
  fontSize: number;
  /** Zoom of the whole window in percent. 100 is the size Windows itself asks for. */
  zoom: number;
  lineHeight: number;
  lineWidth: number;
  paragraphSpacing: number;
  /**
   * "full": text uses the whole window. "wide": one wide centred column (the Typora layout).
   * "column": one narrow reading column, as wide as lineWidth.
   */
  textWidth: 'full' | 'wide' | 'column';
  /** "grid": boxed cells, shaded rows, as wide as the text. "lines": thin rules, only as wide as the content. */
  tableStyle: 'grid' | 'lines';
  fontBody: string;
  fontMono: string;

  syntax: SyntaxLevel;
  autosave: boolean;
  autosaveDelay: number;
  vim: boolean;
  spellcheck: boolean;
  grammar: boolean;
  remoteImages: boolean;
  sectionNumbers: boolean;
  focusMode: boolean;
  typewriter: boolean;
  calmChrome: boolean;
  /** The line above a table, a tree, a sheet of settings or a log that shows the whole value in hand. */
  valueBar: boolean;
  /** Books: text size in percent, and page by page or one long page. */
  bookTextSize: number;
  bookFlow: 'paginated' | 'scrolled';
  comicSpread: 'one' | 'two';
  /** PDFs: how pages are laid out, and their tint. */
  /** PDF pages in their own colours, as printed (off: the pages take the theme's colours). */
  pdfOriginalColours: boolean;
  /** Page by page: the pages slide when they turn (off: they change at once). */
  pdfSlide: boolean;
  /** The icon pack: 'lucide' (built in) or the id of a pack in the data folder's icon-packs folder. */
  iconPack: string;
  /** The status bar always shows the file's details (kind, line and column, line endings, encoding, zoom); else they show while the pointer is on it. */
  statusDetails: boolean;
  showAuthorship: boolean;
  lineNumbersInSource: boolean;
  defaultEol: 'lf' | 'crlf';
  imageFolder: string;
  smartPaste: boolean;

  /** true: File, Edit, View… written out in the title bar. false: one menu button. */
  menuBar: boolean;
  sidebar: boolean;
  sidebarWidth: number;
  sidebarTab: string;
  rightPanel: string;
  rightWidth: number;

  /** "off", "ollama" (a model on this computer), "anthropic", or a service id from electron/ai-compat.cjs. */
  aiProvider: string;
  aiModel: string;
  /** The model last chosen for each service, so switching back restores it. */
  aiModelFor: Record<string, string>;
  ollamaUrl: string;
  /** The address used when aiProvider is "custom". */
  aiCustomUrl: string;
  /** The last few "service|model" pairs used, newest first, for one-click switching. */
  aiRecent: string[];
  /** What the chat sends along with your question: the open document, only the selected text, or nothing. */
  aiContext: 'document' | 'selection' | 'none';

  readAloudVoice: string;
  readAloudRate: number;
  wordGoal: number;
  snippets: Snippet[];
  pdfPageSize: string;
  pdfPageNumbers: boolean;
  customCss: string;
  /** Plugins are off until switched on here, one by one. */
  enabledPlugins: string[];
  /** The commands last run from the command palette, the latest first (shown first there). */
  recentCommands: string[];
}

/** Facts about this run that are not saved. */
export const runtime = {
  /** Started with --safe: no plugins, no theme files, no custom CSS. */
  safeMode: false,
  /** The app's version number, for the About box. */
  version: '',
  /** Every plugin found in the plugins folder, and whether it was started this run. */
  plugins: [] as { name: string; running: boolean }[],
};

export const defaults: Settings = {
  appearance: 'auto',
  lightTheme: 'paper',
  darkTheme: 'ink',
  fontSize: 17,
  zoom: 100,
  lineHeight: 1.7,
  lineWidth: 72,
  paragraphSpacing: 0.55,
  textWidth: 'full',
  tableStyle: 'grid',
  fontBody: '',
  fontMono: '',

  syntax: 'hidden',
  autosave: true,
  autosaveDelay: 1500,
  vim: false,
  spellcheck: true,
  grammar: false,
  remoteImages: false,
  sectionNumbers: false,
  focusMode: false,
  typewriter: false,
  calmChrome: true,
  valueBar: true,
  bookTextSize: 100,
  bookFlow: 'paginated',
  comicSpread: 'one',
  pdfOriginalColours: false,
  pdfSlide: false,
  iconPack: 'lucide',
  statusDetails: false,
  showAuthorship: true,
  lineNumbersInSource: true,
  defaultEol: 'lf',
  imageFolder: 'assets',
  smartPaste: true,

  menuBar: true,
  sidebar: true,
  sidebarWidth: 270,
  sidebarTab: 'files',
  rightPanel: '',
  rightWidth: 340,

  aiProvider: 'ollama',
  aiModel: '',
  aiModelFor: {},
  ollamaUrl: 'http://localhost:11434',
  aiCustomUrl: '',
  aiRecent: [],
  aiContext: 'document',

  readAloudVoice: '',
  readAloudRate: 1,
  wordGoal: 0,
  snippets: [
    { trigger: 'date', text: '{{date}}' },
    { trigger: 'time', text: '{{time}}' },
    { trigger: 'todo', text: '- [ ] ' },
  ],
  pdfPageSize: 'A4',
  pdfPageNumbers: true,
  customCss: '',
  enabledPlugins: [],
  recentCommands: [],
};

export const settings: Settings = { ...defaults };

let saveFailureTold = false;

const persist = debounce(() => {
  backend()
    .saveSettings({ ...settings })
    .then(() => (saveFailureTold = false))
    .catch((e) => {
      // Said once, in plain words: the change works for now but will be gone after a restart.
      console.warn('saving settings failed', e);
      if (!saveFailureTold) emit('toast', 'Your settings could not be saved (the settings file cannot be written). The change stays until you close Lampnote.');
      saveFailureTold = true;
    });
}, 300);

/** Numbers that only make sense inside a range. Anything outside is pulled back to the nearest end. */
const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  fontSize: [12, 28],
  zoom: [25, 300],
  lineHeight: [1, 3],
  lineWidth: [30, 200],
  paragraphSpacing: [0, 3],
  autosaveDelay: [400, 600000],
  sidebarWidth: [190, 520],
  rightWidth: [260, 760],
  readAloudRate: [0.4, 3],
  wordGoal: [0, 10000000],
};

/** Settings that take one of a few words. Anything else falls back to the default. */
const CHOICES: Partial<Record<keyof Settings, readonly string[]>> = {
  appearance: ['auto', 'light', 'dark'],
  textWidth: ['full', 'wide', 'column'],
  tableStyle: ['grid', 'lines'],
  syntax: ['hidden', 'dimmed', 'shown'],
  defaultEol: ['lf', 'crlf'],
  aiContext: ['document', 'selection', 'none'],
};

const isList = (v: unknown, of: (x: unknown) => boolean) => Array.isArray(v) && v.every(of);
const isText = (x: unknown) => typeof x === 'string';

/**
 * Take the saved settings, one by one, and keep only values that make sense. The file can be
 * edited by hand, cut short by a crash or written by an older version; a wrong value must never
 * stop the app or leave it unusable (a zoom of 99999%, a text size of 0, a list that is not a list).
 */
export function loadSettings(saved: Record<string, any> | null | undefined) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    if (!(key in saved)) continue;
    const value = saved[key];
    const standard = defaults[key];
    if (typeof standard === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const range = RANGES[key];
      (settings as any)[key] = range ? Math.min(range[1], Math.max(range[0], value)) : value;
    } else if (typeof standard === 'boolean') {
      if (typeof value === 'boolean') (settings as any)[key] = value;
    } else if (typeof standard === 'string') {
      if (typeof value !== 'string') continue;
      const choices = CHOICES[key];
      if (choices && !choices.includes(value)) continue;
      (settings as any)[key] = value;
    } else if (Array.isArray(standard)) {
      if (key === 'snippets') {
        if (isList(value, (s: any) => s && typeof s === 'object' && typeof s.trigger === 'string' && typeof s.text === 'string')) (settings as any)[key] = value;
      } else if (isList(value, isText)) (settings as any)[key] = value;
    } else if (standard && typeof standard === 'object') {
      // aiModelFor: a plain table of text to text
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(isText)) (settings as any)[key] = value;
    }
  }
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (settings[key] === value) return;
  settings[key] = value;
  persist();
  emit('settings', key, value);
}

export function isDark(): boolean {
  if (settings.appearance === 'dark') return true;
  if (settings.appearance === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function activeTheme(): string {
  return isDark() ? settings.darkTheme : settings.lightTheme;
}
