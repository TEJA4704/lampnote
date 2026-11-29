// Extra Markdown syntax on top of CommonMark + GitHub Flavored Markdown.
// Every addition is an existing plain-text convention:
//   ==highlight==, $maths$, $$ blocks, [[wiki links]], YAML front matter and
//   CriticMarkup ({++add++} {--del--} {~~old~>new~~} {>>comment<<} {==mark==}).

import type { BlockContext, InlineContext, Line, MarkdownConfig } from '@lezer/markdown';

const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' };

export const Highlight: MarkdownConfig = {
  defineNodes: [{ name: 'Highlight' }, { name: 'HighlightMark' }],
  parseInline: [
    {
      name: 'Highlight',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 61 /* = */ || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        return cx.addDelimiter(HighlightDelim, pos, pos + 2, !sAfter, !sBefore);
      },
      after: 'Emphasis',
    },
  ],
};

export const InlineMath: MarkdownConfig = {
  defineNodes: [{ name: 'InlineMath' }, { name: 'MathMark' }],
  parseInline: [
    {
      name: 'InlineMath',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 36 /* $ */) return -1;
        const dbl = cx.char(pos + 1) === 36;
        const open = dbl ? 2 : 1;
        const start = pos + open;
        if (start >= cx.end) return -1;
        const first = cx.char(start);
        if (!dbl && (first === 32 || first === 9 || first === 10 || first === 36)) return -1;
        for (let i = start; i < cx.end; i++) {
          const ch = cx.char(i);
          if (ch === 92 /* \ */) {
            i++;
            continue;
          }
          if (ch !== 36) continue;
          if (dbl) {
            if (cx.char(i + 1) !== 36) continue;
            if (i === start) return -1;
            return cx.addElement(
              cx.elt('InlineMath', pos, i + 2, [cx.elt('MathMark', pos, pos + 2), cx.elt('MathMark', i, i + 2)]),
            );
          }
          const prev = cx.char(i - 1);
          const nxt = cx.char(i + 1);
          // "$5 and $10" is money, not maths.
          if (prev === 32 || prev === 9 || prev === 10) return -1;
          if (nxt >= 48 && nxt <= 57) return -1;
          return cx.addElement(
            cx.elt('InlineMath', pos, i + 1, [cx.elt('MathMark', pos, pos + 1), cx.elt('MathMark', i, i + 1)]),
          );
        }
        return -1;
      },
    },
  ],
};

export const MathBlock: MarkdownConfig = {
  defineNodes: [{ name: 'MathBlock', block: true }],
  parseBlock: [
    {
      name: 'MathBlock',
      before: 'LinkReference',
      endLeaf: (_cx: BlockContext, line: Line) => line.next === 36 && line.text.charCodeAt(line.pos + 1) === 36,
      parse(cx: BlockContext, line: Line) {
        if (line.next !== 36 || line.text.charCodeAt(line.pos + 1) !== 36) return false;
        const start = cx.lineStart + line.pos;
        const rest = line.text.slice(line.pos + 2);
        const close = rest.lastIndexOf('$$');
        if (close > 0 && rest.slice(close + 2).trim() === '') {
          const end = cx.lineStart + line.text.length;
          cx.nextLine();
          cx.addElement(cx.elt('MathBlock', start, end));
          return true;
        }
        let end = cx.lineStart + line.text.length;
        while (cx.nextLine() && (line as any).depth >= (cx as any).stack.length) {
          end = cx.lineStart + line.text.length;
          if (/\$\$\s*$/.test(line.text)) {
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt('MathBlock', start, end));
        return true;
      },
    },
  ],
};

export const FrontMatter: MarkdownConfig = {
  defineNodes: [{ name: 'FrontMatter', block: true }],
  parseBlock: [
    {
      name: 'FrontMatter',
      before: 'LinkReference',
      parse(cx: BlockContext, line: Line) {
        if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text)) return false;
        let end = line.text.length;
        while (cx.nextLine()) {
          end = cx.lineStart + line.text.length;
          if (/^(---|\.\.\.)\s*$/.test(line.text)) {
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt('FrontMatter', 0, end));
        return true;
      },
    },
  ],
};

export const WikiLink: MarkdownConfig = {
  defineNodes: [{ name: 'WikiLink' }, { name: 'WikiMark' }],
  parseInline: [
    {
      name: 'WikiLink',
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 91 /* [ */ || cx.char(pos + 1) !== 91) return -1;
        let i = pos + 2;
        for (; i < cx.end - 1; i++) {
          const ch = cx.char(i);
          if (ch === 10 || ch === 91) return -1;
          if (ch === 93 && cx.char(i + 1) === 93) break;
        }
        if (i >= cx.end - 1 || i === pos + 2) return -1;
        return cx.addElement(
          cx.elt('WikiLink', pos, i + 2, [cx.elt('WikiMark', pos, pos + 2), cx.elt('WikiMark', i, i + 2)]),
        );
      },
    },
  ],
};

const CRITIC: Record<string, [string, string]> = {
  '++': ['CriticInsert', '++}'],
  '--': ['CriticDelete', '--}'],
  '~~': ['CriticSubst', '~~}'],
  '>>': ['CriticComment', '<<}'],
  '==': ['CriticHighlight', '==}'],
};

export const CriticMarkup: MarkdownConfig = {
  defineNodes: [
    { name: 'CriticInsert' },
    { name: 'CriticDelete' },
    { name: 'CriticSubst' },
    { name: 'CriticComment' },
    { name: 'CriticHighlight' },
    { name: 'CriticMark' },
  ],
  parseInline: [
    {
      name: 'CriticMarkup',
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== 123 /* { */) return -1;
        const key = cx.slice(pos + 1, pos + 3);
        const spec = CRITIC[key];
        if (!spec) return -1;
        const rest = cx.slice(pos + 3, cx.end);
        const idx = rest.indexOf(spec[1]);
        if (idx < 0) return -1;
        const end = pos + 3 + idx + 3;
        return cx.addElement(
          cx.elt(spec[0], pos, end, [cx.elt('CriticMark', pos, pos + 3), cx.elt('CriticMark', end - 3, end)]),
        );
      },
    },
  ],
};

export const markdownExtensions: MarkdownConfig[] = [FrontMatter, MathBlock, InlineMath, Highlight, WikiLink, CriticMarkup];
