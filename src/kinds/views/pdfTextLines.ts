// The lines of a PDF page, made from its text pieces (PDFium's text objects). A piece may be a
// whole line, a word, or a single letter: a book with a hand-written look places every letter
// apart, slightly leaning, so a page holds a thousand pieces and none of them is a word. What a
// person points at and changes is a line, so Edit text works on lines.
import type { TextPiece } from '../pdfium/tools';

export interface TextLine {
  /** The pieces of the line, left to right (their places in the page's list of objects). */
  indexes: number[];
  /** Its words, as they read: the pieces' words, with a space where a gap stands for one. */
  text: string;
  /** The box around all its pieces, in page space (from the crop box's top-left, y down). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The first piece's size, in points. */
  size: number;
  font: string;
}

/**
 * The page's lines. Pieces join a line when they are (nearly) its size, sit within the height its
 * letters so far take up (a quote mark sits high and a comma low, so a piece is measured against
 * the whole line, not the letter before it), and start no further from its end than one and a
 * half times their size: so the cells of a table, or two columns, stay apart. Fonts may differ
 * along a line (quote marks often come from a second font).
 */
export function linesOf(pieces: readonly TextPiece[]): TextLine[] {
  const sorted = pieces.filter((p) => p.text.length > 0 && p.width >= 0 && p.height > 0).sort((a, b) => a.x - b.x || a.y - b.y);
  type Building = { pieces: TextPiece[]; right: number; top: number; bottom: number };
  const building: Building[] = [];
  for (const p of sorted) {
    let best: Building | null = null;
    let bestGap = Infinity;
    for (const line of building) {
      const last = line.pieces[line.pieces.length - 1];
      const ratio = Math.max(last.size, p.size) / Math.max(0.01, Math.min(last.size, p.size));
      if (ratio > 1.3) continue;
      // Within the line's height: its middle inside the band (with a little room), or half of
      // it inside.
      const middle = p.y + p.height / 2;
      const pad = 0.15 * p.size;
      const inside = Math.min(p.y + p.height, line.bottom) - Math.max(p.y, line.top);
      if (!(middle >= line.top - pad && middle <= line.bottom + pad) && inside < 0.5 * p.height) continue;
      const gap = p.x - line.right;
      const room = 1.5 * Math.max(last.size, p.size);
      if (gap > room || gap < -room) continue;
      if (Math.abs(gap) < bestGap) {
        best = line;
        bestGap = Math.abs(gap);
      }
    }
    if (best) {
      best.pieces.push(p);
      best.right = Math.max(best.right, p.x + p.width);
      best.top = Math.min(best.top, p.y);
      best.bottom = Math.max(best.bottom, p.y + p.height);
    } else {
      building.push({ pieces: [p], right: p.x + p.width, top: p.y, bottom: p.y + p.height });
    }
  }
  return building
    .map(({ pieces: ps }) => {
      let text = '';
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (i > 0) {
          const prev = ps[i - 1];
          const gap = p.x - (prev.x + prev.width);
          if (gap > 0.22 * Math.max(prev.size, p.size) && !/\s$/.test(text) && !/^\s/.test(p.text)) text += ' ';
        }
        text += p.text;
      }
      const left = Math.min(...ps.map((p) => p.x));
      const top = Math.min(...ps.map((p) => p.y));
      const right = Math.max(...ps.map((p) => p.x + p.width));
      const bottom = Math.max(...ps.map((p) => p.y + p.height));
      return {
        indexes: ps.map((p) => p.index),
        text: text.replace(/\s+$/, ''),
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        size: ps[0].size,
        font: ps[0].font,
      };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}
