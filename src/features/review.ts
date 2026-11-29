// One compare view for everything: older versions, changes made by another
// program, AI edits and Git. Green is what is there now, red is what was there
// before; each change has its own Keep / Undo buttons.

import { getOriginalDoc } from '@codemirror/merge';
import { backend, type HistoryEntry } from '../backend/api';
import { emit, on } from '../app/bus';
import { register, run } from '../app/commands';
import { active, markSeen, nudgeAutosave, replaceText, resolveConflict, type Doc } from '../app/docs';
import { clear, formatTime, h, iconButton } from '../ui/dom';
import { openMenu, toast } from '../ui/overlays';
import { registerSidePanel, renderBanners } from '../ui/shell';

export function startReview(doc: Doc, original: string, label: string) {
  doc.review = { label };
  doc.handle.startReview(original.replace(/\r\n?/g, '\n'));
  emit('doc:mode', doc);
  renderBanners();
}

export function stopReview(doc: Doc) {
  if (!doc.handle.reviewing) return;
  doc.handle.stopReview();
  doc.review = null;
  if (doc.conflict !== null) resolveConflict(doc, 'mine');
  markSeen(doc);
  nudgeAutosave(doc);
  emit('doc:mode', doc);
  renderBanners();
}

function historyPanel(el: HTMLElement) {
  const list = h('div');
  let entries: HistoryEntry[] = [];

  const render = async () => {
    const doc = active();
    clear(list);
    if (!doc || !doc.path) {
      list.append(h('div', { class: 'side-empty' }, 'Save the document to start keeping versions.'));
      return;
    }
    try {
      entries = await backend().historyList(doc.path);
    } catch {
      entries = [];
    }
    if (active() !== doc) return;
    clear(list);
    if (!entries.length) {
      list.append(h('div', { class: 'side-empty' }, 'No earlier versions yet. Versions are kept as you save, even without Git.'));
    }
    for (const e of entries) {
      const open = async () => {
        const text = await backend().historyGet(e.id, doc.path!);
        if (text === null) return toast('That version could not be read.');
        startReview(doc, text, `Comparing with the version from ${formatTime(e.time)}.`);
      };
      list.append(
        h(
          'div',
          {
            class: 'row',
            title: 'Compare with this version',
            onclick: open,
            oncontextmenu: (ev: MouseEvent) => {
              ev.preventDefault();
              openMenu(ev.clientX, ev.clientY, [
                { label: 'Compare with this version', icon: 'history', run: open },
                {
                  label: 'Restore this whole version',
                  icon: 'undo',
                  run: async () => {
                    const text = await backend().historyGet(e.id, doc.path!);
                    if (text !== null) {
                      replaceText(doc, text.replace(/\r\n?/g, '\n'), null);
                      toast('Version restored. Ctrl+Z brings back what you had.');
                    }
                  },
                },
              ]);
            },
          },
          h('span', { class: 'label' }, formatTime(e.time)),
          h('span', { class: 'meta' }, e.reason),
        ),
      );
    }
    const info = await backend().gitInfo(doc.path).catch(() => ({ repo: null }) as any);
    if (info.repo && info.tracked && active() === doc) {
      const commits = await backend().gitLog(doc.path).catch(() => []);
      if (commits.length) list.append(h('div', { class: 'group-title' }, 'Git commits'));
      for (const c of commits.slice(0, 40)) {
        list.append(
          h(
            'div',
            {
              class: 'row',
              title: c.message,
              onclick: async () => {
                const text = await backend().gitShow(doc.path!, c.hash);
                if (text === null) return toast('That commit could not be read.');
                startReview(doc, text, `Comparing with commit ${c.hash.slice(0, 7)} (${c.message.slice(0, 50)}).`);
              },
            },
            h('span', { class: 'label' }, c.message),
            h('span', { class: 'meta' }, c.date.slice(0, 10)),
          ),
        );
      }
    }
  };

  el.append(
    h('div', { class: 'side-title' }, h('span', null, 'Versions'), iconButton('refresh', 'Refresh', render)),
    list,
  );
  const offs = [on('doc:saved', render), on('doc:outside', render)];
  render();
  return () => offs.forEach((off) => off());
}

export function registerReview() {
  registerSidePanel({ id: 'history', title: 'Versions', icon: 'history', render: historyPanel });
  register(
    {
      id: 'review.outside',
      title: 'Review changes made by another program',
      group: 'Review',
      run: () => {
        const d = active();
        if (d) startReview(d, d.seen, 'Showing what another program changed.');
      },
      when: () => !!active(),
    },
    {
      id: 'review.conflict',
      title: '_Compare with the disk version',
      run: () => {
        const d = active();
        if (d && d.conflict !== null) startReview(d, d.conflict, 'Comparing your version with the one on disk. Red is the disk version.');
      },
    },
    { id: 'review.stop', title: 'Finish comparing', group: 'Review', run: () => active() && stopReview(active()!), when: () => !!active()?.handle.reviewing },
    { id: 'review.acceptAll', title: '_Keep everything', run: () => active() && stopReview(active()!) },
    {
      id: 'review.rejectAll',
      title: '_Undo everything',
      run: () => {
        const d = active();
        if (!d || !d.handle.reviewing) return;
        const original = getOriginalDoc(d.view.state).toString();
        d.view.dispatch({ changes: { from: 0, to: d.view.state.doc.length, insert: original }, userEvent: 'input.restore' });
        stopReview(d);
      },
    },
    {
      id: 'review.saved',
      title: 'Compare with the last saved version',
      group: 'Review',
      run: () => {
        const d = active();
        if (d) startReview(d, d.saved, 'Comparing with the version on disk.');
      },
      when: () => !!active(),
    },
    {
      id: 'review.git',
      title: 'Compare with the last Git commit',
      group: 'Review',
      run: async () => {
        const d = active();
        if (!d?.path) return;
        const text = await backend().gitShow(d.path, 'HEAD');
        if (text === null) return toast('This file is not in a Git repository, or it has no commit yet.');
        startReview(d, text, 'Comparing with the last Git commit.');
      },
      when: () => !!active()?.path,
    },
    { id: 'history.show', title: 'Show earlier versions', group: 'Review', run: () => run('side.show', 'history') },
  );
}
