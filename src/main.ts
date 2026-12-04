// Start-up: pick the backend, build the window, register the core commands,
// then restore the last session.

import { initIconPacks } from './ui/iconPacks';
import '@fontsource-variable/literata/wght.css';
import '@fontsource-variable/literata/wght-italic.css';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@fontsource-variable/noto-sans-telugu/wght.css';
import '@fontsource-variable/noto-serif-telugu/wght.css';
import './styles/themes.css';
import './styles/app.css';
import './styles/editor.css';
import './styles/content.css';
import './styles/kinds.css';

import { EditorView } from '@codemirror/view';
import { foldAll, foldCode, unfoldAll, unfoldCode } from '@codemirror/language';
import { openSearchPanel } from '@codemirror/search';
import { redo, undo } from '@codemirror/commands';
import { backend, setBackend } from './backend/api';
import { createElectronBackend, hasElectron } from './backend/electron';
import { createWebBackend } from './backend/web';
import { emit, on } from './app/bus';
import { available, commands, handleKey, register, run, setBeforeRun, setCommandGate, setErrorSink } from './app/commands';
import { commitRichEdits, findInRich, focusDoc, initRichViews, richShown, richViewOf } from './kinds/host';
import { pens, placesOf } from './kinds/places';
import { initWayfinding, keepPlacesBeforeClose, outlineOf, placeNow, revealPlace, setTrailHook } from './kinds/wayfinding';
import { editCount, isLarge, largeOf, redoLarge, restoreLargeEdits, undoLarge } from './kinds/large';
import { KINDS, SHOW_AS, isReader, isTextFile, modeFor, readerKindOf } from './kinds/kinds';
import { treeDone, verifyBlocks } from './editor/livePreview';
import { commitActiveCell } from './editor/tableWidget';
import { loadSettings, runtime, setSetting, settings } from './app/settings';
import { missingMenuCommands } from './ui/menubar';
import { initEditorMenu } from './ui/editorMenu';
import { initZoom } from './ui/zoom';
import { THEMES, themeById, themeCommandId } from './app/themes';
import {
  active, activate, clearRecovery, holdRecovery, closeDoc, convertToUtf8, docs, findDoc, goTo, handleFsEvent, initDocs, loadSideData, naturalKind, newDoc,
  openFile, recoverable, retarget, saveAll, saveDoc, saveDocAs, setFocusHook, setFolderGetter, setReaderSaver, setReplaceOpenPrompt, setUnsavedPrompt, showAs, type Doc,
} from './app/docs';
import { addAsset, index, inRoot, removeIndexed, resolveWiki, updateIndexed } from './app/index';
import { rewatch, saveSession, setFolder, workspace } from './app/workspace';
import { basename, decodeTarget, dirname, extname, isAbsolute, isImage, isMarkdown, isRemote, join, norm, stem } from './core/path';
import { scanOf } from './editor/context';
import { EditorState } from '@codemirror/state';
import { splitEol } from './core/fidelity';
import { eolField, eolStateFor, narrowToSection, serializeDoc, setNarrow } from './editor/extras';
import {
  insertCallout, insertCodeBlock, insertComment, insertFootnote, insertLink, insertMathBlock, insertMermaid, insertRule,
  insertTable, insertToc, resolveSuggestions, setHeading, suggestChange, toggleLinePrefix, toggleWrap,
} from './editor/format';
import { setCompletionProvider } from './editor/complete';
import { allTags } from './app/index';
import { applyLayout, applyTheme, buildShell, refreshPanels, shellEls } from './ui/shell';
import { confirmDialog, initOverlays, openMenu, openModal, openPalette, overlayOpen, promptDialog, toast, type PaletteItem } from './ui/overlays';
import { registerCorePanels, revealInTree } from './ui/panels';
import { h } from './ui/dom';
import { initUnread } from './features/unread';
import { registerFeatures } from './features/all';

const view = (): EditorView | null => active()?.view ?? null;
const withView = (fn: (v: EditorView) => unknown) => () => {
  const v = view();
  if (v) fn(v);
};

// ---------- navigation ----------

const backStack: { path: string | null; id: number; pos: number }[] = [];
const fwdStack: typeof backStack = [];

function pushHistory() {
  const d = active();
  if (!d) return;
  backStack.push({ path: d.path, id: d.id, pos: placeNow(d) });
  if (backStack.length > 60) backStack.shift();
  fwdStack.length = 0;
}

async function jump(from: typeof backStack, to: typeof backStack) {
  const target = from.pop();
  if (!target) return;
  const d = active();
  if (d) to.push({ path: d.path, id: d.id, pos: placeNow(d) });
  const doc = docs.find((x) => x.id === target.id) ?? (target.path ? await openFile(target.path) : null);
  if (doc) {
    activate(doc);
    revealPlace(doc, target.pos);
  }
}

// The trail: each place you stopped to read becomes a step for Back (Alt+Left).
setTrailHook((doc, at) => {
  const last = backStack[backStack.length - 1];
  if (last && last.id === doc.id && last.pos === at) return;
  backStack.push({ path: doc.path, id: doc.id, pos: at });
  if (backStack.length > 60) backStack.shift();
  fwdStack.length = 0;
});

async function openLink(doc: Doc, href: string) {
  if (!href) return;
  if (href.startsWith('ref:')) {
    const label = href.slice(4).replace(/^\[|\]$/g, '').toLowerCase();
    const re = /^ {0,3}\[([^\]]+)\]:\s*(<[^>]*>|\S+)/gm;
    const text = doc.view.state.doc.toString();
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) if (m[1].toLowerCase() === label) return openLink(doc, m[2].replace(/^<|>$/g, ''));
    toast(`No link definition found for [${label}].`);
    return;
  }
  if (href.startsWith('#')) {
    pushHistory();
    goTo(doc, { anchor: href.slice(1) });
    return;
  }
  if (isRemote(href) || /^(mailto:|tel:)/i.test(href)) {
    await backend().openExternal(href);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href)) {
    toast('This kind of link is not opened for safety: ' + href.split(':')[0]);
    return;
  }
  const [rawPath, anchor] = href.split('#');
  const clean = decodeTarget(rawPath.split('?')[0]);
  const base = doc.path ? dirname(doc.path) : workspace.folder;
  if (!base && !isAbsolute(clean)) {
    toast('Save this document first so relative links can be followed.');
    return;
  }
  let target = isAbsolute(clean) ? norm(clean) : join(base!, clean);
  if (!extname(target) && !(await backend().exists(target)) && (await backend().exists(target + '.md'))) target += '.md';
  if (!(await backend().exists(target))) {
    if (isMarkdown(target) || !extname(target)) {
      const path = extname(target) ? target : target + '.md';
      if (await confirmDialog('Create this document?', `${basename(path)} does not exist yet.\n\n${path}`, 'Create')) {
        await backend().mkdir(dirname(path));
        await backend().writeText(path, `# ${stem(path)}\n\n`);
        pushHistory();
        await openFile(path);
      }
    } else toast('File not found: ' + target);
    return;
  }
  // Any text file opens in Lampnote (a CSV, a JSON file…); other files are shown in Explorer.
  // A document is not trusted to choose what opens: files Windows would run (.cmd, .ps1…) are only
  // shown in Explorer, never opened from a link, and a text file outside the note's own folder
  // (and the folder open in the sidebar) is opened only when you say so.
  if (isMarkdown(target)) {
    pushHistory();
    await openFile(target, anchor ? { anchor } : {});
  } else if ((isTextFile(target) || readerKindOf(target)) && !RUNNABLE.test(target)) {
    const inside = (dir: string | null | undefined) => !!dir && norm(target).toLowerCase().startsWith(norm(dir).toLowerCase().replace(/\/?$/, '/'));
    if (!inside(doc.path ? dirname(doc.path) : null) && !inside(workspace.folder)) {
      if (!(await confirmDialog('Open a file outside this folder?', `This link leads outside the note's folder:\n\n${target}\n\nOpen it in Lampnote to read? Nothing in it runs.`, 'Open'))) return;
    }
    pushHistory();
    await openFile(target);
  } else await backend().showInFolder(target);
}

/** Files Windows runs when they are opened: a link never opens them, not even as text. */
const RUNNABLE = /\.(cmd|bat|ps1|psm1|psd1|vbs|vbe|js[e]|wsf|wsh|hta|reg|scr|com|cpl|msc|lnk|exe|msi)$/i;

async function openWiki(doc: Doc, target: string) {
  const [name, anchor] = target.split('#');
  if (!name.trim()) {
    if (anchor) goTo(doc, { anchor });
    return;
  }
  const found = resolveWiki(name, doc.path);
  if (found) {
    pushHistory();
    await openFile(found, anchor ? { anchor } : {});
    return;
  }
  const dir = doc.path ? dirname(doc.path) : workspace.folder;
  if (!dir) {
    toast('Open a folder first so new notes have somewhere to live.');
    return;
  }
  const path = join(dir, name.trim().replace(/[\\:*?"<>|]/g, '-') + '.md');
  if (await confirmDialog('Create this note?', `There is no note called "${name.trim()}" yet.\n\n${path}`, 'Create')) {
    await backend().mkdir(dirname(path));
    await backend().writeText(path, `# ${basename(name.trim())}\n\n`);
    updateIndexed(path, `# ${basename(name.trim())}\n\n`);
    pushHistory();
    await openFile(path);
  }
}

// ---------- palettes ----------

function commandPalette() {
  // The ones used last come first (with a clock), then all, by group and name; the group is shown
  // apart, in a quieter colour (it was the start of each name: "AI: Act on…").
  const recent = settings.recentCommands.filter((id) => commands.has(id));
  const item = (c: typeof commands extends Map<string, infer C> ? C : never, isRecent: boolean): PaletteItem => ({
    label: c.title,
    group: c.group,
    icon: isRecent ? 'clock' : undefined,
    hint: c.keys?.split(/,\s+/)[0],
    run: () => {
      setSetting('recentCommands', [c.id, ...settings.recentCommands.filter((x) => x !== c.id)].slice(0, 6));
      run(c.id);
    },
  });
  const items: PaletteItem[] = [];
  for (const id of recent) {
    const c = commands.get(id)!;
    if (!c.title.startsWith('_') && available(c)) items.push(item(c, true));
  }
  const rest: PaletteItem[] = [];
  for (const c of commands.values()) {
    if (c.title.startsWith('_') || !available(c) || recent.includes(c.id)) continue;
    rest.push(item(c, false));
  }
  rest.sort((a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.label.localeCompare(b.label));
  openPalette({ placeholder: 'Type a command', items: [...items, ...rest] });
}

function filePalette() {
  const cur = active()?.path;
  const recent = docs.filter((d) => d.path && d.path !== cur).map((d) => d.path!) as string[];
  const all = [...index.files.values()].sort((a, b) => b.mtime - a.mtime);
  const seen = new Set<string>();
  const items: PaletteItem[] = [];
  for (const p of [...recent, ...all.map((f) => f.path)]) {
    if (seen.has(p)) continue;
    seen.add(p);
    const rel = workspace.folder && inRoot(p) ? p.slice(workspace.folder.length + 1) : p;
    items.push({ label: stem(p), hint: dirname(rel) === '' ? '' : dirname(rel), icon: 'fileText', search: rel, run: () => { pushHistory(); openFile(p); } });
  }
  openPalette({
    placeholder: index.building ? 'Find a document (still reading the folder…)' : 'Find a document by name',
    items,
    fallback: (q) =>
      q && workspace.folder
        ? { label: `Create "${q}.md"`, icon: 'plus', run: () => run('file.create', join(workspace.folder!, q.replace(/[\\:*?"<>|]/g, '-') + '.md')) }
        : null,
  });
}

/** Commands made for Markdown: not offered for other kinds of file. */
const MARKDOWN_ONLY = new Set([
  'view.numbers', 'view.narrow', 'view.widen', 'view.foldAll', 'view.unfoldAll', 'view.mindmap', 'share.github', 'refactor.heading',
  'review.comment', 'review.suggestInsert', 'review.suggestDelete', 'review.suggestReplace', 'review.acceptSuggestions', 'review.rejectSuggestions', 'ai.comments',
  'view.syntaxHidden', 'view.syntaxDimmed', 'view.syntaxShown',
]);
/** The Edit menu's clipboard rows, and the view's own action for each. */
const CLIPBOARD: Record<string, string> = { 'edit.copy': 'copy', 'edit.cut': 'cut', 'edit.paste': 'paste', 'edit.pastePlain': 'paste', 'edit.selectAll': 'selectAll' };
/** For files of words only. */
const WORDS_ONLY = new Set(['write.grammar', 'write.goal', 'read.aloud', 'read.stop']);
/** Not for what is only read (a PDF, a book, a comic, a picture). */
const NOT_FOR_READERS = new Set([
  'edit.cut', 'edit.paste', 'edit.pastePlain', 'edit.selectAll', 'view.focus', 'view.typewriter', 'view.authorship',
  'view.widthFull', 'view.widthWide', 'view.widthColumn', 'view.width', 'view.bigger', 'view.smaller',
]);

function headingPalette() {
  const d = active();
  if (!d) return;
  if (d.kind.id !== 'markdown') {
    // Other kinds: their functions, keys, sections, elements or hours.
    const items = outlineOf(d);
    if (!items.length) return toast('Nothing to jump to in this file. The map beside it shows where you are.');
    openPalette({
      placeholder: 'Jump to a part of this file',
      keepOrder: false,
      items: items.map((it) => ({
        label: '  '.repeat(Math.max(0, it.level - 1)) + it.label,
        hint: isLarge(d) || isReader(d) ? '' : `line ${d.view.state.doc.lineAt(it.at).number}`,
        icon: 'hash',
        search: it.label,
        run: () => {
          pushHistory();
          revealPlace(d, it.at);
        },
      })),
    });
    return;
  }
  const heads = scanOf(d.view.state).headings;
  openPalette({
    placeholder: 'Jump to a section (type a name or a number such as 2.1)',
    keepOrder: false,
    items: heads.map((hd) => ({
      label: `${hd.number}  ${hd.text}`,
      hint: `line ${hd.line + 1}`,
      icon: 'hash',
      run: () => {
        pushHistory();
        goTo(d, { pos: hd.from });
      },
    })),
  });
}

// ---------- start ----------

async function start() {
  setBackend(hasElectron() ? createElectronBackend() : createWebBackend());
  const init = await backend().init();
  loadSettings(init.settings);
  document.documentElement.dataset.platform = init.platform;

  const root = document.getElementById('app')!;
  buildShell(root);
  initOverlays(shellEls().overlayHost);
  setErrorSink((m) => toast(m));
  on('toast', (m: string) => toast(m));
  initDocs(shellEls().editors, { openLink, openWiki });
  setFolderGetter(() => workspace.folder);
  setUnsavedPrompt(
    (doc) =>
      new Promise((resolve) => {
        let done = false;
        const m = openModal('Save changes?', { onClose: () => !done && resolve('cancel') });
        m.body.append(h('p', { style: { margin: '0' } }, `"${doc.title}" has changes that are not saved.`));
        const finish = (v: 'save' | 'discard' | 'cancel') => {
          done = true;
          m.close();
          resolve(v);
        };
        m.foot.append(
          h('button', { class: 'btn', onclick: () => finish('discard') }, "Don't save"),
          h('button', { class: 'btn', onclick: () => finish('cancel') }, 'Cancel'),
          h('button', { class: 'btn primary', onclick: () => finish('save') }, 'Save'),
        );
      }),
  );
  setReplaceOpenPrompt(
    (other) =>
      new Promise((resolve) => {
        let done = false;
        const m = openModal('That document is open and not saved', { onClose: () => !done && resolve('cancel') });
        m.body.append(
          h('p', { style: { margin: '0 0 8px' } }, `"${other.title}" is open in another tab and has changes that are not saved.`),
          h('p', { style: { margin: '0', color: 'var(--muted)' } }, 'Saving over it replaces the file. Its unsaved changes would be kept only under Versions, not in the file.'),
        );
        const finish = (v: 'replace' | 'cancel') => {
          done = true;
          m.close();
          resolve(v);
        };
        m.foot.append(
          h('button', { class: 'btn', onclick: () => finish('cancel') }, 'Cancel'),
          h(
            'button',
            {
              class: 'btn',
              onclick: () => {
                finish('cancel');
                activate(other);
              },
            },
            'Go to that tab',
          ),
          h('button', { class: 'btn primary', style: { background: 'var(--danger)', borderColor: 'var(--danger)' }, onclick: () => finish('replace') }, 'Replace it'),
        );
      }),
  );
  runtime.safeMode = !!init.safeMode;
  runtime.version = init.version;
  applyTheme();
  // The icon pack chosen (Lucide unless another), before the first icons are drawn.
  await initIconPacks().catch(() => {});
  registerCorePanels();
  registerCoreCommands();
  initZoom();
  initEditorMenu();
  setBeforeRun(() => {
    commitActiveCell();
    commitRichEdits();
  });
  // Bold, headings, tables and the rest of the Format and Insert menus are Markdown: greyed in other kinds of file.
  setCommandGate((c) => {
    const d = active();
    if (!d) return true;
    // Bold, headings, tables and the rest of the Format and Insert menus are Markdown.
    if ((c.group === 'Format' || c.group === 'Insert') && d.kind.id !== 'markdown') return false;
    // Slides, the package with its pictures, and the formats made by Pandoc read the file itself as
    // Markdown. A web page, a PDF and "copy as formatted text" work for every kind (a table as a table).
    if (d.kind.id !== 'markdown' && ['share.present', 'share.bundle', 'share.docx', 'share.epub', 'share.latex', 'share.odt'].includes(c.id)) return false;
    // A very large file is shown, not loaded: exporting, reviewing and the text tools cannot see it whole.
    if (isLarge(d) && (c.group === 'Share' || c.group === 'Review' || c.id === 'file.saveAs' || c.id === 'view.mode')) return false;
    // A PDF, a book, a comic, a picture: only read. Nothing that writes, exports or changes text applies.
    // (The AI chat stays: it is sent only the passage selected, see features/ai.ts.)
    // (A PDF can be marked and changed: Undo and Redo then act on its marks.)
    // Things made for Markdown (headings, sections, its marks for comments and suggestions):
    // nothing to do in other kinds of file, so not offered there. (Add a comment wrote
    // Markdown's comment marks into a log file.)
    if (d.kind.id !== 'markdown' && MARKDOWN_ONLY.has(c.id)) return false;
    // Writing words: for files of words (Markdown, plain text), not data, code or logs.
    if (!d.kind.prose && WORDS_ONLY.has(c.id)) return false;
    // A PDF, a book, a comic, a picture: no text to cut, paste, fold, dim or widen.
    if (isReader(d) && NOT_FOR_READERS.has(c.id)) return false;
    // A table, a tree or a log shown: Copy, Cut, Paste and Select all are the view's own, where
    // it has them (a tree has no Paste, a log only Copy).
    if (!isReader(d) && richShown(d) && CLIPBOARD[c.id]) {
      const v = richViewOf(d) as any;
      if (typeof v?.[CLIPBOARD[c.id]] !== 'function') return false;
    }
    if (isReader(d) && d.kind.id === 'pdf' && (c.id === 'edit.undo' || c.id === 'edit.redo')) return true;
    if (isReader(d) && c.id !== 'ai.panel' && (['Share', 'Review', 'Write', 'Read', 'AI', 'Notes'].includes(c.group ?? '') || ['file.saveAs', 'view.mode', 'view.showAs', 'edit.undo', 'edit.redo', 'view.valueBar'].includes(c.id))) return false;
    return true;
  });
  setFocusHook(focusDoc);
  // A PDF's marks and changes are written by its view.
  setReaderSaver(async (d) => (await richViewOf(d)?.save?.()) ?? true);
  initRichViews();
  initWayfinding();
  await registerFeatures();
  applyLayout();
  refreshPanels();

  setCompletionProvider({
    files: () => [...index.files.values()].map((f) => ({ name: f.name, path: workspace.folder ? f.path.slice(workspace.folder.length + 1) : f.path })),
    tags: () => [...allTags().keys()],
    citations: () => (window as any).__citations?.() ?? [],
  });

  window.addEventListener(
    'keydown',
    (e) => {
      if (overlayOpen() && !(e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'p')) return;
      handleKey(e);
    },
    true,
  );
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => settings.appearance === 'auto' && applyTheme());

  on('settings', (key: string) => {
    const themeKeys = ['textWidth', 'tableStyle', 'typewriter','appearance', 'lightTheme', 'darkTheme', 'fontSize', 'lineHeight', 'lineWidth', 'paragraphSpacing', 'fontBody', 'fontMono', 'showAuthorship', 'customCss', 'remoteImages'];
    const editorKeys = ['syntax', 'vim', 'spellcheck', 'focusMode', 'typewriter', 'sectionNumbers', 'lineNumbersInSource', 'remoteImages'];
    if (themeKeys.includes(key)) applyTheme();
    if (editorKeys.includes(key)) for (const d of docs) d.handle.applySettings();
  });
  on('docs:changed', () => {
    saveSession();
    rewatch();
  });
  on('doc:active', (d: Doc | null) => {
    saveSession();
    if (d?.path) revealInTree(d.path);
  });
  on('files:dropped', (files: File[]) => {
    for (const f of files) {
      const p = ((window as any).lampnote?.pathForFile?.(f) as string | undefined) || ((f as any).path as string | undefined);
      if (p) openFile(p);
    }
  });

  backend().onFsEvent((e) => {
    emit('fs:tree');
    if (e.type === 'unlink' || e.type === 'unlinkDir') {
      if (!findDoc(e.path)) removeIndexed(e.path);
    } else if (isMarkdown(e.path) && !findDoc(e.path) && inRoot(e.path)) {
      backend()
        .readTexts([e.path])
        .then((r) => r[0] && updateIndexed(e.path, r[0].text))
        .catch(() => {});
    } else if (e.type === 'add' && !isMarkdown(e.path)) addAsset(e.path);
    handleFsEvent(e);
  });
  backend().onOpenFile((path, line) => {
    openFile(path, line ? { line } : {});
  });
  backend().onCommand((id) => run(id));

  // Everything from here on brings back what was there last time. Each step stands alone: a broken
  // file in the settings folder (a session, notes, a safety copy) may cost that one thing, but it
  // must never leave the window empty and unusable. Before 0.1.1 two such files did exactly that.
  const attempt = async (what: string, fn: () => unknown) => {
    try {
      await fn();
    } catch (err) {
      console.warn('At start-up, skipped: ' + what, err);
    }
  };
  await attempt('notes and other side data', loadSideData);
  await attempt('unread marks', initUnread);

  // Restore the last session, then open anything passed on the command line.
  const session = init.session ?? { folder: null, files: [], active: null };
  await attempt('the last folder', async () => {
    if (typeof session.folder === 'string' && (await backend().exists(session.folder))) await setFolder(session.folder);
  });
  for (const f of Array.isArray(session.files) ? session.files : []) {
    await attempt('a document from last time', async () => {
      if (typeof f === 'string' && (await backend().exists(f))) await openFile(f, { background: true });
    });
  }
  await attempt('the document that was in front', () => {
    const last = typeof session.active === 'string' && findDoc(session.active);
    if (last) activate(last);
    else if (docs.length) activate(docs[docs.length - 1]);
  });
  for (const f of init.cliFiles ?? []) {
    await attempt('a document given on the command line', async () => {
      const m = /^(.*?)(?::(\d+))?$/.exec(f)!;
      await openFile(m[1], m[2] ? { line: +m[2] } : {});
    });
  }

  let lost: Awaited<ReturnType<typeof recoverable>> = [];
  await attempt('the safety copy of unsaved text', async () => {
    // A very large file's edits are always offered: its text view is empty, so comparing texts says nothing.
    lost = (await recoverable()).filter((r) => (r as any).large || !r.path || !findDoc(r.path) || findDoc(r.path)!.view.state.doc.toString() !== r.text.replace(/\r\n?/g, '\n'));
  });
  // Kept in the safety copy until restored, and the offer stays on screen until it is answered:
  // it used to vanish after seven seconds, and the first edit anywhere then threw the text away.
  holdRecovery(lost);
  if (lost.length) {
    toast(
      `${lost.length} document${lost.length === 1 ? ' was' : 's were'} not saved last time.`,
      {
        label: 'Restore',
        run: async () => {
          for (const r of lost) {
            if (r.path) {
              const d = await openFile(r.path);
              if (d && (r as any).large) restoreLargeEdits(d, (r as any).large);
              else if (d) d.view.dispatch({ changes: { from: 0, to: d.view.state.doc.length, insert: r.text.replace(/\r\n?/g, '\n') } });
            } else newDoc(r.text.replace(/\r\n?/g, '\n'));
          }
          clearRecovery();
        },
      },
      0,
    );
  }
  // A small handle for the automated checks (scripts/app-smoke.mjs).
  (window as any).__lampnote = {
    docs, active, run, commands, verifyBlocks, treeDone, settings, setSetting, index, workspace, openFile, fidelityCheck, missingMenuCommands, themes: THEMES, backend: backend(),
    // For the probes of the "never lost" tools.
    places: { placesOf, pens, richViewOf, showAs, largeInfo: (d: Doc) => largeOf(d)?.info ?? null, largeEdits: (d: Doc) => { const s = largeOf(d); return s ? editCount(s) : -1; } },
  };
  document.documentElement.dataset.ready = 'true';
}

function registerCoreCommands() {
  register(
    { id: 'palette.commands', title: 'Show all commands', group: 'App', keys: 'Ctrl+Shift+P', run: commandPalette },
    { id: 'palette.files', title: 'Find a document', group: 'Go', keys: 'Ctrl+P', run: filePalette },
    { id: 'palette.headings', title: 'Jump to a section', group: 'Go', keys: 'Ctrl+Shift+O', run: headingPalette, when: () => !!active() },
    { id: 'nav.back', title: 'Back', group: 'Go', keys: 'Alt+ArrowLeft', run: () => jump(backStack, fwdStack) },
    { id: 'nav.forward', title: 'Forward', group: 'Go', keys: 'Alt+ArrowRight', run: () => jump(fwdStack, backStack) },

    { id: 'file.new', title: 'New document', group: 'File', keys: 'Ctrl+N', run: () => newDoc() },
    {
      id: 'file.newIn',
      title: '_New document in folder',
      run: async (dir: string) => {
        const name = await promptDialog('New document', 'Name', 'Untitled.md', 'Create');
        if (!name) return;
        const path = join(dir, /\.\w+$/.test(name) ? name : name + '.md');
        run('file.create', path);
      },
    },
    {
      id: 'file.create',
      title: '_Create file',
      run: async (path: string) => {
        if (await backend().exists(path)) return openFile(path);
        await backend().mkdir(dirname(path));
        const text = `# ${stem(path)}\n\n`;
        await backend().writeText(path, text);
        updateIndexed(path, text);
        emit('fs:tree');
        const d = await openFile(path);
        if (d) d.view.dispatch({ selection: { anchor: d.view.state.doc.length } });
      },
    },
    {
      id: 'file.newFolder',
      title: '_New folder',
      run: async (dir: string) => {
        const name = await promptDialog('New folder', 'Name', 'New folder', 'Create');
        if (!name) return;
        await backend().mkdir(join(dir, name));
        emit('fs:tree');
      },
    },
    {
      id: 'file.open',
      title: 'Open a file…',
      group: 'File',
      keys: 'Ctrl+O',
      run: async () => {
        const files = await backend().pickFiles();
        for (const f of files ?? []) await openFile(f);
      },
    },
    {
      id: 'file.openFolder',
      title: 'Open a folder…',
      group: 'File',
      keys: 'Ctrl+Shift+N',
      run: async () => {
        const dir = await backend().pickFolder();
        if (dir) {
          await setFolder(dir);
          setSetting('sidebar', true);
          setSetting('sidebarTab', 'files');
        }
      },
    },
    { id: 'file.save', title: 'Save', group: 'File', keys: 'Ctrl+S', run: () => active() && saveDoc(active()!), when: () => !!active() },
    { id: 'file.saveAs', title: 'Save as…', group: 'File', keys: 'Ctrl+Shift+S', run: () => active() && saveDocAs(active()!), when: () => !!active() },
    {
      id: 'file.saveAll',
      title: 'Save all',
      group: 'File',
      run: async () => {
        await saveAll();
        // Asked for by name, so PDFs with marks not saved yet are saved too (each by adding to
        // its end). Left to themselves (autosave, closing the window) they never are.
        for (const d of [...docs]) if (d.dirty && d.path && isReader(d)) await saveDoc(d);
      },
    },
    {
      id: 'file.toUtf8',
      title: 'Convert this file to UTF-8',
      group: 'File',
      run: async () => {
        const d = active();
        if (d && (await convertToUtf8(d))) toast('Saved as UTF-8. The file as it was is kept under Versions.');
      },
      when: () => active()?.encoding === 'latin1' && !!active()?.path,
    },
    { id: 'file.close', title: 'Close document', group: 'File', keys: 'Ctrl+W', run: () => active() && closeDoc(active()!), when: () => !!active() },
    {
      id: 'file.nextTab',
      title: 'Next document',
      group: 'Go',
      keys: 'Ctrl+Tab,Ctrl+PageDown',
      run: () => {
        const i = docs.indexOf(active()!);
        if (docs.length > 1) activate(docs[(i + 1) % docs.length]);
      },
    },
    {
      id: 'file.prevTab',
      title: 'Previous document',
      group: 'Go',
      keys: 'Ctrl+Shift+Tab,Ctrl+PageUp',
      run: () => {
        const i = docs.indexOf(active()!);
        if (docs.length > 1) activate(docs[(i - 1 + docs.length) % docs.length]);
      },
    },
    {
      id: 'file.delete',
      title: '_Delete file',
      run: async (path: string) => {
        if (!(await confirmDialog('Move to Recycle Bin?', `${basename(path)} will be moved to the Recycle Bin. You can restore it from there.`, 'Move to Recycle Bin', true))) return;
        const d = findDoc(path);
        if (d) await closeDoc(d, true);
        await backend().trash(path);
        removeIndexed(path);
        emit('fs:tree');
      },
    },
    { id: 'file.reveal', title: 'Show this file in its folder', group: 'File', run: () => active()?.path && backend().showInFolder(active()!.path!), when: () => !!active()?.path },
    { id: 'file.copyPath', title: 'Copy file path', group: 'File', run: () => active()?.path && navigator.clipboard.writeText(active()!.path!), when: () => !!active()?.path },
    {
      id: 'app.requestClose',
      title: '_Close window',
      run: async () => {
        await saveAll();
        for (const d of [...docs]) if (d.dirty && !(await closeDoc(d))) return;
        // Where you were (a page of a PDF, a row of a table) is written before the window goes.
        await Promise.race([keepPlacesBeforeClose(), new Promise((ok) => setTimeout(ok, 1500))]);
        await backend().closeWindow();
      },
    },

    { id: 'view.sidebar', title: 'Show or hide the sidebar', group: 'View', keys: 'Ctrl+\\', run: () => setSetting('sidebar', !settings.sidebar) },
    { id: 'view.valueBar', title: 'Show or hide the value bar (above tables, trees, settings and logs)', group: 'View', run: () => setSetting('valueBar', !settings.valueBar) },
    {
      id: 'view.mode',
      title: '_Set view mode',
      run: (mode: 'live' | 'read' | 'source') => {
        const d = active();
        if (!d || d.handle.reviewing) return;
        d.handle.setMode(modeFor(d.kind, mode));
        emit('doc:mode', d);
        focusDoc(d);
      },
    },
    {
      id: 'view.showAs',
      title: 'Show this file as…',
      group: 'View',
      when: () => !!active() && !isLarge(active()!),
      run: (at?: { x: number; y: number }) => {
        const d = active();
        if (!d) return;
        const natural = naturalKind(d);
        const items = SHOW_AS.map((id) => ({
          label: KINDS[id].name + (id === natural.id ? ' (its own kind)' : ''),
          hint: d.kind.id === id ? '✓' : '',
          run: () => {
            showAs(d, id);
            focusDoc(d);
          },
        }));
        const x = at?.x ?? window.innerWidth / 2 - 110;
        const y = at ? at.y - 14 - items.length * 30 : window.innerHeight / 3;
        openMenu(x, Math.max(8, y), items);
      },
    },
    { id: 'view.live', title: 'Writing view (live preview)', group: 'View', run: () => run('view.mode', 'live') },
    {
      id: 'view.read',
      title: 'Reading view',
      group: 'View',
      keys: 'Alt+R',
      run: () => {
        // A view with a reading mode of its own (a PDF: only the pages) takes the key.
        const d = active();
        const own = d ? richViewOf(d) : null;
        if (own?.readingMode) return own.readingMode();
        run('view.mode', d?.handle.mode === 'read' ? 'live' : 'read');
      },
    },
    { id: 'view.source', title: 'Source view (plain Markdown)', group: 'View', keys: 'Ctrl+/', run: () => run('view.mode', active()?.handle.mode === 'source' ? 'live' : 'source') },
    { id: 'view.focus', title: 'Focus mode (dim other paragraphs)', group: 'View', keys: 'F8', run: () => setSetting('focusMode', !settings.focusMode) },
    { id: 'view.typewriter', title: 'Typewriter mode (keep the cursor centred)', group: 'View', keys: 'F9', run: () => setSetting('typewriter', !settings.typewriter) },
    { id: 'view.numbers', title: 'Show or hide section numbers', group: 'View', run: () => setSetting('sectionNumbers', !settings.sectionNumbers) },
    {
      id: 'view.width',
      title: 'Text width: fill the window, wide column, or narrow column',
      group: 'View',
      keys: 'Ctrl+Alt+W',
      run: () => {
        const next = { full: 'wide', wide: 'column', column: 'full' } as const;
        const to = next[settings.textWidth] ?? 'full';
        setSetting('textWidth', to);
        toast({ full: 'Text fills the window', wide: 'Wide centred column', column: 'Narrow reading column' }[to]);
      },
    },
    { id: 'view.authorship', title: 'Show or hide who wrote what', group: 'View', run: () => setSetting('showAuthorship', !settings.showAuthorship) },
    { id: 'view.narrow', title: 'Show only this section', group: 'View', keys: 'Ctrl+Shift+L', run: withView((v) => narrowToSection(v) || toast('Put the cursor under a heading first.')) },
    { id: 'view.widen', title: 'Show the whole document', group: 'View', run: withView((v) => v.dispatch({ effects: setNarrow.of(null) })) },
    {
      id: 'view.fullscreen',
      title: 'Full screen',
      group: 'View',
      keys: 'F11',
      // A view with a full screen of its own (a PDF: only the pages, Esc leaves) takes the key.
      run: () => {
        const d = active();
        const own = d ? richViewOf(d)?.fullScreen : undefined;
        if (own) own();
        else void backend().setWindow({ fullscreen: true });
      },
    },
    { id: 'view.bigger', title: 'Larger text (document only)', group: 'View', run: () => setSetting('fontSize', Math.min(28, settings.fontSize + 1)) },
    { id: 'view.smaller', title: 'Smaller text (document only)', group: 'View', run: () => setSetting('fontSize', Math.max(12, settings.fontSize - 1)) },
    { id: 'view.syntaxHidden', title: 'Markdown symbols: hidden until the cursor is on them', group: 'View', run: () => setSetting('syntax', 'hidden') },
    { id: 'view.syntaxDimmed', title: 'Markdown symbols: always shown, dimmed', group: 'View', run: () => setSetting('syntax', 'dimmed') },
    { id: 'view.syntaxShown', title: 'Markdown symbols: always shown', group: 'View', run: () => setSetting('syntax', 'shown') },
    { id: 'view.foldAll', title: 'Fold all sections', group: 'View', run: withView((v) => foldAll(v)) },
    { id: 'view.unfoldAll', title: 'Unfold all sections', group: 'View', run: withView((v) => unfoldAll(v)) },
    { id: 'view.fold', title: 'Fold this section', group: 'View', run: withView((v) => foldCode(v)) },
    { id: 'view.unfold', title: 'Unfold this section', group: 'View', run: withView((v) => unfoldCode(v)) },

    // One command per built-in theme (theme.paper, theme.githubDark, …), from the list in app/themes.ts.
    ...THEMES.map((th) => ({ id: themeCommandId(th.id), title: `${th.name} (${th.dark ? 'dark' : 'light'}: ${th.blurb})`, group: 'Theme', run: () => pickTheme(th.id) })),
    { id: 'theme.auto', title: 'Follow Windows light and dark', group: 'Theme', run: () => setSetting('appearance', 'auto') },

    // A very large file keeps its own list of changes; a table, tree or log has its own search.
    { id: 'edit.undo', title: 'Undo', group: 'Edit', run: () => (active() && isReader(active()!) ? richViewOf(active()!)?.undo?.() : active() && isLarge(active()!) ? undoLarge(active()!) : withView((v) => undo(v))()) },
    { id: 'edit.redo', title: 'Redo', group: 'Edit', run: () => (active() && isReader(active()!) ? richViewOf(active()!)?.redo?.() : active() && isLarge(active()!) ? redoLarge(active()!) : withView((v) => redo(v))()) },
    { id: 'edit.find', title: 'Find and replace in this document', group: 'Edit', run: () => (active() && findInRich(active()!)) || withView((v) => openSearchPanel(v))() },
    { id: 'edit.bold', title: 'Bold', group: 'Format', keys: '', run: withView(toggleWrap('**')) },
    { id: 'edit.italic', title: 'Italic', group: 'Format', run: withView(toggleWrap('*')) },
    { id: 'edit.strike', title: 'Strikethrough', group: 'Format', run: withView(toggleWrap('~~')) },
    { id: 'edit.highlight', title: 'Highlight', group: 'Format', run: withView(toggleWrap('==')) },
    { id: 'edit.code', title: 'Inline code', group: 'Format', run: withView(toggleWrap('`')) },
    { id: 'edit.link', title: 'Link', group: 'Insert', run: withView(insertLink) },
    { id: 'edit.h1', title: 'Heading 1', group: 'Format', run: withView(setHeading(1)) },
    { id: 'edit.h2', title: 'Heading 2', group: 'Format', run: withView(setHeading(2)) },
    { id: 'edit.h3', title: 'Heading 3', group: 'Format', run: withView(setHeading(3)) },
    { id: 'edit.paragraph', title: 'Plain paragraph', group: 'Format', run: withView(setHeading(0)) },
    { id: 'edit.bullets', title: 'Bulleted list', group: 'Format', run: withView(toggleLinePrefix('bullet')) },
    { id: 'edit.numbers', title: 'Numbered list', group: 'Format', run: withView(toggleLinePrefix('number')) },
    { id: 'edit.tasks', title: 'Task list', group: 'Format', run: withView(toggleLinePrefix('task')) },
    { id: 'edit.quote', title: 'Quote', group: 'Format', run: withView(toggleLinePrefix('quote')) },
    { id: 'insert.table', title: 'Table', group: 'Insert', run: withView(insertTable) },
    { id: 'insert.code', title: 'Code block', group: 'Insert', run: withView(insertCodeBlock) },
    { id: 'insert.math', title: 'Maths block', group: 'Insert', run: withView(insertMathBlock) },
    { id: 'insert.diagram', title: 'Diagram (Mermaid)', group: 'Insert', run: withView(insertMermaid) },
    { id: 'insert.rule', title: 'Divider line', group: 'Insert', run: withView(insertRule) },
    { id: 'insert.toc', title: 'Table of contents', group: 'Insert', run: withView(insertToc) },
    { id: 'insert.footnote', title: 'Footnote', group: 'Insert', run: withView(insertFootnote) },
    { id: 'insert.note', title: 'Note box', group: 'Insert', run: withView(insertCallout('note')) },
    { id: 'insert.warning', title: 'Warning box', group: 'Insert', run: withView(insertCallout('warning')) },
    { id: 'review.comment', title: 'Add a comment (for a reviewer or an AI helper)', group: 'Review', keys: 'Ctrl+Alt+M', run: withView(insertComment) },
    { id: 'review.suggestInsert', title: 'Suggest an insertion', group: 'Review', run: withView(suggestChange('insert')) },
    { id: 'review.suggestDelete', title: 'Suggest deleting the selection', group: 'Review', run: withView(suggestChange('delete')) },
    { id: 'review.suggestReplace', title: 'Suggest replacing the selection', group: 'Review', run: withView(suggestChange('replace')) },
    { id: 'review.acceptSuggestions', title: 'Accept all suggestions (selection or whole document)', group: 'Review', run: withView(resolveSuggestions(true)) },
    { id: 'review.rejectSuggestions', title: 'Reject all suggestions (selection or whole document)', group: 'Review', run: withView(resolveSuggestions(false)) },
    {
      id: 'write.goal',
      title: 'Set a word goal',
      group: 'Write',
      run: async () => {
        const v = await promptDialog('Word goal', 'Words to aim for in a document (0 turns it off)', String(settings.wordGoal), 'Set');
        if (v !== null) setSetting('wordGoal', Math.max(0, parseInt(v, 10) || 0));
      },
    },
  );
}

/**
 * Self-test: load each file the way the editor does, write it back out in
 * memory, and compare with the bytes on disk. Nothing is written to disk.
 */
async function fidelityCheck(paths: string[]): Promise<{ checked: number; failed: string[] }> {
  const failed: string[] = [];
  let checked = 0;
  for (const p of paths) {
    try {
      const file = await backend().readText(p);
      const { text, eol } = splitEol(file.text);
      const state = EditorState.create({ doc: text, extensions: [eolField.init((s) => eolStateFor(s.doc, eol))] });
      const same = await backend().sameBytes(p, serializeDoc(state), { bom: file.bom, encoding: file.encoding });
      checked++;
      if (!same) failed.push(p);
    } catch (err: any) {
      failed.push(`${p} (${err?.message ?? err})`);
    }
  }
  return { checked, failed };
}

function pickTheme(name: string) {
  const dark = themeById(name)?.dark ?? (name === 'ink' || name.endsWith('dark'));
  if (dark) setSetting('darkTheme', name);
  else setSetting('lightTheme', name);
  setSetting('appearance', dark ? 'dark' : 'light');
  applyTheme();
}

export { pushHistory, retarget, isImage };

start().catch((err) => {
  console.error(err);
  document.body.textContent = 'Lampnote could not start: ' + (err?.message ?? err);
});
