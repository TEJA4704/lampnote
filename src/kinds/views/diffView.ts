// Changes (.diff and .patch files): old and new side by side, each file a section.

import type { Doc } from '../../app/docs';
import { emit } from '../../app/bus';
import { clear, h, icon } from '../../ui/dom';
import type { RichView } from '../host';
import { mapStrip, type MapBand, type MapMark } from './mapStrip';
import { closeFindBar, openFindBar } from '../findBar';

interface Pair {
  oldNo: number | null;
  newNo: number | null;
  old: string | null;
  neu: string | null;
  kind: 'same' | 'del' | 'add' | 'mod';
}
interface Hunk {
  header: string;
  pairs: Pair[];
}
interface FileDiff {
  name: string;
  oldName: string;
  hunks: Hunk[];
  added: number;
  removed: number;
}

export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let dels: string[] = [];
  let adds: string[] = [];
  const flush = () => {
    if (!hunk) return;
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i++) {
      const o = dels[i] ?? null;
      const a = adds[i] ?? null;
      hunk.pairs.push({ oldNo: o !== null ? oldNo++ : null, newNo: a !== null ? newNo++ : null, old: o, neu: a, kind: o !== null && a !== null ? 'mod' : o !== null ? 'del' : 'add' });
    }
    dels = [];
    adds = [];
  };
  // The newline that ends the file is not an empty line of the change.
  for (const raw of text.replace(/\r?\n$/, '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('diff --git ')) {
      flush();
      const m = /diff --git a\/(.*) b\/(.*)$/.exec(line);
      file = { name: m?.[2] ?? line.slice(11), oldName: m?.[1] ?? '', hunks: [], added: 0, removed: 0 };
      files.push(file);
      hunk = null;
      continue;
    }
    if (line.startsWith('--- ') && (!hunk || !hunk.pairs.length || adds.length + dels.length === 0)) {
      flush();
      const name = line.slice(4).replace(/^a\//, '').replace(/\t.*$/, '');
      if (!file || file.hunks.length) {
        file = { name, oldName: name, hunks: [], added: 0, removed: 0 };
        files.push(file);
      } else file.oldName = name;
      hunk = null;
      continue;
    }
    if (line.startsWith('+++ ') && file && !hunk) {
      const name = line.slice(4).replace(/^b\//, '').replace(/\t.*$/, '');
      if (name !== '/dev/null') file.name = name;
      continue;
    }
    const hh = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hh) {
      flush();
      if (!file) {
        file = { name: '(changes)', oldName: '', hunks: [], added: 0, removed: 0 };
        files.push(file);
      }
      oldNo = +hh[1];
      newNo = +hh[2];
      hunk = { header: hh[3].trim(), pairs: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk || !file) continue;
    if (line.startsWith('-')) {
      dels.push(line.slice(1));
      file.removed++;
    } else if (line.startsWith('+')) {
      adds.push(line.slice(1));
      file.added++;
    } else if (line.startsWith(' ') || line === '') {
      flush();
      hunk.pairs.push({ oldNo: oldNo++, newNo: newNo++, old: line.slice(1), neu: line.slice(1), kind: 'same' });
    } else if (line.startsWith('\\')) {
      /* "\ No newline at end of file" */
    }
  }
  flush();
  return files;
}

export function createDiffView(doc: Doc): RichView {
  const list = h('div', { class: 'diff-list' });
  const scroller = h('div', { class: 'diff-scroller', tabindex: '0' }, list);
  const status = h('span', { class: 'tv-status' });
  const bar = h('div', { class: 'tv-bar' }, icon('columns', 14), status, h('span', { class: 'grow' }), h('span', { class: 'tv-status muted' }, 'Old on the left, new on the right'));
  const map = mapStrip({ onSeek: (f) => (scroller.scrollTop = f * (scroller.scrollHeight - scroller.clientHeight)), label: () => '' });
  const el = h('div', { class: 'tv diff-view' }, bar, h('div', { class: 'tv-body' }, scroller, map.el));
  let text = '';
  let current = '';
  let currentTop = 0;

  function render() {
    text = doc.view.state.doc.toString();
    const files = parseDiff(text);
    clear(list);
    let added = 0;
    let removed = 0;
    for (const f of files) {
      added += f.added;
      removed += f.removed;
      const card = h('section', { class: 'diff-file', 'data-name': f.name }, h('h3', { class: 'diff-name' }, f.name, h('span', { class: 'diff-count' }, h('span', { class: 'add' }, `+${f.added}`), ' ', h('span', { class: 'del' }, `−${f.removed}`))));
      for (const hk of f.hunks) {
        if (hk.header) card.append(h('div', { class: 'diff-hunk' }, hk.header));
        const table = h('div', { class: 'diff-table' });
        for (const p of hk.pairs) {
          table.append(
            h('div', { class: `diff-row ${p.kind}` }, h('span', { class: 'diff-no' }, p.oldNo ?? ''), h('span', { class: 'diff-old' }, p.old ?? ''), h('span', { class: 'diff-no' }, p.newNo ?? ''), h('span', { class: 'diff-new' }, p.neu ?? '')),
          );
        }
        card.append(table);
      }
      list.append(card);
    }
    if (!files.length) list.append(h('p', { class: 'side-empty' }, 'No changes were found in this file. The Source view shows it as it is.'));
    status.textContent = `${files.length} file${files.length === 1 ? '' : 's'} · ${added} lines added · ${removed} removed`;
    measured = false;
    paintMap();
  }

  // Where the files and the changed lines are, for the map: measured once after each drawing and
  // each change of width, not at every scroll step (thousands of rows were asked for their place
  // each time the wheel turned).
  let measured = false;
  let cards: HTMLElement[] = [];
  let bands: MapBand[] = [];
  let marks: MapMark[] = [];
  function measure(total: number) {
    cards = [...list.querySelectorAll<HTMLElement>('.diff-file')];
    bands = cards.map((c, i) => ({ from: c.offsetTop / total, to: (c.offsetTop + c.offsetHeight) / total, tone: i, label: c.dataset.name }));
    const changed = [...list.querySelectorAll<HTMLElement>('.diff-row.add, .diff-row.del, .diff-row.mod')];
    const step = Math.max(3, Math.ceil(changed.length / 1500));
    marks = changed.filter((_, i) => i % step === 0).map((r) => ({ at: (r.offsetTop + (r.closest('.diff-file') as HTMLElement).offsetTop) / total, kind: r.classList.contains('del') ? 'deleted' : 'edit' }));
    measured = true;
  }

  function paintMap() {
    requestAnimationFrame(() => {
      const total = Math.max(1, scroller.scrollHeight);
      if (!measured) measure(total);
      map.update(scroller.scrollTop / total, scroller.clientHeight / total, marks, bands);
      const card = cards.filter((c) => c.offsetTop <= scroller.scrollTop + 40).pop();
      // Shown only once the file's own title has scrolled away.
      const seen = card && card.offsetTop < scroller.scrollTop - 4 ? (card.dataset.name ?? '') : '';
      currentTop = card?.offsetTop ?? 0;
      if (seen !== current) {
        current = seen;
        emit('rich:where', doc);
      }
    });
  }
  scroller.addEventListener('scroll', paintMap);
  new ResizeObserver(() => {
    measured = false;
    paintMap();
  }).observe(scroller);

  render();
  return {
    el,
    refresh() {
      if (doc.view.state.doc.toString() !== text) render();
    },
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find() {
      openFindBar(doc, el, list, () => scroller.focus());
      return true;
    },
    selectAll() {
      getSelection()?.selectAllChildren(list);
    },
    destroy() {
      closeFindBar(el);
    },
    where() {
      return current ? [{ label: current, at: -1 - currentTop }] : [];
    },
    reveal(at: number) {
      // Places in this view are "the file section at this height" (negative numbers) or text positions.
      if (at < 0) scroller.scrollTop = -1 - at;
      else {
        const line = doc.view.state.doc.lineAt(Math.min(at, doc.view.state.doc.length)).number;
        scroller.scrollTop = ((line - 1) / Math.max(1, doc.view.state.doc.lines)) * scroller.scrollHeight;
      }
    },
    here() {
      const frac = scroller.scrollTop / Math.max(1, scroller.scrollHeight);
      const d = doc.view.state.doc;
      return d.line(Math.min(d.lines, 1 + Math.floor(frac * d.lines))).from;
    },
  } as RichView;
}
