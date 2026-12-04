// The window frame: title bar (menus, the document's name, view buttons), sidebar,
// the stage with its row of tabs, right panel and status bar. It only arranges
// things; panels and features fill it in.

import { backend } from '../backend/api';
import { debounce, emit, on } from '../app/bus';
import { activeTheme, isDark, runtime, setSetting, settings } from '../app/settings';
import { run } from '../app/commands';
import { active, activate, closeDoc, docs, markSeen, resolveConflict, saveDoc, type Doc } from '../app/docs';
import { basename, dirname, extname } from '../core/path';
import { richShown, richViewOf } from '../kinds/host';
import { isReader } from '../kinds/kinds';
import { editCount, largeOf } from '../kinds/large';
import { pens, togglePen } from '../kinds/places';
import { describeEol } from '../core/fidelity';
import { eolField, hasFresh } from '../editor/extras';
import { scanOf } from '../editor/context';
import type { Text } from '@codemirror/state';
import { append, clear, h, icon, iconButton } from './dom';
import { openMenu } from './overlays';
import { buildMenuBar } from './menubar';
import { APP_NAME } from '../app/name';
import { workspace } from '../app/workspace';

export interface PanelDef {
  id: string;
  title: string;
  icon: string;
  /** `again`: drawn again because another document became active (not opened by the user just now). */
  render(el: HTMLElement, again?: boolean): void | (() => void);
}

const sidePanels: PanelDef[] = [];
const rightPanels: PanelDef[] = [];
let els: {
  app: HTMLElement;
  tabs: HTMLElement;
  docTitle: HTMLElement;
  sideTabs: HTMLElement;
  sideHead: HTMLElement;
  sideContent: HTMLElement;
  right: HTMLElement;
  status: HTMLElement;
  banners: HTMLElement;
  editors: HTMLElement;
  modes: HTMLElement;
  overlayHost: HTMLElement;
};
let sideCleanup: void | (() => void);
let rightCleanup: void | (() => void);

export function registerSidePanel(p: PanelDef) {
  sidePanels.push(p);
}

export function registerRightPanel(p: PanelDef) {
  rightPanels.push(p);
}

export function shellEls() {
  return els;
}

export function buildShell(root: HTMLElement) {
  // Open documents have a row of their own under the title bar. (Until 0.1.1 the tabs sat in the
  // title bar beside the menus, where three or four of them were already squeezed.)
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Open documents' });
  // A mouse wheel moves the row sideways when there are more tabs than fit.
  tabs.addEventListener(
    'wheel',
    (e) => {
      if (tabs.scrollWidth <= tabs.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      tabs.scrollLeft += e.deltaY;
      e.preventDefault();
    },
    { passive: false },
  );
  // (The view switch, Write / Read / Source or Table / Source…, sits on the tab row beside the
  // file it is for; until 4 Dec 2026 it was in the title bar.)
  const modes = h('div', { class: 'seg', role: 'group', 'aria-label': 'View mode' });
  const tabbar = h(
    'div',
    {
      class: 'tabbar',
      ondblclick: (e: MouseEvent) => {
        if (e.target === tabbar || e.target === tabs) run('file.new');
      },
    },
    tabs,
    iconButton('plus', 'New document (Ctrl+N)', () => run('file.new'), 'tab-new'),
    h('span', { class: 'grow' }),
    modes,
    iconButton('chevDown', 'All open documents', (e) => allTabsMenu(e.currentTarget as HTMLElement), 'tab-all'),
  );
  const docTitle = h('div', { class: 'titlebar-title' });
  const titlebar = h(
    'header',
    { class: 'titlebar' },
    iconButton('panelLeft', 'Show or hide the sidebar (Ctrl+\\)', () => run('view.sidebar')),
    buildMenuBar(),
    docTitle,
    iconButton('sparkles', 'AI helper (Ctrl+J)', () => run('ai.panel')),
    iconButton('command', 'All commands (Ctrl+Shift+P)', () => run('palette.commands')),
    iconButton('settings', 'Settings (Ctrl+,)', () => run('app.settings')),
  );

  // The sidebar's sections are a slim rail down the left edge (until 4 Dec 2026 a row of small
  // icons at the top of the sidebar): one icon under another, its name on hover, the one shown
  // marked. A click on the one shown folds the sidebar away; the rail stays.
  const sideTabs = h('nav', { class: 'rail', 'aria-label': 'Sidebar sections' });
  const sideHead = h('div', { class: 'side-head' });
  const sideContent = h('div', { class: 'side-content' });
  const sidebar = h('aside', { class: 'sidebar', 'aria-label': 'Sidebar' }, sideHead, sideContent);
  const banners = h('div', { class: 'banner-host' });
  const editors = h('div', { class: 'editors' });
  const empty = h(
    'div',
    { class: 'empty-state' },
    h('h1', null, APP_NAME),
    h('p', null, 'A calm home for your text files: notes, tables, data, settings, logs and code. Also PDFs to read, mark and change, and books, comics and pictures to read. Your files stay exactly as they are unless you change them.'),
    h(
      'div',
      { class: 'empty-actions' },
      h('button', { class: 'btn primary', onclick: () => run('file.openFolder') }, icon('folderOpen'), 'Open a folder'),
      h('button', { class: 'btn', onclick: () => run('file.open') }, icon('fileText'), 'Open a file'),
      h('button', { class: 'btn', onclick: () => run('file.new') }, icon('plus'), 'New document'),
    ),
    h('p', null, h('kbd', null, 'Ctrl'), ' ', h('kbd', null, 'P'), ' find a file   ', h('kbd', null, 'Ctrl'), ' ', h('kbd', null, 'Shift'), ' ', h('kbd', null, 'P'), ' all commands'),
  );
  const stage = h('main', { class: 'stage' }, tabbar, banners, editors, empty);
  const right = h('aside', { class: 'right-panel', 'aria-label': 'Side panel' });
  const leftResizer = h('div', { class: 'resizer left' });
  const rightResizer = h('div', { class: 'resizer right' });
  const body = h('div', { class: 'body' }, sideTabs, sidebar, leftResizer, stage, rightResizer, right);
  const status = h('footer', { class: 'status' });
  const overlayHost = h('div', { class: 'overlay-host' });
  const app = h('div', { class: 'app no-docs' }, titlebar, body, status, overlayHost);
  root.appendChild(app);
  els = { app, tabs, docTitle, sideTabs, sideHead, sideContent, right, status, banners, editors, modes, overlayHost };
  // A folder opened or closed: the sections that need one come or go.
  on('workspace:changed', () => renderSideTabs());

  drag(leftResizer, (dx, start) => setSetting('sidebarWidth', Math.max(190, Math.min(520, start + dx))), () => settings.sidebarWidth);
  drag(rightResizer, (dx, start) => setSetting('rightWidth', Math.max(260, Math.min(760, start - dx))), () => settings.rightWidth);

  // Calm chrome: controls fade while you type and return when the mouse moves.
  let typing = false;
  const wake = () => {
    if (typing) {
      typing = false;
      app.classList.remove('is-typing');
    }
  };
  window.addEventListener('mousemove', wake, { passive: true });
  window.addEventListener('blur', wake);
  on('doc:changed', (_doc: Doc, userEdit: boolean) => {
    if (userEdit && settings.calmChrome && !typing) {
      typing = true;
      app.classList.add('is-typing');
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.key === 'Escape') wake();
  });

  on('docs:changed', () => {
    renderTabs();
    renderStatus();
  });
  on('doc:active', () => {
    renderTabs();
    renderModes();
    renderStatus();
    renderBanners();
    refreshPanels();
  });
  on('doc:selection', debounce(renderStatus, 120));
  on('settings', (key: string) => key === 'zoom' && renderStatus());
  on('doc:changed', debounce(renderStatus, 250));
  on('doc:conflict', renderBanners);
  on('doc:outside', renderBanners);
  on('doc:mode', () => {
    renderModes();
    renderBanners();
    renderStatus();
  });
  on('pens:changed', renderStatus);
  // A PDF or a book says where the reader is ("Page 12 of 2,288") as the pages go by.
  on('rich:where', (d: Doc) => isReader(d) && d === active() && renderStatusSoon());
  on('settings', (key: string) => {
    if (['sidebar', 'sidebarWidth', 'rightWidth', 'sidebarTab', 'rightPanel', 'statusDetails'].includes(key)) applyLayout();
  });
  applyLayout();
  renderTabs();
  renderModes();
  renderStatus();
}

function drag(el: HTMLElement, move: (dx: number, start: number) => void, startValue: () => number) {
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const x0 = e.clientX;
    const start = startValue();
    el.classList.add('dragging');
    const onMove = (ev: MouseEvent) => move(ev.clientX - x0, start);
    const onUp = () => {
      el.classList.remove('dragging');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}

let shownSide = '';
let shownRight = '';

export function applyLayout() {
  const { app } = els;
  app.classList.toggle('no-sidebar', !settings.sidebar);
  app.classList.toggle('has-right', !!settings.rightPanel);
  app.classList.toggle('status-details', settings.statusDetails);
  app.style.setProperty('--sidebar-width', settings.sidebarWidth + 'px');
  app.style.setProperty('--right-width', settings.rightWidth + 'px');
  renderSideTabs();
  if (shownSide !== settings.sidebarTab || !settings.sidebar) renderSide();
  if (shownRight !== settings.rightPanel) renderRight();
}

/** Sections that need a folder open: not on the rail without one (Files stays: it offers to open one). */
const FOLDER_ONLY = new Set(['search', 'links', 'tags', 'changes', 'git']);
function renderSideTabs() {
  clear(els.sideTabs);
  for (const p of sidePanels) {
    if (!workspace.folder && FOLDER_ONLY.has(p.id)) continue;
    const shown = settings.sidebar && settings.sidebarTab === p.id;
    const b = iconButton(
      p.icon,
      p.title,
      () => {
        if (shown) return setSetting('sidebar', false);
        setSetting('sidebarTab', p.id);
        if (!settings.sidebar) setSetting('sidebar', true);
      },
      shown ? 'on' : '',
    );
    b.setAttribute('aria-pressed', String(shown));
    els.sideTabs.append(b);
  }
}

function renderSide(again = false) {
  if (typeof sideCleanup === 'function') sideCleanup();
  sideCleanup = undefined;
  clear(els.sideContent);
  shownSide = settings.sidebarTab;
  if (!settings.sidebar) {
    // Hidden, so nothing is drawn; shown again, its panel is drawn then. (It stayed empty: a
    // sidebar hidden and shown again, or one hidden at start-up, kept "already drawn".)
    shownSide = '';
    return;
  }
  const p = sidePanels.find((x) => x.id === settings.sidebarTab) ?? sidePanels[0];
  els.sideHead.textContent = p?.title ?? '';
  if (p) sideCleanup = p.render(els.sideContent, again);
}

function renderRight(again = false) {
  if (typeof rightCleanup === 'function') rightCleanup();
  rightCleanup = undefined;
  clear(els.right);
  shownRight = settings.rightPanel;
  const p = rightPanels.find((x) => x.id === settings.rightPanel);
  if (!p) return;
  const body = h('div', { class: 'panel-body' });
  els.right.append(
    h(
      'div',
      { class: 'panel-head' },
      icon(p.icon),
      h('span', null, p.title),
      h('span', { class: 'grow' }),
      ...rightPanels.filter((x) => x.id !== p.id).map((x) => iconButton(x.icon, x.title, () => setSetting('rightPanel', x.id))),
      iconButton('x', 'Close panel', () => setSetting('rightPanel', '')),
    ),
    body,
  );
  rightCleanup = p.render(body, again);
}

/** Re-render the open panels (after the active document changes). */
export function refreshPanels() {
  renderSide(true);
  renderRight(true);
}

export function showSide(id: string) {
  if (!settings.sidebar) setSetting('sidebar', true);
  if (settings.sidebarTab !== id) setSetting('sidebarTab', id);
  else renderSide();
}

export function toggleRight(id: string) {
  setSetting('rightPanel', settings.rightPanel === id ? '' : id);
}

export function showRight(id: string) {
  if (settings.rightPanel !== id) setSetting('rightPanel', id);
}

/** The name on a tab: the file name without ".md". Two files of the same name also show their folder. */
function tabLabel(d: Doc): { name: string; folder: string } {
  const name = d.title.replace(/\.(md|markdown)$/i, '');
  const twin = docs.some((o) => o !== d && o.title.toLowerCase() === d.title.toLowerCase());
  return { name, folder: twin && d.path ? basename(dirname(d.path)) : '' };
}

async function closeMany(list: Doc[]) {
  for (const d of list) if (docs.includes(d) && !(await closeDoc(d))) break; // "Cancel" on one question stops the rest
}

function tabMenu(d: Doc, x: number, y: number) {
  const i = docs.indexOf(d);
  const right = docs.slice(i + 1);
  const others = docs.filter((o) => o !== d);
  openMenu(x, y, [
    { label: 'Close', hint: 'Ctrl+W', run: () => closeDoc(d) },
    ...(others.length ? [{ label: 'Close the others', run: () => closeMany(others) }] : []),
    ...(right.length ? [{ label: 'Close tabs to the right', run: () => closeMany(right) }] : []),
    ...(docs.some((o) => !o.dirty) && docs.length > 1 ? [{ label: 'Close saved tabs', run: () => closeMany(docs.filter((o) => !o.dirty)) }] : []),
    ...(docs.length > 1 ? [{ label: 'Close all', run: () => closeMany([...docs]) }] : []),
    'sep' as const,
    ...(d.dirty ? [{ label: 'Save', hint: 'Ctrl+S', run: () => void saveDoc(d) }] : []),
    { label: d.path ? 'Copy path' : 'Copy name', run: () => navigator.clipboard?.writeText(d.path ?? d.title) },
    ...(d.path ? [{ label: 'Show in folder', run: () => void backend().showInFolder(d.path!) }] : []),
  ]);
}

/** The button at the end of the tab row: every open document by name, for when the row is too full to read. */
function allTabsMenu(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  const cur = active();
  openMenu(r.right - 240, r.bottom + 4, [
    ...docs.map((d) => {
      const { name, folder } = tabLabel(d);
      return { label: name + (folder ? ' · ' + folder : ''), icon: 'fileText', hint: d === cur ? '✓' : d.dirty ? '●' : '', run: () => activate(d) };
    }),
    'sep' as const,
    { label: 'New document', hint: 'Ctrl+N', run: () => run('file.new') },
    ...(docs.length > 1 ? [{ label: 'Close saved tabs', run: () => closeMany(docs.filter((o) => !o.dirty)) }, { label: 'Close all', run: () => closeMany([...docs]) }] : []),
  ]);
}

let dragged: Doc | null = null;
let shownActive: Doc | null = null;

function renderTabs() {
  const { tabs, app, docTitle } = els;
  clear(tabs);
  app.classList.toggle('no-docs', docs.length === 0);
  const cur = active();
  let activeEl: HTMLElement | null = null;
  for (const d of docs) {
    const { name, folder } = tabLabel(d);
    const tab = h(
      'div',
      {
        class: 'tab' + (d === cur ? ' active' : '') + (d.dirty ? ' dirty' : ''),
        role: 'tab',
        tabindex: d === cur ? '0' : '-1',
        draggable: 'true',
        'aria-selected': String(d === cur),
        title: (d.path ?? d.title) + (d.dirty ? '\nNot saved yet' : ''),
        onclick: () => activate(d),
        onauxclick: (e: MouseEvent) => {
          if (e.button === 1) closeDoc(d);
        },
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          tabMenu(d, e.clientX, e.clientY);
        },
        onkeydown: (e: KeyboardEvent) => {
          // Left and Right walk along the row, as in any row of tabs.
          const i = docs.indexOf(d);
          const next = e.key === 'ArrowRight' ? docs[i + 1] : e.key === 'ArrowLeft' ? docs[i - 1] : e.key === 'Home' ? docs[0] : e.key === 'End' ? docs[docs.length - 1] : null;
          if (next && next !== d) {
            e.preventDefault();
            activate(next);
            requestAnimationFrame(() => (els.tabs.querySelector('.tab.active') as HTMLElement | null)?.focus());
          } else if (e.key === 'Delete') closeDoc(d);
        },
        // Drag a tab along the row to put the documents in another order.
        ondragstart: (e: DragEvent) => {
          dragged = d;
          e.dataTransfer?.setData('text/x-lampnote-tab', String(d.id));
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          tab.classList.add('dragging');
        },
        ondragend: () => {
          dragged = null;
          els.tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after'));
        },
        ondragover: (e: DragEvent) => {
          if (!dragged || dragged === d) return;
          e.preventDefault();
          const box = tab.getBoundingClientRect();
          const after = e.clientX > box.left + box.width / 2;
          tab.classList.toggle('drop-after', after);
          tab.classList.toggle('drop-before', !after);
        },
        ondragleave: () => tab.classList.remove('drop-before', 'drop-after'),
        ondrop: (e: DragEvent) => {
          if (!dragged || dragged === d) return;
          e.preventDefault();
          const box = tab.getBoundingClientRect();
          const after = e.clientX > box.left + box.width / 2;
          const moving = dragged;
          docs.splice(docs.indexOf(moving), 1);
          docs.splice(docs.indexOf(d) + (after ? 1 : 0), 0, moving);
          dragged = null;
          emit('docs:changed');
        },
      },
      icon(d.kind.reader ? (d.kind.id === 'comic' || d.kind.id === 'picture' ? 'image' : 'book') : 'fileText', 14),
      h('span', { class: 'tab-name' }, name, folder ? h('span', { class: 'tab-folder' }, folder) : null),
      h(
        'button',
        {
          class: 'tab-close',
          tabindex: '-1',
          title: d.dirty ? 'Not saved yet. Close (Ctrl+W)' : 'Close (Ctrl+W)',
          'aria-label': 'Close ' + d.title,
          onclick: (e: MouseEvent) => {
            e.stopPropagation();
            closeDoc(d);
          },
        },
        h('span', { class: 'tab-dot' }),
        icon('x', 13),
      ),
    );
    if (d === cur) activeEl = tab;
    tabs.append(tab);
  }
  // Bring the tab in front into view, but only when another document came to the front:
  // the row must not jump while a tab further along is being looked at.
  if (activeEl && cur !== shownActive) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  shownActive = cur;
  docTitle.textContent = cur ? tabLabel(cur).name : '';
  docTitle.title = cur?.path ?? '';
  backend().setWindow({ title: cur ? `${cur.title} — ${APP_NAME}` : APP_NAME }).catch(() => {});
}

function renderModes() {
  const { modes } = els;
  clear(modes);
  const cur = active();
  const mode = cur?.handle.reviewing ? 'review' : (cur?.handle.mode ?? 'live');
  const btn = (id: string, label: string, title: string) =>
    h('button', { class: mode === id ? 'on' : '', title, 'aria-pressed': String(mode === id), onclick: () => run('view.mode', id) }, label);
  const views = cur?.kind.views ?? [];
  modes.append(...views.map(([id, label, title]) => btn(id, label, title)));
  // One view means nothing to switch: no buttons.
  modes.style.visibility = cur && views.length > 1 ? 'visible' : 'hidden';
}

export function renderBanners() {
  const { banners } = els;
  clear(banners);
  const d = active();
  if (!d) return;
  if (d.conflict !== null) {
    banners.append(
      h(
        'div',
        { class: 'banner warn', role: 'alert' },
        icon('shield'),
        h('span', { class: 'grow' }, 'This file changed on disk while you had unsaved edits, and the two versions overlap.'),
        h('button', { class: 'btn small', onclick: () => run('review.conflict') }, 'Compare'),
        h('button', { class: 'btn small', onclick: () => resolveConflict(d, 'mine') }, 'Keep mine'),
        h('button', { class: 'btn small', onclick: () => resolveConflict(d, 'disk') }, 'Use the disk version'),
      ),
    );
  }
  if (d.encodingBlocked) {
    banners.append(
      h(
        'div',
        { class: 'banner warn', role: 'alert' },
        icon('shield'),
        h('span', { class: 'grow' }, 'This file is in an older text encoding that cannot store some of the characters now in it (Telugu, for example). Nothing has been written since they were added.'),
        h('button', { class: 'btn small primary', onclick: () => run('file.toUtf8') }, 'Save as UTF-8'),
      ),
    );
  }
  if (d.handle.reviewing && d.review) {
    banners.append(
      h(
        'div',
        { class: 'banner' },
        icon('history'),
        h('span', { class: 'grow' }, d.review.label + ' Green is new, red is what was there before. Use the buttons beside each change.'),
        h('button', { class: 'btn small', onclick: () => run('review.acceptAll') }, 'Keep everything'),
        h('button', { class: 'btn small', onclick: () => run('review.rejectAll') }, 'Undo everything'),
        h('button', { class: 'btn small primary', onclick: () => run('review.stop') }, 'Done'),
      ),
    );
  } else if (d.outsideChanges > 0 && hasFresh(d.view.state)) {
    banners.append(
      h(
        'div',
        { class: 'banner' },
        icon('refresh'),
        // A table, a tree or a log has no bars beside lines: there, "Review changes" shows the text with them.
        h('span', { class: 'grow' }, richShown(d) ? 'Another program changed this file. “Review changes” shows what changed, in the text.' : 'Another program changed this file. The changed lines have a bar beside them.'),
        h('button', { class: 'btn small', onclick: () => run('review.outside') }, 'Review changes'),
        h('button', { class: 'btn small', onclick: () => markSeen(d) }, 'Mark as seen'),
      ),
    );
  }
}

const SYNTAX_NAMES: Record<string, string> = { yaml: 'YAML', toml: 'TOML', ini: 'INI', properties: 'properties', env: '.env' };

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(1) + ' GB';
  if (bytes >= 1024 ** 2) return Math.round(bytes / 1024 ** 2) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

// Words in plain text (not Markdown). A big file is counted a slice at a time between frames, so
// typing never waits for it; the figure from a moment ago shows meanwhile.
const wordCounts = new WeakMap<Doc, { text: Text; words: number | null; stop?: () => void }>();

function wordsInLine(line: string): number {
  let n = 0;
  let inWord = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    const space = c === 32 || c === 9 || c === 13 || c === 160 || c === 0x3000 || (c >= 0x2000 && c <= 0x200a);
    if (!space && !inWord) n++;
    inWord = !space;
  }
  return n;
}

function plainWords(d: Doc): number | null {
  const text = d.view.state.doc;
  const old = wordCounts.get(d);
  if (old?.text === text) return old.words;
  old?.stop?.();
  if (text.length < 1_000_000) {
    let words = 0;
    for (const line of text.iterLines()) words += wordsInLine(line);
    wordCounts.set(d, { text, words });
    return words;
  }
  const entry: { text: Text; words: number | null; stop?: () => void } = { text, words: old?.words ?? null };
  const lines = text.iterLines();
  let words = 0;
  let timer = 0;
  const slice = () => {
    const end = performance.now() + 8;
    while (performance.now() < end) {
      for (let k = 0; k < 2000; k++) {
        const next = lines.next();
        if (next.done) {
          entry.words = words;
          entry.stop = undefined;
          if (active() === d) renderStatus();
          return;
        }
        words += wordsInLine(next.value);
      }
    }
    timer = window.setTimeout(slice, 16);
  };
  entry.stop = () => clearTimeout(timer);
  timer = window.setTimeout(slice, 300);
  wordCounts.set(d, entry);
  return entry.words;
}

let statusFrame = 0;
function renderStatusSoon() {
  if (!statusFrame) statusFrame = requestAnimationFrame(() => {
    statusFrame = 0;
    renderStatus();
  });
}

function renderStatus() {
  const { status } = els;
  clear(status);
  const d = active();
  if (!d) return;
  // A PDF, a book, a comic, a picture: what it is and where the reader is; nothing about saving.
  if (isReader(d)) {
    append(status, [
      h('span', { class: 'status-kind status-tech', title: d.kind.id === 'pdf' ? 'Changed only when you save a change, and only by adding to its end' : 'Only read: Lampnote never changes this file' }, d.kind.name),
      h('span', null, richViewOf(d)?.status?.() ?? ''),
      ...pens.map((pen) => h('span', { role: 'button', class: 'status-pen', style: `--pen-color: var(--pen-${pen.color})`, title: `“${pen.word}” is lit up. Click to put this pen away.`, onclick: () => togglePen(pen.word) }, pen.word.length > 18 ? pen.word.slice(0, 17) + '…' : pen.word)),
      h('span', { class: 'grow' }),
      d.kind.id === 'pdf'
        ? h('span', { title: "A saved change is added to the end of the file; the PDF's menu (☰) → Earlier saves goes back" }, d.dirty ? 'Unsaved changes' : 'Saved')
        : h('span', { title: 'Lampnote has no way to write this file' }, 'Read only'),
      h('span', { role: 'button', class: 'status-zoom' + (settings.zoom === 100 ? ' status-tech' : ''), title: 'Zoom of the whole window (the pages have their own, beside the page number). Click to change.', onclick: (e: MouseEvent) => run('view.zoomMenu', { x: e.clientX - 40, y: e.clientY }) }, `Window ${settings.zoom}%`),
    ]);
    return;
  }
  const state = d.view.state;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const eol = state.field(eolField);
  const big = largeOf(d);
  const left: (HTMLElement | null)[] = [];
  // What kind of file this is, and a way to see it as another ("Show as…").
  const syntax = d.kind.syntax ? ` (${SYNTAX_NAMES[d.kind.syntax]})` : d.kind.id === 'code' && d.path ? ` (${extname(d.path).slice(1) || basename(d.path)})` : '';
  left.push(
    h(
      'span',
      big
        ? { class: 'status-kind status-tech', title: 'A very large file: Lampnote reads only the part on screen' }
        : { role: 'button', class: 'status-kind status-tech', title: 'What kind of file this is. Click to show it as another kind.', onclick: (e: MouseEvent) => run('view.showAs', { x: e.clientX - 20, y: e.clientY }) },
      d.kind.name + syntax,
    ),
  );
  if (big) {
    left.push(h('span', null, `${formatSize(big.info.size)} · shown in parts`));
  } else if (d.kind.prose) {
    const words = d.kind.id === 'markdown' ? scanOf(state).words : plainWords(d);
    // A huge selection is counted only when it is small enough to count at once.
    const selected = sel.empty || sel.to - sel.from > 2_000_000 ? '' : ` · ${state.sliceDoc(sel.from, sel.to).trim().split(/\s+/).filter(Boolean).length} selected`;
    const goal = settings.wordGoal > 0 ? ` / ${settings.wordGoal}` : '';
    if (words !== null) {
      left.push(
        h('span', { role: 'button', title: 'Word count. Click to set a goal.', onclick: () => run('write.goal') }, `${words.toLocaleString()}${goal} ${goal || words !== 1 ? 'words' : 'word'}${selected}`),
        h('span', null, `${Math.max(1, Math.round(words / 230))} min read`),
      );
    } else left.push(h('span', null, 'Counting words…'));
    left.push(h('span', { class: 'status-tech' }, `Line ${line.number}, column ${sel.head - line.from + 1}`));
  } else {
    left.push(h('span', { class: 'status-tech' }, `${state.doc.lines.toLocaleString()} lines`));
    // In a table or a tree the view says where you are; in the text, the line and column do.
    if (!richShown(d)) left.push(h('span', { class: 'status-tech' }, `Line ${line.number}, column ${sel.head - line.from + 1}`));
  }
  // Marker pens in use: each word in its colour; a click puts that pen away.
  for (const pen of pens) {
    left.push(h('span', { role: 'button', class: 'status-pen', style: `--pen-color: var(--pen-${pen.color})`, title: `“${pen.word}” is lit up. Click to put this pen away.`, onclick: () => togglePen(pen.word) }, pen.word.length > 18 ? pen.word.slice(0, 17) + '…' : pen.word));
  }
  const unsaved = big ? editCount(big) > 0 : d.dirty;
  append(status, [
    ...left,
    h('span', { class: 'grow' }),
    d.conflict !== null || d.encodingBlocked ? h('span', { style: { color: 'var(--warn)' } }, 'Needs your choice') : null,
    h('span', null, unsaved ? (!big && settings.autosave && d.path && !d.encodingBlocked && d.conflict === null ? 'Saving…' : 'Not saved') : d.path ? 'Saved' : 'New'),
    big ? null : h('span', { class: 'status-tech', title: 'Line endings are kept exactly as the file has them' }, describeEol(eol.dominant) + (eol.marks.size ? ' (mixed)' : '')),
    h(
      'span',
      { role: 'button', class: 'status-zoom' + (settings.zoom === 100 ? ' status-tech' : ''), title: 'Zoom. Click to change (Ctrl+Shift+= and Ctrl+Shift+-, or Ctrl + mouse wheel).', onclick: (e: MouseEvent) => run('view.zoomMenu', { x: e.clientX - 40, y: e.clientY }) },
      `${settings.zoom}%`,
    ),
    h('span', { class: 'status-tech', title: 'Text encoding' }, (d.encoding === 'utf8' ? 'UTF-8' : d.encoding === 'latin1' ? 'Bytes kept' : 'UTF-16') + (d.bom ? ' BOM' : '')),
  ]);
}

// ---------- theme ----------

let customStyle: HTMLStyleElement | null = null;

export function applyTheme() {
  const root = document.documentElement;
  const dark = isDark();
  root.dataset.theme = activeTheme();
  root.dataset.dark = String(dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.style.setProperty('--font-size', settings.fontSize + 'px');
  root.style.setProperty('--line-height', String(settings.lineHeight));
  root.style.setProperty('--line-chars', String(settings.lineWidth));
  root.style.setProperty('--para-space', String(settings.paragraphSpacing));
  root.dataset.width = settings.textWidth;
  root.dataset.tables = settings.tableStyle;
  root.dataset.typewriter = String(settings.typewriter);
  if (settings.fontBody) root.style.setProperty('--font-body', `'${settings.fontBody.replace(/'/g, '')}', var(--font-serif)`);
  else root.style.removeProperty('--font-body');
  if (settings.fontMono) root.style.setProperty('--font-mono', `'${settings.fontMono.replace(/'/g, '')}', Consolas, monospace`);
  else root.style.removeProperty('--font-mono');
  root.classList.toggle('show-authorship', settings.showAuthorship);
  if (!customStyle) {
    customStyle = document.createElement('style');
    customStyle.id = 'custom-css';
    document.head.appendChild(customStyle);
  }
  customStyle.textContent = runtime.safeMode ? '' : settings.customCss;
  const cs = getComputedStyle(root);
  backend()
    .setWindow({ dark, background: cs.getPropertyValue('--bg').trim(), foreground: cs.getPropertyValue('--muted').trim() })
    .catch(() => {});
  for (const d of docs) d.handle.refresh();
  emit('theme');
}
