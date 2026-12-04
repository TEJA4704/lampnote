// The PDF's own text, by PDFium (the module `mod` of EmbedPDF's PDFium build): the pieces of a
// page listed, their words changed (a piece, or a whole line of pieces), a piece removed, a new
// line added. Used by the PDF worker
// (./worker.ts); kept apart so that it can be checked in Node with the same PDFium.
import type { TextChange, TextPiece } from './tools';

/** `FPDFPageObj_GetType` of a piece of text. */
const TEXT_OBJECT = 1;

/** Memory in PDFium's heap, for the numbers and words its calls fill in or read. */
function memory(mod: any) {
  const m = mod.pdfium;
  const taken: number[] = [];
  const take = (n: number) => {
    const p = m.wasmExports.malloc(Math.max(8, n));
    taken.push(p);
    return p;
  };
  return {
    take,
    floats: (n: number) => take(4 * n),
    float: (p: number, i = 0) => m.HEAPF32[(p >> 2) + i] as number,
    setFloat: (p: number, i: number, v: number) => {
      m.HEAPF32[(p >> 2) + i] = v;
    },
    uint: (p: number) => m.HEAPU32[p >> 2] as number,
    /** Words as PDFium takes them: UTF-16, ending in a zero. */
    wide(text: string) {
      const p = take(2 * (text.length + 1));
      for (let i = 0; i < text.length; i++) m.HEAPU16[(p >> 1) + i] = text.charCodeAt(i);
      m.HEAPU16[(p >> 1) + text.length] = 0;
      return p;
    },
    readWide(p: number, bytes: number) {
      let s = '';
      for (let i = 0; i < bytes / 2; i++) {
        const c = m.HEAPU16[(p >> 1) + i];
        if (!c) break;
        s += String.fromCharCode(c);
      }
      return s;
    },
    readText(p: number, bytes: number) {
      let s = '';
      for (let i = 0; i < bytes; i++) {
        const c = m.HEAPU8[p + i];
        if (!c) break;
        s += String.fromCharCode(c);
      }
      return s;
    },
    free() {
      for (const p of taken) m.wasmExports.free(p);
      taken.length = 0;
    },
  };
}

/** The page's crop box (its visible part), in PDF units: left, bottom, right, top. */
function cropOf(mod: any, mem: ReturnType<typeof memory>, page: number): [number, number, number, number] {
  const b = mem.floats(4);
  const at = (i: number) => b + 4 * i;
  if (mod.FPDFPage_GetCropBox(page, at(0), at(1), at(2), at(3)) || mod.FPDFPage_GetMediaBox(page, at(0), at(1), at(2), at(3))) {
    const l = mem.float(b, 0), bo = mem.float(b, 1), r = mem.float(b, 2), t = mem.float(b, 3);
    return [Math.min(l, r), Math.min(bo, t), Math.max(l, r), Math.max(bo, t)];
  }
  return [0, 0, 612, 792];
}

function textOf(mod: any, mem: ReturnType<typeof memory>, obj: number, textPage: number): string {
  const n = mod.FPDFTextObj_GetText(obj, textPage, 0, 0);
  if (n <= 2) return '';
  const p = mem.take(n);
  mod.FPDFTextObj_GetText(obj, textPage, p, n);
  return mem.readWide(p, n);
}

/** A piece's font: its name, and whether it is serif, fixed-width, bold, italic. */
function fontOf(mod: any, mem: ReturnType<typeof memory>, obj: number) {
  const font = mod.FPDFTextObj_GetFont(obj);
  let name = '';
  if (font) {
    const n = mod.FPDFFont_GetBaseFontName(font, 0, 0);
    if (n > 1) {
      const p = mem.take(n);
      mod.FPDFFont_GetBaseFontName(font, p, n);
      name = mem.readText(p, n).replace(/^[A-Z]{6}\+/, '');
    }
  }
  const flags = font ? mod.FPDFFont_GetFlags(font) : 0;
  const weight = font ? mod.FPDFFont_GetWeight(font) : 400;
  return {
    name,
    mono: (flags & 1) !== 0 || /courier|mono|consol/i.test(name),
    serif: (flags & 2) !== 0 || /times|serif|georgia|garamond|roman|book/i.test(name),
    bold: weight >= 600 || /bold|black|heavy|semibold/i.test(name),
    italic: (flags & 0x40) !== 0 || /italic|oblique/i.test(name),
  };
}

/** The standard font (one every PDF reader has) closest to a piece's own. */
function standardFontFor(f: ReturnType<typeof fontOf>): string {
  if (f.mono) return f.bold && f.italic ? 'Courier-BoldOblique' : f.bold ? 'Courier-Bold' : f.italic ? 'Courier-Oblique' : 'Courier';
  if (f.serif) return f.bold && f.italic ? 'Times-BoldItalic' : f.bold ? 'Times-Bold' : f.italic ? 'Times-Italic' : 'Times-Roman';
  return f.bold && f.italic ? 'Helvetica-BoldOblique' : f.bold ? 'Helvetica-Bold' : f.italic ? 'Helvetica-Oblique' : 'Helvetica';
}

/** The page's text pieces, where they are (page space: from the crop box's top-left, y down). */
export function listText(mod: any, docPtr: number, pageIndex: number): TextPiece[] {
  const mem = memory(mod);
  const page = mod.FPDF_LoadPage(docPtr, pageIndex);
  if (!page) throw new Error('That page could not be read.');
  const textPage = mod.FPDFText_LoadPage(page);
  try {
    const [cl, , , ct] = cropOf(mod, mem, page);
    const out: TextPiece[] = [];
    const n = mod.FPDFPage_CountObjects(page);
    const b = mem.floats(4);
    const size = mem.floats(1);
    const m = mem.floats(6);
    for (let i = 0; i < n; i++) {
      const obj = mod.FPDFPage_GetObject(page, i);
      if (!obj || mod.FPDFPageObj_GetType(obj) !== TEXT_OBJECT) continue;
      const text = textOf(mod, mem, obj, textPage);
      if (!text.trim()) continue;
      if (!mod.FPDFPageObj_GetBounds(obj, b, b + 4, b + 8, b + 12)) continue;
      const l = mem.float(b, 0), bo = mem.float(b, 1), r = mem.float(b, 2), t = mem.float(b, 3);
      let pts = 12;
      if (mod.FPDFTextObj_GetFontSize(obj, size)) pts = mem.float(size);
      if (mod.FPDFPageObj_GetMatrix(obj, m)) pts *= Math.hypot(mem.float(m, 2), mem.float(m, 3)) || 1;
      out.push({ index: i, text, x: l - cl, y: ct - t, width: r - l, height: t - bo, size: Math.round(pts * 100) / 100, font: fontOf(mod, mem, obj).name });
    }
    return out;
  } finally {
    if (textPage) mod.FPDFText_ClosePage(textPage);
    mod.FPDF_ClosePage(page);
    mem.free();
  }
}

/** Change a page's text, then write the PDF as it was with the change added to its end. */
export function editText(mod: any, docPtr: number, pageIndex: number, changes: TextChange[]): { fellBack: number } {
  const mem = memory(mod);
  const page = mod.FPDF_LoadPage(docPtr, pageIndex);
  if (!page) throw new Error('That page could not be read.');
  let fellBack = 0;
  try {
    const [cl, , , ct] = cropOf(mod, mem, page);
    // The pieces named, taken before anything moves the list.
    const objs = new Map<number, number>();
    for (const c of changes) {
      if (c.do === 'add') continue;
      for (const index of c.do === 'line' ? c.indexes : [c.index]) {
        const obj = mod.FPDFPage_GetObject(page, index);
        if (!obj || mod.FPDFPageObj_GetType(obj) !== TEXT_OBJECT) throw new Error('That text is no longer where it was. Read the page again and try once more.');
        objs.set(index, obj);
      }
    }
    const remove = (obj: number) => {
      if (mod.FPDFPage_RemoveObject(page, obj)) mod.FPDFPageObj_Destroy(obj);
    };
    const m6 = mem.floats(6);
    const matrixOf = (obj: number): number[] | null => (mod.FPDFPageObj_GetMatrix(obj, m6) ? [0, 1, 2, 3, 4, 5].map((i) => mem.float(m6, i)) : null);
    /**
     * A line whose letters each lean or sit a little apart (a hand-written look) is written as
     * one piece: straight along its direction (rounded to a quarter turn when within 10 degrees
     * of one), on the middle of its letters' baselines, from where its first letter starts.
     */
    const straighten = (first: number, all: number[]) => {
      const fm = matrixOf(first);
      if (!fm) return;
      const [a, b, c, d, e, f] = fm;
      const sx = Math.hypot(a, b);
      const sy = Math.hypot(c, d);
      if (!sx || !sy) return;
      let angle = Math.atan2(b, a);
      const quarter = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(angle - quarter) <= (10 * Math.PI) / 180) angle = quarter;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // Across the line: how far each letter's start sits; the middle one is the line's baseline.
      const across = (x: number, y: number) => -sin * x + cos * y;
      const offsets = all
        .map((o) => matrixOf(o))
        .filter((om): om is number[] => !!om)
        .map((om) => across(om[4], om[5]))
        .sort((p, q) => p - q);
      const middle = offsets.length ? offsets[Math.floor(offsets.length / 2)] : across(e, f);
      const shift = middle - across(e, f);
      const values = [sx * cos, sx * sin, -sy * sin, sy * cos, e - sin * shift, f + cos * shift];
      values.forEach((v, i) => mem.setFloat(m6, i, v));
      mod.FPDFPageObj_SetMatrix(first, m6);
    };
    for (const c of changes) {
      if (c.do === 'remove') {
        remove(objs.get(c.index)!);
        continue;
      }
      if (c.do === 'line') {
        const all = c.indexes.map((i) => objs.get(i)!);
        if (!c.text.trim()) {
          all.forEach(remove);
          continue;
        }
        if (all.length > 1) straighten(all[0], all);
        // The first piece takes the line's words (below, as one piece's words do); the others go
        // once that has worked.
        fellBack += setWords(all[0], c.indexes[0], c.text);
        all.slice(1).forEach(remove);
        continue;
      }
      if (c.do === 'add') {
        const obj = mod.FPDFPageObj_NewTextObj(docPtr, 'Helvetica', c.size);
        if (!obj || !mod.FPDFText_SetText(obj, mem.wide(c.text))) throw new Error('The new text could not be made.');
        // Upright as the page is shown, also on a page turned by its own /Rotate.
        const quarter = ((mod.FPDFPage_GetRotation(page) % 4) + 4) % 4;
        const cos = [1, 0, -1, 0][quarter];
        const sin = [0, 1, 0, -1][quarter];
        mod.FPDFPageObj_Transform(obj, cos, sin, -sin, cos, cl + c.x, ct - c.y);
        mod.FPDFPageObj_SetFillColor(obj, 0, 0, 0, 255);
        mod.FPDFPage_InsertObject(page, obj);
        // Read back from the page (a piece not on a page has no words to read): a letter the
        // standard font cannot draw takes the new line out again.
        const check = mod.FPDFText_LoadPage(page);
        const written = check ? textOf(mod, mem, obj, check) : c.text;
        if (check) mod.FPDFText_ClosePage(check);
        if (written.replace(/\s+/g, ' ').trim() !== c.text.replace(/\s+/g, ' ').trim()) {
          remove(obj);
          const odd = [...new Set([...c.text].filter((ch) => !/\s/.test(ch) && !written.includes(ch)))].join(' ');
          throw new Error(`LETTERS: a new line is written in a standard font, which has only the Western letters${odd ? ` (not ${odd})` : ''}. Nothing was changed.`);
        }
        continue;
      }
      fellBack += setWords(objs.get(c.index)!, c.index, c.text);
    }
    if (!mod.FPDFPage_GenerateContent(page)) throw new Error('The page could not be written again.');
    return { fellBack };

    /**
     * New words in a piece's own font; read back, and when its font lacks a letter (a font in a
     * PDF often carries only the letters it used), the closest standard font instead, at the
     * same place, size and colour. 1 when the standard font stood in, else 0.
     */
    function setWords(obj: number, index: number, want: string): number {
      if (!mod.FPDFText_SetText(obj, mem.wide(want))) throw new Error('The text could not be changed.');
      const check = mod.FPDFText_LoadPage(page);
      const got = check ? textOf(mod, mem, obj, check) : '';
      if (check) mod.FPDFText_ClosePage(check);
      if (got.replace(/\s+/g, ' ').trim() === want.replace(/\s+/g, ' ').trim()) return 0;
      const f = fontOf(mod, mem, obj);
      const size = mem.floats(1);
      const m = mem.floats(6);
      const rgba = mem.take(16);
      const pts = mod.FPDFTextObj_GetFontSize(obj, size) ? mem.float(size) : 12;
      const hasMatrix = mod.FPDFPageObj_GetMatrix(obj, m);
      const hasColour = mod.FPDFPageObj_GetFillColor(obj, rgba, rgba + 4, rgba + 8, rgba + 12);
      const fresh = mod.FPDFPageObj_NewTextObj(docPtr, standardFontFor(f), pts);
      if (!fresh || !mod.FPDFText_SetText(fresh, mem.wide(want))) throw new Error('The text could not be changed.');
      if (hasMatrix) mod.FPDFPageObj_SetMatrix(fresh, m);
      if (hasColour) mod.FPDFPageObj_SetFillColor(fresh, mem.uint(rgba), mem.uint(rgba + 4), mem.uint(rgba + 8), mem.uint(rgba + 12));
      else mod.FPDFPageObj_SetFillColor(fresh, 0, 0, 0, 255);
      mod.FPDFPage_InsertObjectAtIndex(page, fresh, index);
      remove(obj);
      // The standard fonts write the Western letters only: anything else would come out as
      // wrong letters. Nothing is written then, and the person is told.
      const again = mod.FPDFText_LoadPage(page);
      const written = again ? textOf(mod, mem, fresh, again) : '';
      if (again) mod.FPDFText_ClosePage(again);
      if (written.replace(/\s+/g, ' ').trim() !== want.replace(/\s+/g, ' ').trim()) {
        const odd = [...new Set([...want].filter((ch) => !/\s/.test(ch) &&!written.includes(ch)))].join(' ');
        throw new Error(`LETTERS: this PDF's font does not have ${odd ? `the letters ${odd}` : 'some of these letters'}, and the standard fonts that stand in for it have only the Western ones. Nothing was changed.`);
      }
      return 1;
    }
  } finally {
    mod.FPDF_ClosePage(page);
    mem.free();
  }
}

