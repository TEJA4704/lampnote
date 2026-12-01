// The right-click menu of the document: Cut, Copy, Paste and the few things
// one reaches for with the mouse. Until 0.1.1 a right-click in the document
// did nothing at all, which every Windows user reads as "broken".
//
// A right-click outside the selection first moves the cursor there, as in
// every other editor; a right-click on the selection keeps it.

import { backend } from '../backend/api';
import { run } from '../app/commands';
import { active } from '../app/docs';
import { docContext } from '../editor/context';
import { openMenu, toast, type MenuItem } from './overlays';

export function initEditorMenu() {
  window.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented) return; // a picture or another piece with its own menu
    const target = e.target as HTMLElement | null;
    const doc = active();
    if (!doc || !target?.closest) return;
    const v = doc.view;
    if (!v.contentDOM.contains(target)) return;
    // A table cell being edited is an ordinary text field: it gets the same menu, acting on the cell.
    const inCell = !!target.closest('.cm-table-wrap, .table-wrap');
    e.preventDefault();

    if (!inCell) {
      const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
      const sel = v.state.selection.main;
      if (pos !== null && (sel.empty || pos < sel.from || pos > sel.to)) v.dispatch({ selection: { anchor: pos } });
      v.focus();
    }

    const reading = doc.handle.mode === 'read' || v.state.readOnly;
    const has = inCell ? !!window.getSelection()?.toString() : !v.state.selection.main.empty;
    const act = (name: 'cut' | 'copy' | 'paste' | 'pastePlain' | 'selectAll') => () => {
      if (!inCell) v.focus();
      void backend().editAction(name);
    };
    const cmd = (id: string) => () => {
      v.focus();
      void run(id);
    };
    const items: MenuItem[] = [];

    const link = target.closest('.cm-link, .cm-wikilink') as HTMLElement | null;
    const href = link?.dataset.href;
    if (href) {
      items.push(
        { label: 'Open link', hint: 'Ctrl+Click', run: () => v.state.facet(docContext).openLink(href) },
        {
          label: 'Copy link address',
          run: () =>
            navigator.clipboard.writeText(href).then(
              () => toast('Link address copied.'),
              () => toast('Could not copy the link address.'),
            ),
        },
        'sep',
      );
    }

    if (!reading) items.push({ label: 'Cut', hint: 'Ctrl+X', run: act('cut') });
    items.push({ label: 'Copy', hint: 'Ctrl+C', run: act('copy') });
    if (!reading) items.push({ label: 'Paste', hint: 'Ctrl+V', run: act('paste') }, { label: 'Paste as plain text', hint: 'Ctrl+Shift+V', run: act('pastePlain') });
    items.push('sep', { label: 'Select all', hint: 'Ctrl+A', run: act('selectAll') });

    if (!reading && !inCell && has) {
      items.push(
        'sep',
        { label: 'Bold', hint: 'Ctrl+B', run: cmd('edit.bold') },
        { label: 'Italic', hint: 'Ctrl+I', run: cmd('edit.italic') },
        { label: 'Link', hint: 'Ctrl+K', run: cmd('edit.link') },
        { label: 'Comment', run: cmd('review.comment') },
        { label: 'Ask AI to change this', run: cmd('ai.ask') },
      );
    }
    openMenu(e.clientX, e.clientY, items);
  });
}
