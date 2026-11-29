// A fast line scanner that pulls structure out of Markdown text: headings,
// links, images, wiki links, tags, tasks and word counts. It is used for the
// outline, the folder index, backlinks and the "unread section" dots.

import { hashText } from './fidelity';
import { slugify } from './path';

export interface Heading {
  level: number;
  text: string;
  line: number; // 0-based
  from: number;
  to: number;
  slug: string;
  /** Section number such as "2.1" (computed from heading order). */
  number: string;
}

export interface LinkRef {
  kind: 'link' | 'image' | 'wiki';
  target: string;
  anchor: string;
  text: string;
  line: number;
  from: number;
  to: number;
}

export interface Section {
  heading: Heading | null;
  from: number;
  to: number;
  /** Hash of the section's own text (up to the next heading). */
  hash: string;
}

export interface ScanResult {
  headings: Heading[];
  links: LinkRef[];
  tags: { tag: string; line: number }[];
  tasks: { done: boolean; text: string; line: number }[];
  sections: Section[];
  words: number;
  chars: number;
  title: string;
}

const LINK_RE = /(!?)\[((?:[^\[\]\\]|\\.|\[[^\[\]]*\])*)\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const WIKI_RE = /(!?)\[\[([^\[\]|#\n]*)(?:#([^\[\]|\n]+))?(?:\|([^\[\]\n]+))?\]\]/g;
const HTML_IMG_RE = /<img\s[^>]*?src=["']([^"']+)["']/gi;
const TAG_RE = /(^|[\s(>])#([\p{L}_][\p{L}\p{N}_/-]*)/gu;
const WORD_RE = /[\p{L}\p{N}\p{M}'’_-]+/gu;
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿가-힯]/g;

export function stripInline(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|==)/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\`*_{}\[\]()#+\-.!|])/g, '$1')
    .trim();
}

/** Blank out inline code so link-like text inside it is ignored (offsets kept). */
function maskCode(line: string): string {
  return line.replace(/(`+)([^`]|[^`].*?[^`])\1(?!`)/g, (m) => ' '.repeat(m.length));
}

export function countWords(text: string): number {
  const cjk = text.match(CJK_RE)?.length ?? 0;
  const rest = text.replace(CJK_RE, ' ').match(WORD_RE)?.length ?? 0;
  return cjk + rest;
}

export function scan(text: string): ScanResult {
  const headings: Heading[] = [];
  const links: LinkRef[] = [];
  const tags: { tag: string; line: number }[] = [];
  const tasks: { done: boolean; text: string; line: number }[] = [];
  const slugCounts = new Map<string, number>();
  const counters = [0, 0, 0, 0, 0, 0];
  let words = 0;

  const lines = text.split('\n');
  let pos = 0;
  let fence: string | null = null;
  let inFront = false;
  let inMath = false;
  let prevText: { line: number; from: number; to: number; text: string } | null = null;

  const addHeading = (level: number, raw: string, line: number, from: number, to: number) => {
    const t = stripInline(raw);
    let slug = slugify(t);
    const n = slugCounts.get(slug) ?? 0;
    slugCounts.set(slug, n + 1);
    if (n > 0) slug = `${slug}-${n}`;
    counters[level - 1]++;
    for (let i = level; i < 6; i++) counters[i] = 0;
    const first = counters.findIndex((c) => c > 0);
    const number = counters.slice(first < 0 ? 0 : first, level).join('.');
    headings.push({ level, text: t, line, from, to, slug, number });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const from = pos;
    const to = pos + line.length;
    pos = to + 1;

    if (i === 0 && /^---\s*$/.test(line)) {
      inFront = true;
      continue;
    }
    if (inFront) {
      if (/^(---|\.\.\.)\s*$/.test(line)) inFront = false;
      continue;
    }
    const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(line)) fence = null;
      prevText = null;
      continue;
    }
    if (fm) {
      fence = fm[1];
      prevText = null;
      continue;
    }
    if (/^\s{0,3}\$\$/.test(line)) {
      const single = /^\s{0,3}\$\$.+\$\$\s*$/.test(line);
      if (!single) inMath = !inMath;
      prevText = null;
      continue;
    }
    if (inMath) continue;

    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (atx) {
      addHeading(atx[1].length, atx[2] ?? '', i, from, to);
      prevText = null;
      words += countWords(atx[2] ?? '');
      continue;
    }
    if (prevText && /^ {0,3}(=+|-+)[ \t]*$/.test(line)) {
      const level = line.trim()[0] === '=' ? 1 : 2;
      addHeading(level, prevText.text, prevText.line, prevText.from, to);
      prevText = null;
      continue;
    }

    const masked = maskCode(line);
    let m: RegExpExecArray | null;
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(masked))) {
      let target = m[3];
      if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
      let anchor = '';
      const hashAt = target.indexOf('#');
      if (hashAt >= 0 && !/^[a-z][a-z0-9+.-]*:/i.test(target)) {
        anchor = target.slice(hashAt + 1);
        target = target.slice(0, hashAt);
      }
      links.push({ kind: m[1] ? 'image' : 'link', target, anchor, text: m[2], line: i, from: from + m.index, to: from + m.index + m[0].length });
    }
    WIKI_RE.lastIndex = 0;
    while ((m = WIKI_RE.exec(masked))) {
      links.push({
        kind: m[1] ? 'image' : 'wiki',
        target: (m[2] ?? '').trim(),
        anchor: (m[3] ?? '').trim(),
        text: (m[4] ?? m[2] ?? '').trim(),
        line: i,
        from: from + m.index,
        to: from + m.index + m[0].length,
      });
    }
    HTML_IMG_RE.lastIndex = 0;
    while ((m = HTML_IMG_RE.exec(masked))) {
      links.push({ kind: 'image', target: m[1], anchor: '', text: '', line: i, from: from + m.index, to: from + m.index + m[0].length });
    }
    TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(masked))) tags.push({ tag: m[2], line: i });

    const task = /^\s*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    if (task) tasks.push({ done: task[1] !== ' ', text: stripInline(task[2]), line: i });

    words += countWords(masked);
    prevText = line.trim() && !/^\s*([-*+>]|\d+[.)])\s/.test(line) && !/^\s*\|/.test(line) ? { line: i, from, to, text: line } : null;
  }

  // Sections: each heading owns the text up to the next heading.
  const sections: Section[] = [];
  const bounds = headings.map((h) => h.from);
  if (!headings.length || headings[0].from > 0) {
    const end = headings.length ? headings[0].from : text.length;
    if (text.slice(0, end).trim()) sections.push({ heading: null, from: 0, to: end, hash: hashText(text.slice(0, end).trim()) });
  }
  headings.forEach((h, i) => {
    const end = i + 1 < bounds.length ? bounds[i + 1] : text.length;
    sections.push({ heading: h, from: h.from, to: end, hash: hashText(text.slice(h.from, end).trim()) });
  });

  const title = headings.find((h) => h.level === 1)?.text ?? headings[0]?.text ?? '';
  return { headings, links, tags, tasks, sections, words, chars: text.length, title };
}

/** The section (heading and everything under it, including sub-headings). */
export function subtreeRange(headings: Heading[], index: number, docLength: number): { from: number; to: number } {
  const h = headings[index];
  let to = docLength;
  for (let i = index + 1; i < headings.length; i++) {
    if (headings[i].level <= h.level) {
      to = headings[i].from;
      break;
    }
  }
  return { from: h.from, to };
}
