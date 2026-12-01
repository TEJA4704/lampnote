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
};

export const settings: Settings = { ...defaults };

const persist = debounce(() => {
  backend()
    .saveSettings({ ...settings })
    .catch((e) => console.error('saving settings failed', e));
}, 300);

export function loadSettings(saved: Record<string, any> | null | undefined) {
  if (saved && typeof saved === 'object') {
    for (const key of Object.keys(defaults) as (keyof Settings)[]) {
      if (key in saved && typeof saved[key] === typeof defaults[key]) (settings as any)[key] = saved[key];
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
