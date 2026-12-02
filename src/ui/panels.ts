// Sidebar panels: files and outline.

import { backend, type TreeNode } from '../backend/api';
import { debounce, on } from '../app/bus';
import { run } from '../app/commands';
import { settings, setSetting } from '../app/settings';
import { active, goTo, openFile, type Doc } from '../app/docs';
import { workspace } from '../app/workspace';
import { basename, dirname, isImage, isMarkdown, join } from '../core/path';
import { isOpenable, kindFromName, type KindId } from '../kinds/kinds';
import { isLarge } from '../kinds/large';
import { outlineOf, placeNow, revealPlace } from '../kinds/wayfinding';

const KIND_ICONS: Record<KindId, string> = {
  markdown: 'fileText',
  text: 'fileText',
  table: 'table',
  json: 'braces',
  jsonl: 'table',
  settings: 'settings',
  xml: 'code',
  svg: 'image',
  html: 'globe',
  log: 'list',
  diff: 'columns',
  code: 'code',
  pdf: 'book',
  book: 'book',
  comic: 'image',
  picture: 'image',
};
import { subtreeRange } from '../core/scan';
import { scanOf } from '../editor/context';
import { setNarrow } from '../editor/extras';
import { markAllRead, markHeadingRead, unreadHeadings } from '../features/unread';
import { clear, h, icon, iconButton } from './dom';
import { confirmDialog, openMenu, promptDialog, toast } from './overlays';
import { registerSidePanel } from './shell';

const expanded = new Set<string>();

function filesPanel(el: HTMLElement) {
  let tree: TreeNode | null = null;

  const fileMenu = (e: MouseEvent, node: TreeNode) => {
    e.preventDefault();
    const dir = node.dir ? node.path : dirname(node.path);
    openMenu(e.clientX, e.clientY, [
      // A picture opens to be looked at; this puts it into the note being written instead.
      ...(!node.dir && isImage(node.path) && active()?.kind.id === 'markdown' ? [{ label: `Put this picture into ${active()!.title}`, icon: 'image', run: () => run('image.insertPath', node.path) }, 'sep' as const] : []),
      { label: 'New document', icon: 'plus', run: () => run('file.newIn', dir) },
      { label: 'New folder', icon: 'folder', run: () => run('file.newFolder', dir) },
      'sep',
      { label: 'Rename', icon: 'pencil', run: () => run('file.rename', node.path) },
      { label: 'Move to Recycle Bin', icon: 'trash', run: () => run('file.delete', node.path) },
      'sep',
      { label: 'Copy path', icon: 'copy', run: () => navigator.clipboard?.writeText(node.path) },
      { label: 'Show in folder', icon: 'folderOpen', run: () => backend().showInFolder(node.path) },
    ]);
  };

  const renderNode = (node: TreeNode, into: HTMLElement) => {
    const cur = active();
    if (node.dir) {
      const open = expanded.has(node.path);
      const row = h(
        'div',
        {
          class: 'row dir',
          title: node.path,
          onclick: () => {
            if (open) expanded.delete(node.path);
            else expanded.add(node.path);
            render();
          },
          oncontextmenu: (e: MouseEvent) => fileMenu(e, node),
        },
        icon(open ? 'chevDown' : 'chevRight', 14),
        h('span', { class: 'label' }, node.name),
      );
      into.append(row);
      if (open) {
        const kids = h('div', { class: 'tree-children' });
        for (const c of node.children ?? []) renderNode(c, kids);
        if (!node.children?.length) kids.append(h('div', { class: 'row muted' }, h('span', { class: 'label' }, 'Empty')));
        into.append(kids);
      }
      return;
    }
    const md = isMarkdown(node.path);
    // Every text file opens in Lampnote, and so do PDFs, books, comics and pictures (to be read or
    // looked at); anything else is shown in Explorer. A picture goes into a note from its menu.
    const text = md || isOpenable(node.path);
    const kind = kindFromName(node.path);
    into.append(
      h(
        'div',
        {
          class: 'row' + (cur?.path === node.path ? ' active' : '') + (text ? '' : ' muted'),
          title: node.path,
          onclick: () => {
            if (text) openFile(node.path);
            else backend().showInFolder(node.path);
          },
          oncontextmenu: (e: MouseEvent) => fileMenu(e, node),
        },
        icon(md ? 'fileText' : isImage(node.path) ? 'image' : kind ? KIND_ICONS[kind] : 'file', 14),
        h('span', { class: 'label' }, md ? node.name.replace(/\.(md|markdown)$/i, '') : node.name),
      ),
    );
  };

  const render = () => {
    clear(el);
    if (!workspace.folder) {
      el.append(
        h('div', { class: 'side-empty' }, 'No folder is open.'),
        h('button', { class: 'btn', onclick: () => run('file.openFolder') }, icon('folderOpen'), 'Open a folder'),
      );
      return;
    }
    el.append(
      h(
        'div',
        { class: 'side-title' },
        h('span', { title: workspace.folder }, basename(workspace.folder)),
        h(
          'span',
          null,
          iconButton('plus', 'New document', () => run('file.newIn', workspace.folder)),
          iconButton('folderOpen', 'Open another folder', () => run('file.openFolder')),
        ),
      ),
    );
    if (!tree) {
      el.append(h('div', { class: 'side-empty' }, 'Reading folder…'));
      return;
    }
    for (const c of tree.children ?? []) renderNode(c, el);
    if (!tree.children?.length) el.append(h('div', { class: 'side-empty' }, 'This folder has no documents yet.'));
  };

  const load = async () => {
    if (!workspace.folder) {
      tree = null;
      render();
      return;
    }
    try {
      tree = await backend().readTree(workspace.folder);
    } catch {
      tree = null;
    }
    render();
  };
  const reload = debounce(load, 250);
  const offs = [on('fs:tree', reload), on('workspace:changed', load), on('doc:active', render)];
  render();
  load();
  return () => offs.forEach((off) => off());
}

/** Make sure the folders above `path` are open in the file tree. */
export function revealInTree(path: string) {
  let d = dirname(path);
  while (d && workspace.folder && d.length >= workspace.folder.length) {
    expanded.add(d);
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
}

function outlinePanel(el: HTMLElement) {
  let filter = '';
  const list = h('div');
  const input = h('input', { class: 'field', type: 'search', placeholder: 'Filter headings', 'aria-label': 'Filter headings', style: { marginBottom: '6px' } });
  input.addEventListener('input', () => {
    filter = input.value.toLowerCase();
    render();
  });

  const render = () => {
    clear(list);
    const doc = active();
    if (!doc) {
      list.append(h('div', { class: 'side-empty' }, 'Open a document to see its outline.'));
      return;
    }
    const state = doc.view.state;
    if (doc.kind.id !== 'markdown') return renderOther(doc);
    const sc = scanOf(state);
    if (!sc.headings.length) {
      list.append(h('div', { class: 'side-empty' }, 'No headings yet. Start a line with # to add one.'));
      return;
    }
    const unread = unreadHeadings(doc);
    const pos = state.selection.main.head;
    let current = -1;
    sc.headings.forEach((hd, i) => {
      if (hd.from <= pos) current = i;
    });
    const min = Math.min(...sc.headings.map((x) => x.level));
    sc.headings.forEach((hd, i) => {
      if (filter && !hd.text.toLowerCase().includes(filter)) return;
      list.append(
        h(
          'div',
          {
            class: `row outline-row l${hd.level - min + 1}` + (i === current ? ' active' : ''),
            style: { '--depth': String(filter ? 0 : hd.level - min) } as any,
            title: hd.text,
            onclick: () => {
              goTo(doc, { pos: scanOf(doc.view.state).headings[i]?.from ?? hd.from });
              markHeadingRead(doc, i);
            },
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              openMenu(e.clientX, e.clientY, [
                {
                  label: 'Show only this section',
                  icon: 'eye',
                  run: () => {
                    const heads = scanOf(doc.view.state).headings;
                    if (!heads[i]) return;
                    const r = subtreeRange(heads, i, doc.view.state.doc.length);
                    doc.view.dispatch({ effects: setNarrow.of(r), selection: { anchor: r.from } });
                    doc.view.focus();
                  },
                },
                { label: 'Copy link to this heading', icon: 'link', run: () => navigator.clipboard?.writeText(`#${hd.slug}`) },
                { label: 'Rename heading (updates links)', icon: 'pencil', run: () => run('refactor.heading', i) },
                { label: 'Mark as read', icon: 'check', run: () => markHeadingRead(doc, i) },
              ]);
            },
          },
          settings.sectionNumbers ? h('span', { class: 'num' }, hd.number) : null,
          h('span', { class: 'label' }, hd.text || '(empty heading)'),
          unread.has(i) ? h('span', { class: 'unread-dot', title: 'Changed since you last read it' }) : null,
        ),
      );
    });
  };

  // Other kinds of file: their functions, keys, sections, elements or hours.
  const renderOther = (doc: Doc) => {
    if (isLarge(doc)) {
      list.append(h('div', { class: 'side-empty' }, 'A very large file is read in parts, so it has no outline. The map beside it shows where you are; pins (Ctrl+F2) keep places.'));
      return;
    }
    const items = outlineOf(doc);
    if (!items.length) {
      const why =
        doc.kind.id === 'table' || doc.kind.id === 'jsonl'
          ? 'A table has no outline: its columns are its parts.'
          : doc.kind.id === 'text'
            ? 'Plain text has no headings. "Show as…" (click its kind in the status bar) can show it as Markdown.'
            : doc.kind.id === 'pdf'
              ? 'This PDF has no list of contents (bookmarks). Pins (Ctrl+F2) and "Where was that?" (Ctrl+Alt+L) keep your places in it.'
              : doc.kind.id === 'book'
                ? 'This book has no list of contents.'
                : doc.kind.reader
                  ? 'Nothing to list here.'
                  : 'Nothing to list in this file.';
      list.append(h('div', { class: 'side-empty' }, why));
      return;
    }
    const here = placeNow(doc);
    let current = -1;
    items.forEach((it, i) => {
      if (it.at <= here) current = i;
    });
    const min = Math.min(...items.map((x) => x.level));
    items.forEach((it, i) => {
      if (filter && !it.label.toLowerCase().includes(filter)) return;
      list.append(
        h(
          'div',
          {
            class: `row outline-row l${it.level - min + 1}` + (i === current ? ' active' : ''),
            style: { '--depth': String(filter ? 0 : it.level - min) } as any,
            title: it.label,
            onclick: () => revealPlace(doc, it.at),
          },
          h('span', { class: 'label' }, it.label),
        ),
      );
    });
  };

  const head = h(
    'div',
    { class: 'side-title' },
    h('span', null, 'Outline'),
    h(
      'span',
      null,
      iconButton('hash', 'Show or hide section numbers', () => setSetting('sectionNumbers', !settings.sectionNumbers)),
      iconButton('check', 'Mark everything as read', () => {
        const d = active();
        if (d) markAllRead(d);
      }),
      iconButton('mindmap', 'See the outline as a mind map', () => run('view.mindmap')),
    ),
  );
  el.append(head, input, list);
  const rerender = debounce(render, 200);
  const offs = [
    on('doc:changed', (d: Doc) => d === active() && rerender()),
    on('doc:selection', rerender),
    on('doc:mode', rerender),
    on('rich:where', rerender),
    on('rich:ready', rerender),
    on('reader:outline', rerender),
    on('way:outline', (d: Doc) => d === active() && rerender()),
    on('unread:changed', rerender),
    on('settings', (k: string) => k === 'sectionNumbers' && render()),
  ];
  render();
  return () => offs.forEach((off) => off());
}

export function registerCorePanels() {
  registerSidePanel({ id: 'files', title: 'Files', icon: 'folder', render: filesPanel });
  registerSidePanel({ id: 'outline', title: 'Outline', icon: 'outline', render: outlinePanel });
}

export { confirmDialog, promptDialog, toast, join };
