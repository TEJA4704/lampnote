// The menu bar in the title bar: File, Edit, Paragraph, Format, View, Themes,
// Tools, Help. Every entry runs a named command from app/commands.ts, so the
// menus, the command palette and the keyboard shortcuts can never disagree.
//
// Mouse: click a menu, move across to switch, click an entry.
// Keyboard: Alt lights the bar, Alt+letter opens a menu, arrows move,
// Enter runs, Escape closes. The text cursor never leaves the document.

import { backend } from '../backend/api';
import { on } from '../app/bus';
import { available, commands, register, run } from '../app/commands';
import { active } from '../app/docs';
import { richShown, richViewOf } from '../kinds/host';
import { APP_NAME } from '../app/name';
import { activeTheme, runtime, setSetting, settings } from '../app/settings';
import { THEMES, themeCommandId } from '../app/themes';
import { ZOOM_MENU_STEPS } from './zoom';
import { h, icon } from './dom';
import { openModal, overlayOpen } from './overlays';

type Item =
  | 'sep'
  | { cmd: string; label?: string; hint?: string; checked?: () => boolean }
  | { label: string; sub: Item[] };

interface TopMenu {
  label: string;
  /** The letter Alt opens this menu with. */
  key: string;
  items: () => Item[];
}

const c = (cmd: string, label?: string, hint?: string, checked?: () => boolean): Item => ({ cmd, label, hint, checked });
const t = (cmd: string, label: string, checked: () => boolean, hint?: string): Item => ({ cmd, label, hint, checked });

const mode = () => {
  const d = active();
  return d ? (d.handle.reviewing ? 'review' : d.handle.mode) : '';
};

const MENUS: TopMenu[] = [
  {
    label: 'File',
    key: 'f',
    items: () => [
      c('file.new'),
      c('file.open'),
      c('file.openFolder'),
      c('palette.files'),
      'sep',
      c('file.save'),
      c('file.saveAs'),
      c('file.saveAll'),
      'sep',
      c('file.rename'),
      c('file.reveal'),
      c('file.copyPath'),
      c('file.toUtf8'),
      'sep',
      {
        label: 'Export',
        sub: [c('share.pdf'), c('share.html'), c('share.docx'), c('share.epub'), c('share.latex'), c('share.odt'), 'sep', c('share.bundle'), c('share.copyRich')],
      },
      c('share.check'),
      c('share.present'),
      'sep',
      c('history.show'),
      c('changes.show'),
      'sep',
      c('app.settings'),
      'sep',
      c('file.close'),
      c('app.quit'),
    ],
  },
  {
    label: 'Edit',
    key: 'e',
    items: () => [
      c('edit.undo', undefined, 'Ctrl+Z'),
      c('edit.redo', undefined, 'Ctrl+Y'),
      'sep',
      c('edit.cut', undefined, 'Ctrl+X'),
      c('edit.copy', undefined, 'Ctrl+C'),
      c('edit.paste', undefined, 'Ctrl+V'),
      c('edit.pastePlain', undefined, 'Ctrl+Shift+V'),
      c('edit.selectAll', undefined, 'Ctrl+A'),
      'sep',
      c('edit.find', undefined, 'Ctrl+F'),
      c('search.folder'),
      c('palette.headings'),
      'sep',
      c('refactor.heading'),
      'sep',
      c('review.comment'),
      c('notes.add'),
      {
        label: 'Suggestions',
        sub: [c('review.suggestInsert'), c('review.suggestDelete'), c('review.suggestReplace'), 'sep', c('review.acceptSuggestions'), c('review.rejectSuggestions')],
      },
    ],
  },
  {
    label: 'Paragraph',
    key: 'p',
    items: () => [
      c('edit.h1', undefined, 'Ctrl+1'),
      c('edit.h2', undefined, 'Ctrl+2'),
      c('edit.h3', undefined, 'Ctrl+3'),
      c('edit.paragraph', undefined, 'Ctrl+0'),
      'sep',
      c('edit.bullets', undefined, 'Ctrl+Shift+]'),
      c('edit.numbers', undefined, 'Ctrl+Shift+['),
      c('edit.tasks', undefined, 'Ctrl+Shift+X'),
      c('edit.quote', undefined, 'Ctrl+Shift+Q'),
      'sep',
      c('insert.table', undefined, 'Ctrl+T'),
      c('insert.code', undefined, 'Ctrl+Shift+K'),
      c('insert.math', undefined, 'Ctrl+Shift+M'),
      c('insert.diagram'),
      c('chart.insert'),
      c('image.insert'),
      'sep',
      c('insert.rule'),
      c('insert.toc'),
      c('insert.footnote'),
      c('insert.note'),
      c('insert.warning'),
    ],
  },
  {
    label: 'Format',
    key: 'o',
    items: () => [
      c('edit.bold', undefined, 'Ctrl+B'),
      c('edit.italic', undefined, 'Ctrl+I'),
      c('edit.strike', undefined, 'Alt+Shift+5'),
      c('edit.highlight', undefined, 'Ctrl+Shift+H'),
      c('edit.code', undefined, 'Ctrl+Shift+`'),
      'sep',
      c('edit.link', undefined, 'Ctrl+K'),
    ],
  },
  {
    label: 'View',
    key: 'v',
    items: () => [
      // Markdown has three views; a table, a tree or a log has its own names for them.
      ...(active() && active()!.kind.id !== 'markdown'
        ? active()!.kind.views.length > 1
          ? active()!.kind.views.map(([m, label]) => t(`view.${m === 'live' ? 'live' : m === 'read' ? 'read' : 'source'}`, `${label} view`, () => mode() === m))
          : []
        : [
            t('view.live', 'Writing view (live preview)', () => mode() === 'live'),
            t('view.read', 'Reading view', () => mode() === 'read'),
            t('view.source', 'Source view (plain Markdown)', () => mode() === 'source'),
          ]),
      c('view.showAs'),
      t('view.valueBar', 'Value bar (the whole cell or value in hand)', () => settings.valueBar),
      'sep',
      {
        label: 'Finding your way',
        sub: [c('places.list'), c('places.pin'), c('places.clearPins'), 'sep', c('pens.toggle'), c('pens.clear'), 'sep', c('view.split')],
      },
      'sep',
      t('view.sidebar', 'Sidebar', () => settings.sidebar),
      {
        label: 'Sidebar panels',
        sub: [c('files.show'), c('outline.show'), c('links.show'), c('tags.show'), c('links.graph'), c('git.show')],
      },
      c('view.mindmap'),
      c('share.github'),
      'sep',
      {
        label: 'Text width',
        sub: [
          t('view.widthFull', 'Fill the window', () => settings.textWidth === 'full'),
          t('view.widthWide', 'Wide column in the centre', () => settings.textWidth === 'wide'),
          t('view.widthColumn', 'Narrow reading column', () => settings.textWidth === 'column'),
          'sep',
          c('view.width', 'Step to the next width'),
        ],
      },
      {
        label: 'Markdown symbols',
        sub: [
          t('view.syntaxHidden', 'Hidden until the cursor is on them', () => settings.syntax === 'hidden'),
          t('view.syntaxDimmed', 'Always shown, dimmed', () => settings.syntax === 'dimmed'),
          t('view.syntaxShown', 'Always shown', () => settings.syntax === 'shown'),
        ],
      },
      t('view.focus', 'Focus mode (dim other paragraphs)', () => settings.focusMode),
      t('view.typewriter', 'Typewriter mode (keep the cursor centred)', () => settings.typewriter),
      t('view.numbers', 'Section numbers', () => settings.sectionNumbers),
      t('view.authorship', 'Who wrote what', () => settings.showAuthorship),
      'sep',
      c('view.narrow'),
      c('view.widen'),
      c('view.foldAll'),
      c('view.unfoldAll'),
      'sep',
      {
        label: 'Zoom (the whole window)',
        sub: [
          c('view.zoomIn'),
          c('view.zoomOut'),
          c('view.zoomReset', 'Actual size (100%)'),
          'sep',
          ...ZOOM_MENU_STEPS.map((s) => t(`view.zoom${s}`, `${s}%`, () => settings.zoom === s)),
          t('view.zoomCustom', 'Custom…', () => !ZOOM_MENU_STEPS.includes(settings.zoom)),
        ],
      },
      c('view.bigger'),
      c('view.smaller'),
      c('view.fullscreen'),
      'sep',
      t('view.menubar', 'Menu bar as one button', () => !settings.menuBar),
    ],
  },
  {
    label: 'Themes',
    key: 't',
    items: () => [
      ...THEMES.filter((th) => !th.dark).map((th) => t(themeCommandId(th.id), `${th.name}  ·  ${th.blurb}`, () => activeTheme() === th.id)),
      'sep',
      ...THEMES.filter((th) => th.dark).map((th) => t(themeCommandId(th.id), `${th.name}  ·  ${th.blurb}`, () => activeTheme() === th.id)),
      'sep',
      t('theme.auto', 'Follow Windows light and dark', () => settings.appearance === 'auto'),
      'sep',
      c('app.pluginsFolder', 'Open the themes and plugins folder'),
    ],
  },
  {
    label: 'Tools',
    key: 's',
    items: () => [
      {
        label: 'AI helper',
        sub: [c('ai.panel'), c('ai.ask'), c('ai.improve'), c('ai.shorten'), c('ai.fix'), c('ai.continue'), c('ai.comments'), 'sep', c('ai.off')],
      },
      c('read.aloud'),
      c('read.stop'),
      'sep',
      t('write.grammar', 'Grammar check', () => settings.grammar),
      c('write.goal'),
      'sep',
      c('review.saved'),
      c('review.git'),
      c('review.outside'),
      'sep',
      c('folder.compat'),
    ],
  },
  {
    label: 'Help',
    key: 'h',
    items: () => [c('palette.commands'), 'sep', c('app.about')],
  },
];

/** Menu entries that name a command which does not exist (a spelling slip). Used by the automated checks. */
export function missingMenuCommands(): string[] {
  const missing: string[] = [];
  const walk = (items: Item[]) => {
    for (const it of items) {
      if (it === 'sep') continue;
      if ('sub' in it) walk(it.sub);
      else if (!commands.has(it.cmd)) missing.push(it.cmd);
    }
  };
  for (const m of MENUS) walk(m.items());
  return missing;
}

// ---------- state ----------

interface Level {
  el: HTMLElement;
  rows: HTMLElement[];
  at: number;
}

let bar: HTMLElement;
let topButtons: HTMLButtonElement[] = [];
let compactButton: HTMLButtonElement;
/** Index of the lit top menu, or -1 when the bar is asleep. */
let top = -1;
/** Open dropdowns, the outermost first. Empty while the bar is only lit. */
let levels: Level[] = [];
let altAlone = false;

const isCompact = () => getComputedStyle(compactButton).display !== 'none';

function closeLevels(from = 0) {
  clearTimeout(switchTimer);
  for (const l of levels.splice(from)) l.el.remove();
}

/** A menu with nothing that applies to the file in front (Paragraph on a PDF) is not shown. */
function refreshTops() {
  MENUS.forEach((m, i) => {
    if (topButtons[i]) topButtons[i].hidden = !visible(m.items()).length;
  });
}
const shown = (i: number) => !topButtons[i]?.hidden;

function closeAll() {
  closeLevels();
  top = -1;
  paintBar();
}

function paintBar() {
  topButtons.forEach((b, i) => b.classList.toggle('on', i === top));
  compactButton.classList.toggle('on', top === -2);
  bar.classList.toggle('lit', top !== -1);
}

function visible(items: Item[]): Item[] {
  // Drop entries whose command does not exist in this build, or does nothing for the file in
  // front (Bold on a PDF, Fold all sections on a book), then tidy the dividers.
  const kept = items.filter((it) => it === 'sep' || 'sub' in it || (commands.has(it.cmd) && available(commands.get(it.cmd)!)));
  const out: Item[] = [];
  for (const it of kept) {
    if (it === 'sep' && (!out.length || out[out.length - 1] === 'sep')) continue;
    if (it !== 'sep' && 'sub' in it && !visible(it.sub).length) continue;
    out.push(it);
  }
  while (out[out.length - 1] === 'sep') out.pop();
  return out;
}

function choose(it: Exclude<Item, 'sep'>, depth: number, row: HTMLElement, byKeyboard: boolean) {
  if ('sub' in it) {
    openSub(it.sub, depth, row, byKeyboard);
    return;
  }
  const cmd = commands.get(it.cmd);
  if (!cmd || !available(cmd)) return;
  closeAll();
  run(it.cmd);
}

function buildLevel(items: Item[], depth: number): Level {
  const el = h('div', { class: 'menu menubar-drop', role: 'menu', onmousedown: (e: MouseEvent) => e.preventDefault() });
  const level: Level = { el, rows: [], at: -1 };
  for (const it of visible(items)) {
    if (it === 'sep') {
      el.append(h('div', { class: 'menu-sep' }));
      continue;
    }
    const leaf = 'sub' in it ? null : it;
    const cmd = leaf ? commands.get(leaf.cmd) : undefined;
    const off = !!cmd && !available(cmd);
    const label = leaf ? (leaf.label ?? cmd!.title.replace(/^_/, '')) : (it as { label: string }).label;
    const hint = leaf ? (leaf.hint ?? cmd!.keys?.split(/,\s+/)[0]?.trim() ?? '') : '';
    const ticked = !!leaf?.checked?.();
    const row = h(
      'div',
      {
        class: 'menu-item' + (off ? ' off' : ''),
        role: leaf?.checked ? 'menuitemcheckbox' : 'menuitem',
        'aria-checked': leaf?.checked ? String(ticked) : null,
        'aria-disabled': off ? 'true' : null,
        'aria-haspopup': leaf ? null : 'menu',
      },
      h('span', { class: 'menu-tick' }, ticked ? icon('check', 14) : null),
      h('span', null, label),
      leaf ? (hint ? h('span', { class: 'hint' }, hint) : null) : h('span', { class: 'hint' }, icon('chevRight', 14)),
    );
    const index = level.rows.length;
    (row as any)._item = it;
    row.addEventListener('mouseenter', () => {
      setAt(depth, index);
      clearTimeout(switchTimer);
      // A submenu is open and the pointer crosses other rows on its way there (people move
      // across at a slant): the switch waits a moment, and is let go if the pointer arrives.
      const open = levels[depth + 1];
      const switching = !!open && (open as any)._from !== row;
      const go = () => {
        if ('sub' in it) openSub(it.sub, depth, row, false);
        else closeLevels(depth + 1);
      };
      if (switching) switchTimer = window.setTimeout(go, SWITCH_GRACE_MS);
      else go();
    });
    row.addEventListener('click', () => choose(it, depth, row, false));
    level.rows.push(row);
    el.append(row);
  }
  return level;
}

function place(el: HTMLElement, x: number, y: number, flipX?: number) {
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  let left = x;
  if (left + r.width > window.innerWidth - 8) left = flipX !== undefined ? flipX - r.width : window.innerWidth - r.width - 8;
  el.style.left = Math.max(6, left) + 'px';
  el.style.top = Math.max(6, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
}

function setAt(depth: number, index: number) {
  const l = levels[depth];
  if (!l) return;
  l.rows.forEach((r, i) => r.classList.toggle('at', i === index));
  l.at = index;
  l.rows[index]?.scrollIntoView({ block: 'nearest' });
}

/** How long a submenu stays while the pointer crosses other rows on its way to it. */
const SWITCH_GRACE_MS = 260;
let switchTimer = 0;

function openSub(items: Item[], depth: number, row: HTMLElement, byKeyboard: boolean) {
  if (levels[depth + 1] && (levels[depth + 1] as any)._from === row) return;
  closeLevels(depth + 1);
  const level = buildLevel(items, depth + 1);
  (level as any)._from = row;
  // The pointer has reached this submenu: a switch waiting for it is let go.
  level.el.addEventListener('mouseenter', () => clearTimeout(switchTimer));
  levels.push(level);
  const r = row.getBoundingClientRect();
  place(level.el, r.right + 2, r.top - 5, r.left - 2);
  if (byKeyboard) setAt(depth + 1, 0);
}

function openTop(index: number, byKeyboard: boolean) {
  closeLevels();
  top = index;
  paintBar();
  const compact = index === -2;
  const items: Item[] = compact ? MENUS.map((m) => ({ label: m.label, sub: m.items() })) : MENUS[index].items();
  const level = buildLevel(items, 0);
  levels.push(level);
  const r = (compact ? compactButton : topButtons[index]).getBoundingClientRect();
  place(level.el, r.left, r.bottom + 3);
  if (byKeyboard) setAt(0, 0);
}

function step(delta: number) {
  const l = levels[levels.length - 1];
  if (!l || !l.rows.length) return;
  setAt(levels.length - 1, (l.at + delta + l.rows.length * 2) % l.rows.length);
}

function stepTop(delta: number, open: boolean) {
  if (top === -2) return;
  let next = (top + delta + MENUS.length) % MENUS.length;
  for (let k = 0; k < MENUS.length && !shown(next); k++) next = (next + delta + MENUS.length) % MENUS.length;
  if (open) openTop(next, true);
  else {
    top = next;
    paintBar();
  }
}

function onKey(e: KeyboardEvent) {
  // Asleep: only Alt and Alt+letter matter.
  if (top === -1) {
    if (overlayOpen()) return;
    if (e.key === 'Alt') {
      altAlone = !e.repeat && !e.ctrlKey && !e.shiftKey;
      return;
    }
    altAlone = false;
    if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && /^Key[A-Z]$/.test(e.code)) {
      const i = MENUS.findIndex((m) => m.key === e.code.slice(3).toLowerCase());
      if (i >= 0 && (isCompact() || shown(i))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (isCompact()) openTop(-2, true);
        else openTop(i, true);
      }
    }
    return;
  }

  // Awake: the menus take every key until they close.
  e.preventDefault();
  e.stopImmediatePropagation();
  const open = levels.length > 0;
  const l = levels[levels.length - 1];
  switch (e.key) {
    case 'Escape':
      if (levels.length > 1) closeLevels(levels.length - 1);
      else closeAll();
      return;
    case 'Alt':
      if (!e.repeat) closeAll();
      return;
    case 'ArrowDown':
      if (!open) openTop(top, true);
      else step(1);
      return;
    case 'ArrowUp':
      if (!open) openTop(top, true);
      else step(-1);
      return;
    case 'Home':
      if (open) setAt(levels.length - 1, 0);
      return;
    case 'End':
      if (open && l) setAt(levels.length - 1, l.rows.length - 1);
      return;
    case 'ArrowRight': {
      const row = l?.rows[l.at];
      const it = row && ((row as any)._item as Exclude<Item, 'sep'>);
      if (it && 'sub' in it) openSub(it.sub, levels.length - 1, row!, true);
      else stepTop(1, open);
      return;
    }
    case 'ArrowLeft':
      if (levels.length > 1) closeLevels(levels.length - 1);
      else stepTop(-1, open);
      return;
    case 'Enter':
    case ' ': {
      if (!open) return openTop(top, true);
      const row = l?.rows[l.at];
      if (row) choose((row as any)._item, levels.length - 1, row, true);
      return;
    }
  }
  if (e.key.length === 1 && !e.ctrlKey) {
    const ch = e.key.toLowerCase();
    if (!open) {
      const i = MENUS.findIndex((m) => m.key === ch);
      if (i >= 0 && top !== -2) openTop(i, true);
      return;
    }
    // Jump to the next entry that starts with this letter.
    const n = l.rows.length;
    for (let k = 1; k <= n; k++) {
      const i = (l.at + k + n) % n;
      if ((l.rows[i].children[1].textContent ?? '').trim().toLowerCase().startsWith(ch)) return setAt(levels.length - 1, i);
    }
  }
}

function onKeyUp(e: KeyboardEvent) {
  if (e.key !== 'Alt' || !altAlone) return;
  altAlone = false;
  if (top !== -1 || overlayOpen()) return;
  e.preventDefault();
  top = isCompact() ? -2 : 0;
  paintBar();
  if (top === -2) openTop(-2, true);
}

/** Underline the letter that Alt opens the menu with. */
function labelWithKey(m: TopMenu): (Node | string)[] {
  const i = m.label.toLowerCase().indexOf(m.key);
  if (i < 0) return [m.label];
  return [m.label.slice(0, i), h('u', null, m.label[i]), m.label.slice(i + 1)];
}

export function buildMenuBar(): HTMLElement {
  topButtons = MENUS.map((m, i) =>
    h(
      'button',
      {
        class: 'menubar-btn',
        role: 'menuitem',
        'aria-haspopup': 'menu',
        onmousedown: (e: MouseEvent) => {
          e.preventDefault();
          if (top === i && levels.length) closeAll();
          else openTop(i, false);
        },
        onmouseenter: () => {
          if (top >= 0 && top !== i) openTop(i, false);
        },
      },
      labelWithKey(m),
    ),
  );
  compactButton = h(
    'button',
    {
      class: 'icon-btn menubar-compact',
      title: 'Menu (Alt)',
      'aria-label': 'Menu',
      'aria-haspopup': 'menu',
      onmousedown: (e: MouseEvent) => {
        e.preventDefault();
        if (top === -2) closeAll();
        else openTop(-2, false);
      },
    },
    icon('menu'),
  );
  bar = h('nav', { class: 'menubar', role: 'menubar', 'aria-label': 'Menu bar' }, compactButton, topButtons);
  // Which menus apply changes with the file in front, and with the settings.
  on('doc:active', refreshTops);
  on('docs:changed', refreshTops);
  on('settings', refreshTops);
  queueMicrotask(refreshTops);

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener(
    'mousedown',
    (e) => {
      altAlone = false;
      if (top === -1) return;
      const el = e.target as Node;
      if (bar.contains(el) || levels.some((l) => l.el.contains(el))) return;
      closeAll();
    },
    true,
  );
  window.addEventListener('blur', () => {
    altAlone = false;
    closeAll();
  });
  window.addEventListener('resize', closeAll);
  on('doc:active', closeAll);

  const applyMode = () => (document.documentElement.dataset.menubar = settings.menuBar ? 'full' : 'compact');
  applyMode();
  on('settings', (key: string) => key === 'menuBar' && applyMode());

  registerMenuCommands();
  return bar;
}

function registerMenuCommands() {
  const edit = (name: 'cut' | 'copy' | 'paste' | 'pastePlain' | 'selectAll') => () => {
    // A table, a tree or a log shown: their own selection (a cell, a key, a line), as their keys do.
    const d = active();
    const v = d && richShown(d) ? richViewOf(d) : null;
    const own = v && (name === 'pastePlain' ? v.paste : name === 'selectAll' ? v.selectAll : v[name]);
    if (v && typeof own === 'function') return void own.call(v);
    return backend().editAction(name);
  };
  register(
    // No `keys` here on purpose: the editor and Windows already handle these shortcuts.
    { id: 'edit.cut', title: 'Cut', group: 'Edit', run: edit('cut') },
    { id: 'edit.copy', title: 'Copy', group: 'Edit', run: edit('copy') },
    { id: 'edit.paste', title: 'Paste', group: 'Edit', run: edit('paste') },
    { id: 'edit.pastePlain', title: 'Paste as plain text', group: 'Edit', run: edit('pastePlain') },
    { id: 'edit.selectAll', title: 'Select all', group: 'Edit', run: edit('selectAll') },
    { id: 'view.widthFull', title: 'Text width: fill the window', group: 'View', run: () => setSetting('textWidth', 'full') },
    { id: 'view.widthWide', title: 'Text width: wide column in the centre', group: 'View', run: () => setSetting('textWidth', 'wide') },
    { id: 'view.widthColumn', title: 'Text width: narrow reading column', group: 'View', run: () => setSetting('textWidth', 'column') },
    { id: 'view.menubar', title: 'Menu bar: full, or one button', group: 'View', run: () => setSetting('menuBar', !settings.menuBar) },
    { id: 'app.quit', title: `Quit ${APP_NAME}`, group: 'App', run: () => run('app.requestClose') },
    { id: 'app.about', title: `About ${APP_NAME}`, group: 'App', run: about },
  );
}

function about() {
  const m = openModal(`About ${APP_NAME}`);
  m.body.append(
    h('p', { style: { margin: '0 0 8px', fontWeight: '600' } }, `${APP_NAME} ${runtime.version}`, h('span', { class: 'about-built', style: { fontWeight: '400', color: 'var(--muted)', marginLeft: '8px' } }, `built ${typeof __LAMPNOTE_BUILT__ === 'string' ? __LAMPNOTE_BUILT__ : ''}`)),
    h('p', { style: { margin: '0 0 8px' } }, 'A calm home for your text files: notes, tables, data, settings, logs and code. Also PDFs to read, mark and change, and books, comics and pictures to read. Your files stay exactly as they are unless you change them.'),
    h('p', { style: { margin: '0', color: 'var(--muted)' } }, 'Settings, earlier versions, private notes and the reading record are kept in the data folder on this computer, never inside your own folders.'),
  );
  m.foot.append(
    h(
      'button',
      {
        class: 'btn',
        onclick: () => {
          m.close();
          run('app.pluginsFolder');
        },
      },
      'Open the data folder',
    ),
    h('button', { class: 'btn primary', onclick: () => m.close() }, 'Close'),
  );
}
