// The selection highlight, drawn so that it covers only what is selected.
//
// The editor's own highlight paints whole bands: a line that is selected up to
// its end is painted to the edge of the page, an empty line is painted full
// width, and the last line is painted from the page's left edge. With wide
// page margins that looks as if spaces and margins were selected too.
//
// This layer paints one box per piece of selected text, the way a web page
// does, plus a small mark where a line break is part of the selection (so an
// empty line still shows as selected). It sits above the text, so a block with
// its own background (a code block, a note box) cannot hide it. The editor's
// own bands are made see-through in app.css; its caret is kept.

import { EditorView, layer, RectangleMarker } from '@codemirror/view';
import type { Extension } from '@codemirror/state';

const CLASS = 'cm-tight-sel';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Boxes of the selected text between two places in one line's DOM, in window coordinates. */
function textBoxes(view: EditorView, from: number, to: number, out: Box[]) {
  let start;
  let end;
  try {
    start = view.domAtPos(from, 1);
    end = view.domAtPos(to, -1);
  } catch {
    return;
  }
  const range = document.createRange();
  try {
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
  } catch {
    return;
  }
  if (range.collapsed) return;
  const root = range.commonAncestorContainer;
  const add = (r: DOMRect) => {
    if (r.width > 0.5 && r.height > 0.5) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  };
  if (root.nodeType === Node.TEXT_NODE) {
    for (const r of range.getClientRects()) add(r);
    return;
  }
  // Text, piece by piece: asking the whole range would also return the full-width boxes of the lines themselves.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        // A picture or another drawn piece inside a line counts as one box.
        if (el.tagName === 'IMG' || (el.contentEditable === 'false' && !el.classList.contains('cm-line') && !el.classList.contains('cm-content'))) return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const piece = document.createRange();
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      // Whole drawn blocks (tables, diagrams) are not painted over: they would turn into one big slab.
      if (el.parentElement === view.contentDOM) continue;
      add(el.getBoundingClientRect());
      continue;
    }
    const text = node as Text;
    // Text inside a drawn piece is covered by that piece's own box. (In the reading view the whole page is
    // marked not-editable, so the page itself must not count as such a piece.)
    const drawn = text.parentElement?.closest('[contenteditable="false"]');
    if (drawn && drawn !== view.contentDOM && view.contentDOM.contains(drawn)) continue;
    piece.selectNodeContents(text);
    if (text === range.startContainer) piece.setStart(text, range.startOffset);
    if (text === range.endContainer) piece.setEnd(text, range.endOffset);
    for (const r of piece.getClientRects()) add(r);
  }
}

/** Join boxes that sit side by side on the same line of text, so the highlight has no seams. */
function joinBoxes(boxes: Box[]): Box[] {
  boxes.sort((a, b) => a.top - b.top || a.left - b.left);
  const out: Box[] = [];
  for (const b of boxes) {
    const last = out[out.length - 1];
    const sameRow = last && Math.abs(last.top - b.top) < 3 && Math.abs(last.bottom - b.bottom) < 3;
    if (sameRow && b.left <= last.right + 1.5) {
      last.right = Math.max(last.right, b.right);
      last.top = Math.min(last.top, b.top);
      last.bottom = Math.max(last.bottom, b.bottom);
    } else out.push({ ...b });
  }
  return out;
}

function markers(view: EditorView): RectangleMarker[] {
  const { state } = view;
  const boxes: Box[] = [];
  const { from: vFrom, to: vTo } = view.viewport;
  for (const r of state.selection.ranges) {
    if (r.empty) continue;
    const from = Math.max(r.from, vFrom);
    const to = Math.min(r.to, vTo);
    if (from >= to) continue;
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      const a = Math.max(from, line.from);
      const b = Math.min(to, line.to);
      if (b > a) textBoxes(view, a, b, boxes);
      // The line break itself is selected: a small mark after the text shows it (and shows an empty line as selected).
      if (r.to > line.to && line.to >= from && line.to <= to) {
        const end = view.coordsAtPos(line.to, line.length ? -1 : 1);
        if (end) {
          const h = end.bottom - end.top;
          boxes.push({ left: end.right, top: end.top, right: end.right + Math.max(4, Math.min(8, h * 0.3)), bottom: end.bottom });
        }
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
  if (!boxes.length) return [];
  // The layer's own corner, the same one the editor's layers are measured from.
  const scroller = view.scrollDOM.getBoundingClientRect();
  const baseLeft = scroller.left - view.scrollDOM.scrollLeft * view.scaleX;
  const baseTop = scroller.top - view.scrollDOM.scrollTop * view.scaleY;
  return joinBoxes(boxes).map((b) => new RectangleMarker(CLASS, (b.left - baseLeft) / view.scaleX, (b.top - baseTop) / view.scaleY, (b.right - b.left) / view.scaleX, (b.bottom - b.top) / view.scaleY));
}

export function tightSelection(): Extension {
  return layer({
    above: true,
    class: 'cm-tight-sel-layer',
    markers,
    update(update) {
      return update.docChanged || update.selectionSet || update.viewportChanged || update.geometryChanged || update.focusChanged || update.transactions.length > 0;
    },
  });
}
