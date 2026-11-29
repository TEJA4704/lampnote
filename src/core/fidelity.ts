// Faithful loading and saving.
//
// The editor works on text whose line breaks are all "\n". This module
// remembers what the file really used (CRLF, LF, lone CR, or a mix) so that a
// save writes every untouched line back exactly as it was.

export interface EolException {
  /** 0-based index of the line whose ending differs from the dominant one. */
  line: number;
  eol: string;
}

export interface EolInfo {
  dominant: string;
  exceptions: EolException[];
}

export interface Decoded {
  /** Text with every line break normalised to "\n". */
  text: string;
  eol: EolInfo;
}

export function splitEol(raw: string, defaultEol = '\n'): Decoded {
  const parts: string[] = [];
  const eols: string[] = [];
  const re = /\r\n|\r|\n/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    parts.push(raw.slice(last, m.index));
    eols.push(m[0]);
    last = m.index + m[0].length;
  }
  parts.push(raw.slice(last));

  const counts = new Map<string, number>();
  for (const e of eols) counts.set(e, (counts.get(e) ?? 0) + 1);
  let dominant = defaultEol;
  let best = 0;
  for (const [e, c] of counts) {
    if (c > best) {
      best = c;
      dominant = e;
    }
  }
  const exceptions: EolException[] = [];
  eols.forEach((e, i) => {
    if (e !== dominant) exceptions.push({ line: i, eol: e });
  });
  return { text: parts.join('\n'), eol: { dominant, exceptions } };
}

/** Rebuild the on-disk text. `eolFor(i)` gives the ending of line i. */
export function joinEol(lines: Iterable<string>, eolFor: (lineIndex: number) => string): string {
  let out = '';
  let i = 0;
  let first = true;
  for (const line of lines) {
    if (!first) out += eolFor(i - 1);
    out += line;
    first = false;
    i++;
  }
  return out;
}

export function describeEol(eol: string): string {
  return eol === '\r\n' ? 'CRLF' : eol === '\r' ? 'CR' : 'LF';
}

/** A quick, stable text hash (FNV-1a, 32 bit) used for change detection. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0') + '-' + text.length.toString(36);
}
