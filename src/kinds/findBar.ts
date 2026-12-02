// Find in a view that draws its whole text at once (a web page, a set of changes): a small bar
// at the top, every match lit, Enter to go to the next. The matches are lit with the browser's
// Custom Highlight API, so nothing in the view itself is changed.
//
// Tables, trees, logs and the settings sheet have their own filter boxes instead: they draw only
// the rows on screen, and "show only the rows with…" is the better tool there.

import { on } from '../app/bus';
import type { Doc } from '../app/docs';
import { h, icon } from '../ui/dom';
import { FIND_STYLES, highlightStyles } from './highlightStyles';

const MAX = 5000;

interface Bar {
  el: HTMLElement;
  input: HTMLInputElement;
  off: () => void;
}
const bars = new WeakMap<HTMLElement, Bar>();

function unlight() {
  (CSS as any).highlights?.delete('find-all');
  (CSS as any).highlights?.delete('find-now');
}
function clearLit() {
  unlight();
  // The colours leave the page with the lights (see highlightStyles.ts for why).
  highlightStyles('find', null);
}

/** Open (or return to) the find bar of a view. `root` is the view; `content` holds the text to search. */
export function openFindBar(doc: Doc, root: HTMLElement, content: HTMLElement, back: () => void) {
  const had = bars.get(root);
  if (had) {
    had.el.hidden = false;
    had.input.focus();
    had.input.select();
    return;
  }
  const input = h('input', { class: 'find-input', type: 'search', placeholder: 'Find in this view…', spellcheck: 'false', 'aria-label': 'Find in this view' }) as HTMLInputElement;
  const count = h('span', { class: 'find-count' });
  let ranges: Range[] = [];
  let now = -1;

  const paint = (scroll: boolean) => {
    const HL = (window as any).Highlight;
    if (!HL || !(CSS as any).highlights) return;
    if (!ranges.length) return clearLit();
    unlight();
    highlightStyles('find', FIND_STYLES);
    (CSS as any).highlights.set('find-all', new HL(...ranges));
    if (now >= 0) {
      (CSS as any).highlights.set('find-now', new HL(ranges[now]));
      if (scroll) (ranges[now].startContainer.parentElement as HTMLElement | null)?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  };
  const search = (keep = false) => {
    const q = input.value.toLowerCase();
    ranges = [];
    if (q) {
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n && ranges.length < MAX; n = walker.nextNode()) {
        const text = (n.textContent ?? '').toLowerCase();
        for (let i = text.indexOf(q); i >= 0 && ranges.length < MAX; i = text.indexOf(q, i + q.length)) {
          const rg = document.createRange();
          rg.setStart(n, i);
          rg.setEnd(n, i + q.length);
          ranges.push(rg);
        }
      }
    }
    now = ranges.length ? (keep ? Math.min(Math.max(0, now), ranges.length - 1) : 0) : -1;
    count.textContent = !q ? '' : ranges.length ? `${now + 1} of ${ranges.length >= MAX ? MAX.toLocaleString() + '+' : ranges.length.toLocaleString()}` : 'Not found';
    paint(!keep);
  };
  const step = (by: number) => {
    if (!ranges.length) return;
    now = (now + by + ranges.length) % ranges.length;
    count.textContent = `${now + 1} of ${ranges.length >= MAX ? MAX.toLocaleString() + '+' : ranges.length.toLocaleString()}`;
    paint(true);
  };
  const close = () => {
    el.hidden = true;
    clearLit();
    back();
  };
  const el = h(
    'div',
    { class: 'find-bar', role: 'search' },
    icon('search', 14),
    input,
    count,
    h('button', { class: 'icon-btn', title: 'The one before (Shift+Enter)', onclick: () => step(-1) }, icon('arrowUp', 14)),
    h('button', { class: 'icon-btn', title: 'The next one (Enter)', onclick: () => step(1) }, icon('arrowDown', 14)),
    h('button', { class: 'icon-btn', title: 'Close (Esc)', onclick: close }, icon('x', 14)),
  );
  let timer: ReturnType<typeof setTimeout> | null = null;
  input.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      search();
    }, 120);
  });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      if (timer) {
        clearTimeout(timer);
        timer = null;
        search();
      } else step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  // The view is drawn again when the text changes: the places found belong to the old drawing.
  const offs = [
    on('doc:changed', (d: Doc) => {
      if (d !== doc || el.hidden) return;
      setTimeout(() => !el.hidden && search(true), 60);
    }),
    on('doc:active', () => {
      if (!el.hidden) clearLit();
    }),
    on('doc:closed', (d: Doc) => d === doc && clearLit()),
  ];
  root.append(el);
  bars.set(root, { el, input, off: () => offs.forEach((f) => f()) });
  input.focus();
}

/** Take the bar away for good (the view is being destroyed). */
export function closeFindBar(root: HTMLElement) {
  const bar = bars.get(root);
  if (!bar) return;
  bar.off();
  bar.el.remove();
  bars.delete(root);
  clearLit();
}
