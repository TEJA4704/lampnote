// The colours of lit-up words (marker pens, Find in a view) are style rules of the form
// `::highlight(name) { … }`. Such a rule costs something merely by being in the page: the browser
// then works out a highlight style for every element at every style calculation, used or not.
// With eight of them in the stylesheet, a click into a cell of a 3,000-row table took 1.1 s
// instead of 0.25 s, and nothing was lit up at all (found on 2 Dec 2026 by measuring: the time
// was all in style calculation, and went away when the rules were taken out).
//
// So these rules are put into the page only while something is lit, and taken out after.

const sheets = new Map<string, HTMLStyleElement>();

/** Put a set of highlight rules into the page (`css`), or take it out (`null`). */
export function highlightStyles(id: string, css: string | null) {
  const had = sheets.get(id);
  if (css === null) {
    had?.remove();
    sheets.delete(id);
    return;
  }
  if (had) return;
  const el = document.createElement('style');
  el.dataset.highlight = id;
  el.textContent = css;
  document.head.append(el);
  sheets.set(id, el);
}

export const PEN_STYLES = [40, 34, 32, 32, 32, 36].map((pct, i) => `::highlight(pen-${i}) { background-color: color-mix(in srgb, var(--pen-${i}) ${pct}%, transparent); }`).join('\n');

export const FIND_STYLES = `::highlight(find-all) { background-color: color-mix(in srgb, var(--highlight, #f6e3a1) 70%, transparent); }
::highlight(find-now) { background-color: var(--accent); color: var(--bg); }`;
