// Live preview: the text file stays exactly as it is; this layer only decides
// how it is drawn. Markdown symbols hide when the cursor is away, and tables,
// maths, diagrams, charts and pictures are shown in place of their source.

import { EditorState, Extension, Range, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType, hoverTooltip, keymap } from '@codemirror/view';
import { ensureSyntaxTree, forceParsing, syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { Tree } from '@lezer/common';
import type { SyntaxNode, TreeBuffer } from '@lezer/common';
import { RENDERED_LANGS, emojiMap, renderInline } from '../render/markdown';
import { sanitizeHtml } from '../render/blocks';
import { docContext, pressField, previewMode, refreshPreview, scanOf, selTouches, setPress, syntaxLevel } from './context';
import { TableWidget, focusTableAt } from './tableWidget';
import {
  BulletWidget, CalloutLabelWidget, ChartLinkWidget, CheckboxWidget, CodeHeaderWidget, DiagramWidget, EmojiWidget, HiddenMarker,
  HrWidget, HtmlWidget, ImageWidget, IndentWidget, MathWidget, TocWidget,
} from './widgets';
import { TABLE_ID_LINE, chartLinkStatus, linkedTableId, parseChartLink, tableIdsIn } from '../core/chartLink';
import { h, icon } from '../ui/dom';

// ---------------------------------------------------------------- blocks

interface BlockSpec {
  kind: 'table' | 'math' | 'fence' | 'image' | 'html' | 'toc' | 'comment';
  from: number;
  to: number;
  block: boolean;
  data: any;
}

interface BlockState {
  specs: BlockSpec[];
  deco: DecorationSet;
  tree: Tree;
}

function wholeLines(state: EditorState, from: number, to: number): { from: number; to: number } | null {
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  if (state.doc.sliceString(first.from, from).trim() !== '') return null;
  if (state.doc.sliceString(to, last.to).trim() !== '') return null;
  return { from: first.from, to: last.to };
}

function attr(tag: string, name: string): string {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : '';
}

class CommentChip extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    const el = h('div', { class: 'cm-comment-chip', title: 'Hidden comment. Click to show it.' }, icon('comment', 12));
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
      view.focus();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/**
 * Every piece of the document that is drawn as something else (a table, a formula, a diagram,
 * a picture…), in the order they come.
 *
 * The parser keeps the parts of its tree that a change did not touch, as the very same objects.
 * So the pieces found in a part are remembered against that object, with their places counted
 * from the part's own start; after a keystroke only the part that holds the changed paragraph
 * is looked through again. Looking through the whole tree each time took 16 ms per letter in a
 * 5 MB document.
 */
const piecesOf = new WeakMap<object, BlockSpec[]>();

function collectBlocks(state: EditorState, tree: Tree): BlockSpec[] {
  return piecesIn(state, tree, tree, 0);
}

function piecesIn(state: EditorState, root: Tree, part: Tree | TreeBuffer, start: number): BlockSpec[] {
  const known = piecesOf.get(part);
  if (known) return known;
  let found: BlockSpec[];
  if (part instanceof Tree && (part === root || part.type.isAnonymous)) {
    // The top of the tree, or one of the nameless groups the parser makes to keep a long run of
    // blocks in balance: put together from its own parts.
    found = [];
    for (let i = 0; i < part.children.length; i++) {
      const at = part.positions[i];
      for (const s of piecesIn(state, root, part.children[i], start + at)) found.push(at ? { ...s, from: s.from + at, to: s.to + at } : s);
    }
  } else {
    // One block (or one packed run of small blocks): look through it.
    found = part.length ? scanForBlocks(state, root, start, start + part.length).map((s) => ({ ...s, from: s.from - start, to: s.to - start })) : [];
  }
  piecesOf.set(part, found);
  return found;
}

/** The pieces whose source starts in [from, to). */
function scanForBlocks(state: EditorState, tree: Tree, from: number, to: number): BlockSpec[] {
  const out: BlockSpec[] = [];
  const doc = state.doc;
  tree.iterate({
    from,
    to,
    enter(node) {
      // The document itself starts before this stretch and holds it: walk in. A neighbour that only
      // touches the stretch (it ends where this starts, or starts where this ends) is not ours.
      if (node.from < from) return node.to > from ? undefined : false;
      if (node.from >= to) return false;
      switch (node.name) {
        case 'Table': {
          const r = wholeLines(state, node.from, node.to);
          if (r) out.push({ kind: 'table', ...r, block: true, data: doc.sliceString(r.from, r.to) });
          return false;
        }
        case 'MathBlock': {
          const r = wholeLines(state, node.from, node.to);
          if (r) {
            const tex = doc.sliceString(node.from, node.to).replace(/^\$\$/, '').replace(/\$\$\s*$/, '').trim();
            out.push({ kind: 'math', ...r, block: true, data: tex });
          }
          return false;
        }
        case 'FencedCode': {
          const info = node.node.getChild('CodeInfo');
          const lang = info ? doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : '';
          if (RENDERED_LANGS.has(lang)) {
            const r = wholeLines(state, node.from, node.to);
            if (r) {
              const first = doc.lineAt(node.from);
              const last = doc.lineAt(node.to);
              const closed = last.number > first.number && /^\s*(`{3,}|~{3,})\s*$/.test(last.text);
              const from = Math.min(first.to + 1, node.to);
              const to = closed ? Math.max(from, last.from - 1) : node.to;
              out.push({ kind: 'fence', ...r, block: true, data: { lang, code: doc.sliceString(from, to) } });
            }
          }
          return false;
        }
        case 'Image': {
          const n = node.node;
          const url = n.getChild('URL');
          if (!url) return false;
          const title = n.getChild('LinkTitle');
          const marks = n.getChildren('LinkMark');
          const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : '';
          out.push({
            kind: 'image',
            from: node.from,
            to: node.to,
            block: false,
            data: { src: doc.sliceString(url.from, url.to), alt, title: title ? doc.sliceString(title.from + 1, title.to - 1) : '', width: '' },
          });
          return false;
        }
        case 'HTMLTag': {
          const text = doc.sliceString(node.from, node.to);
          if (/^<img\s/i.test(text)) {
            const style = attr(text, 'style');
            const zoom = /zoom:\s*([\d.]+%?)/.exec(style)?.[1] ?? '';
            out.push({
              kind: 'image',
              from: node.from,
              to: node.to,
              block: false,
              data: { src: attr(text, 'src'), alt: attr(text, 'alt'), title: attr(text, 'title'), width: attr(text, 'width') || zoom },
            });
          }
          return false;
        }
        case 'HTMLBlock': {
          const r = wholeLines(state, node.from, node.to);
          if (r) out.push({ kind: 'html', ...r, block: true, data: doc.sliceString(node.from, node.to) });
          return false;
        }
        case 'CommentBlock': {
          const r = wholeLines(state, node.from, node.to);
          if (r) out.push({ kind: 'comment', ...r, block: true, data: doc.sliceString(node.from, node.to) });
          return false;
        }
        case 'Paragraph': {
          if (node.to - node.from <= 8 && /^\[toc\]$/i.test(doc.sliceString(node.from, node.to).trim())) {
            const r = wholeLines(state, node.from, node.to);
            if (r) out.push({ kind: 'toc', ...r, block: true, data: null });
            return false;
          }
          return undefined;
        }
        case 'CodeBlock':
        case 'InlineCode':
        case 'FrontMatter':
        case 'LinkReference':
          return false;
      }
      return undefined;
    },
  });
  return out;
}

const tableIdCache = new WeakMap<object, Set<string>>();

function tableIdsOf(state: EditorState): Set<string> {
  let ids = tableIdCache.get(state.doc);
  if (!ids) {
    ids = tableIdsIn(state.doc.toString());
    tableIdCache.set(state.doc, ids);
  }
  return ids;
}

function buildBlocks(state: EditorState, specs: BlockSpec[]): DecorationSet {
  const mode = state.facet(previewMode);
  if (mode === 'source') return Decoration.none;
  const hideComments = mode === 'read' || state.facet(syntaxLevel) === 'hidden';
  const ctx = state.facet(docContext);
  const themeKey = ctx.themeKey();
  const ranges: Range<Decoration>[] = [];
  let tocSig: string | null = null;
  let tableIds: Set<string> | null = null;

  for (const s of specs) {
    const touched = mode !== 'read' && selTouches(state, s.from, s.to);
    switch (s.kind) {
      case 'table':
        if (!touched) ranges.push(Decoration.replace({ widget: new TableWidget(s.data, mode === 'read' || state.readOnly), block: true }).range(s.from, s.to));
        break;
      case 'math':
        if (!touched) ranges.push(Decoration.replace({ widget: new MathWidget(s.data, true), block: true }).range(s.from, s.to));
        else ranges.push(Decoration.widget({ widget: new MathWidget(s.data, true, true), block: true, side: 1 }).range(s.to));
        break;
      case 'fence':
        if (!touched) ranges.push(Decoration.replace({ widget: new DiagramWidget(s.data.lang, s.data.code, themeKey, false), block: true }).range(s.from, s.to));
        else ranges.push(Decoration.widget({ widget: new DiagramWidget(s.data.lang, s.data.code, themeKey, true), block: true, side: 1 }).range(s.to));
        break;
      case 'image': {
        const r = ctx.resolveAsset(s.data.src);
        const w = new ImageWidget(s.data.src, s.data.alt, s.data.title, s.data.width, r?.url ?? '', !!r?.blocked, touched);
        if (!touched) ranges.push(Decoration.replace({ widget: w }).range(s.from, s.to));
        else ranges.push(Decoration.widget({ widget: w, side: 1 }).range(s.to));
        break;
      }
      case 'html':
        if (!touched) ranges.push(Decoration.replace({ widget: new HtmlWidget(s.data, ctx.path, ctx.resolveAsset), block: true }).range(s.from, s.to));
        break;
      case 'toc':
        if (!touched) {
          tocSig ??= scanOf(state)
            .headings.map((x) => x.level + x.text)
            .join('\n');
          ranges.push(Decoration.replace({ widget: new TocWidget(tocSig), block: true }).range(s.from, s.to));
        }
        break;
      case 'comment': {
        if (touched || !hideComments) break;
        const text: string = s.data ?? '';
        const link = parseChartLink(text);
        let widget: WidgetType;
        if (link) {
          // The line that ties a chart to its table: say plainly when the table is gone.
          tableIds ??= tableIdsOf(state);
          widget = new ChartLinkWidget(chartLinkStatus(link, tableIds), linkedTableId(link) ?? '', mode === 'read');
        } else if (TABLE_ID_LINE.test(text)) widget = new HiddenMarker();
        else widget = new CommentChip();
        ranges.push(Decoration.replace({ widget, block: true }).range(s.from, s.to));
        break;
      }
    }
  }
  return Decoration.set(ranges, true);
}

/**
 * Up to this size the whole document is read (parsed) at once whenever it changes: that takes a
 * few hundredths of a second at most and means every table and diagram is drawn straight away.
 */
const PARSE_AT_ONCE = 200_000;

/**
 * A larger document is read in the background instead (`parseAhead` below), a piece at a time.
 *
 * Until 0.1.1 every keystroke asked for the whole document to be read again within 80 ms. In a
 * document of a few megabytes that never finished, and the editor library throws away reading
 * that is not finished when the next change comes. So each letter typed cost those 80 ms, for
 * nothing: about 0.12 s per letter in a 5 MB file. Now a keystroke uses what has been read so
 * far, which after the background reading is everything, and re-reads only the changed paragraph.
 */
function computeBlocks(state: EditorState): BlockState {
  const len = state.doc.length;
  const tree = len <= PARSE_AT_ONCE || syntaxTreeAvailable(state, len) ? (ensureSyntaxTree(state, len, 80) ?? syntaxTree(state)) : syntaxTree(state);
  const specs = collectBlocks(state, tree);
  return { specs, deco: buildBlocks(state, specs), tree: syntaxTree(state) };
}

export const blockField = StateField.define<BlockState>({
  create: computeBlocks,
  update(value, tr) {
    const force =
      tr.effects.some((e) => e.is(refreshPreview)) ||
      tr.startState.facet(previewMode) !== tr.state.facet(previewMode) ||
      tr.startState.facet(syntaxLevel) !== tr.state.facet(syntaxLevel) ||
      tr.startState.facet(docContext) !== tr.state.facet(docContext);
    if (tr.docChanged || force || syntaxTree(tr.state) !== value.tree) return computeBlocks(tr.state);
    if (tr.selection || tr.effects.some((e) => e.is(setPress))) return { ...value, deco: buildBlocks(tr.state, value.specs) };
    return value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

// ---------------------------------------------------------------- inline

const hiddenDeco = Decoration.replace({});
const dimDeco = Decoration.mark({ class: 'cm-md-mark' });
const BULLETS = ['•', '◦', '▪'];
const PAIRED_TAGS = /^<(u|kbd|mark|sub|sup|small|ins|del|span|font|b|i|s|em|strong)(\s[^>]*)?>$/i;
const CALLOUT_NAMES: Record<string, string> = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };

function safeInlineStyle(tag: string): string {
  const style = attr(tag, 'style');
  const color = attr(tag, 'color');
  const out: string[] = [];
  const ok = /^[#\w\s(),.%-]+$/;
  for (const part of style.split(';')) {
    const [k, v] = part.split(':').map((x) => x?.trim());
    if (!k || !v || !ok.test(v)) continue;
    if (/^(color|background-color|background|font-weight|font-style|text-decoration)$/i.test(k) && !/url|expression/i.test(v)) out.push(`${k}:${v}`);
  }
  if (color && ok.test(color)) out.push(`color:${color}`);
  return out.join(';');
}

interface InlineResult {
  deco: DecorationSet;
  atomic: DecorationSet;
}

function buildInline(view: EditorView): InlineResult {
  const state = view.state;
  const mode = state.facet(previewMode);
  if (mode === 'source') return { deco: Decoration.none, atomic: Decoration.none };
  const level = state.facet(syntaxLevel);
  const isRead = mode === 'read';
  const hideMarks = level === 'hidden' || isRead;
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const lines = new Map<number, { cls: Set<string>; style: string[] }>();
  const seen = new Set<string>();

  const touches = (from: number, to: number) => !isRead && selTouches(state, from, to);
  const hide = (from: number, to: number) => {
    if (to <= from) return;
    const key = `h${from}:${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(hiddenDeco.range(from, to));
  };
  const dim = (from: number, to: number) => {
    if (to > from) out.push(dimDeco.range(from, to));
  };
  const markHide = (from: number, to: number, touched: boolean) => (hideMarks && !touched ? hide(from, to) : dim(from, to));
  const mark = (from: number, to: number, cls: string, attributes?: Record<string, string>) => {
    if (to > from) out.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  };
  const replace = (from: number, to: number, widget: WidgetType, isAtomic = false) => {
    if (to <= from) return;
    const key = `r${from}:${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    const d = Decoration.replace({ widget }).range(from, to);
    out.push(d);
    if (isAtomic) atomic.push(d);
  };
  const addLine = (pos: number, cls: string, style?: string) => {
    let e = lines.get(pos);
    if (!e) lines.set(pos, (e = { cls: new Set(), style: [] }));
    for (const c of cls.split(' ')) if (c) e.cls.add(c);
    if (style && !e.style.includes(style)) e.style.push(style);
  };
  const eachLine = (from: number, to: number, lo: number, hi: number, fn: (l: { from: number; to: number; number: number; text: string }) => void) => {
    let l = doc.lineAt(Math.max(from, lo));
    const end = Math.min(to, hi);
    for (;;) {
      fn(l);
      if (l.to >= end || l.number >= doc.lines) break;
      l = doc.line(l.number + 1);
    }
  };
  const depthOf = (n: SyntaxNode | null, name: string) => {
    let d = 0;
    for (let p = n; p; p = p.parent) if (p.name === name) d++;
    return d;
  };
  const renderedBlock = (n: SyntaxNode) => wholeLines(state, n.from, n.to);

  const tree = syntaxTree(state);
  for (const { from: lo, to: hi } of view.visibleRanges) {
    let skipFrom = -1;
    let skipTo = -1;
    tree.iterate({
      from: lo,
      to: hi,
      enter(node) {
        if (node.from >= skipFrom && node.to <= skipTo) return false;
        const name = node.name;

        if (name.startsWith('ATXHeading')) {
          const lvl = +name.slice(-1);
          const line = doc.lineAt(node.from);
          addLine(line.from, `cm-h cm-h${lvl}`);
          const first = node.node.firstChild;
          const touched = touches(line.from, line.to);
          if (first && first.name === 'HeaderMark') {
            const end = Math.min(first.to + (doc.sliceString(first.to, first.to + 1) === ' ' ? 1 : 0), node.to);
            if (hideMarks && !touched) hide(first.from, end);
            else dim(first.from, first.to);
            const last = node.node.lastChild;
            if (last && last.from !== first.from && last.name === 'HeaderMark') {
              const start = doc.sliceString(last.from - 1, last.from) === ' ' ? last.from - 1 : last.from;
              if (hideMarks && !touched) hide(start, last.to);
              else dim(last.from, last.to);
            }
          }
          return undefined;
        }

        switch (name) {
          case 'SetextHeading1':
          case 'SetextHeading2': {
            const lvl = name.endsWith('1') ? 1 : 2;
            const markNode = node.node.getChild('HeaderMark');
            eachLine(node.from, markNode ? markNode.from - 1 : node.to, lo, hi, (l) => addLine(l.from, `cm-h cm-h${lvl}`));
            if (markNode) {
              dim(markNode.from, markNode.to);
              addLine(doc.lineAt(markNode.from).from, 'cm-setext-rule');
            }
            return undefined;
          }
          case 'FrontMatter': {
            const first = doc.lineAt(node.from).number;
            const last = doc.lineAt(node.to).number;
            eachLine(node.from, node.to, lo, hi, (l) =>
              addLine(l.from, 'cm-frontmatter' + (l.number === first ? ' cm-block-first' : '') + (l.number === last ? ' cm-block-last' : '')),
            );
            return false;
          }
          case 'Blockquote': {
            const firstLine = doc.lineAt(node.from);
            const depth = depthOf(node.node, 'Blockquote');
            const m = depth === 1 ? /^\s*>\s*\[!(\w+)\]([+-]?)[ \t]*(.*)$/.exec(firstLine.text) : null;
            const type = m ? m[1].toLowerCase() : '';
            const lastNo = doc.lineAt(node.to).number;
            eachLine(node.from, node.to, lo, hi, (l) =>
              addLine(
                l.from,
                `cm-quote cm-quote-${Math.min(depth, 3)}` +
                  (m ? ` cm-callout cm-callout-${type}` : '') +
                  (l.number === firstLine.number ? ' cm-block-first' : '') +
                  (l.number === lastNo ? ' cm-block-last' : ''),
              ),
            );
            if (m && hideMarks && !touches(firstLine.from, firstLine.to)) {
              const idx = firstLine.text.indexOf('[!');
              const end = idx + m[1].length + 3 + m[2].length;
              const hasTitle = m[3].trim().length > 0;
              replace(firstLine.from + idx, firstLine.from + end, new CalloutLabelWidget(type, hasTitle ? '' : (CALLOUT_NAMES[type] ?? m[1])));
              if (hasTitle) mark(firstLine.from + end, firstLine.to, 'cm-callout-title');
            }
            return undefined;
          }
          case 'QuoteMark': {
            const l = doc.lineAt(node.from);
            const end = Math.min(node.to + (doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0), l.to);
            if (hideMarks && !touches(node.from, end)) hide(node.from, end);
            else dim(node.from, node.to);
            return false;
          }
          case 'FencedCode': {
            const n = node.node;
            const info = n.getChild('CodeInfo');
            const lang = info ? doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : '';
            const first = doc.lineAt(node.from);
            const last = doc.lineAt(node.to);
            const touched = touches(first.from, last.to);
            if (RENDERED_LANGS.has(lang) && !touched && renderedBlock(n)) return false;
            eachLine(node.from, node.to, lo, hi, (l) =>
              addLine(l.from, 'cm-code' + (l.number === first.number ? ' cm-block-first' : '') + (l.number === last.number ? ' cm-block-last' : '')),
            );
            const marks = n.getChildren('CodeMark');
            const open = marks[0];
            const close = marks.length > 1 ? marks[marks.length - 1] : null;
            const closeOwn = close && doc.lineAt(close.from).number !== first.number && doc.lineAt(close.from).number === last.number;
            if (hideMarks && !touched) {
              if (open && first.to > open.from) replace(open.from, first.to, new CodeHeaderWidget(lang));
              else if (open) dim(open.from, open.to);
              addLine(first.from, 'cm-code-headline');
              if (closeOwn) {
                hide(close!.from, last.to);
                addLine(last.from, 'cm-code-footline');
              }
              skipFrom = first.from;
              skipTo = first.to;
            } else {
              if (open) dim(open.from, first.to);
              if (closeOwn) dim(close!.from, close!.to);
            }
            return undefined;
          }
          case 'CodeBlock':
            eachLine(node.from, node.to, lo, hi, (l) => addLine(l.from, 'cm-code'));
            return false;
          case 'MathBlock': {
            const first = doc.lineAt(node.from).number;
            const last = doc.lineAt(node.to).number;
            eachLine(node.from, node.to, lo, hi, (l) =>
              addLine(l.from, 'cm-code cm-math-src' + (l.number === first ? ' cm-block-first' : '') + (l.number === last ? ' cm-block-last' : '')),
            );
            return false;
          }
          case 'Table':
            eachLine(node.from, node.to, lo, hi, (l) => addLine(l.from, 'cm-table-src'));
            return false;
          case 'HTMLBlock':
          case 'CommentBlock':
            eachLine(node.from, node.to, lo, hi, (l) => addLine(l.from, name === 'HTMLBlock' ? 'cm-html-src' : 'cm-comment-line'));
            return false;
          case 'HorizontalRule': {
            const l = doc.lineAt(node.from);
            addLine(l.from, 'cm-hr-line');
            if (hideMarks && !touches(l.from, l.to)) replace(l.from, l.to, new HrWidget());
            else dim(node.from, node.to);
            return false;
          }
          case 'LinkReference': {
            const text = doc.sliceString(node.from, Math.min(node.to, node.from + 3));
            eachLine(node.from, node.to, lo, hi, (l) => addLine(l.from, text.startsWith('[^') ? 'cm-footnote-def' : 'cm-linkref'));
            return false;
          }
          case 'ListItem': {
            const n = node.node;
            const markNode = n.firstChild;
            if (!markNode || markNode.name !== 'ListMark') return undefined;
            const line = doc.lineAt(node.from);
            const depth = depthOf(n.parent, 'ListItem');
            const ordered = n.parent?.name === 'OrderedList';
            const next = markNode.nextSibling;
            const marker = next && next.name === 'Task' ? next.getChild('TaskMarker') : null;
            const prefixIsSpace = /^[ \t]*$/.test(doc.sliceString(line.from, markNode.from));
            if (hideMarks && prefixIsSpace) {
              if (markNode.from > line.from) replace(line.from, markNode.from, new IndentWidget(depth), true);
              let end = markNode.to;
              if (doc.sliceString(end, end + 1) === ' ') end++;
              if (marker) {
                let mEnd = marker.to;
                if (doc.sliceString(mEnd, mEnd + 1) === ' ') mEnd++;
                const checked = /x/i.test(doc.sliceString(marker.from, marker.to));
                replace(markNode.from, Math.min(mEnd, line.to), new CheckboxWidget(checked, marker.from - markNode.from), true);
                addLine(line.from, 'cm-li cm-task' + (checked ? ' cm-task-done' : ''), `--li-depth:${depth}`);
              } else {
                const text = ordered ? doc.sliceString(markNode.from, markNode.to) : BULLETS[depth % 3];
                replace(markNode.from, Math.min(end, line.to), new BulletWidget(text, ordered), true);
                addLine(line.from, 'cm-li', `--li-depth:${depth}`);
              }
            } else {
              dim(markNode.from, markNode.to);
              if (marker) dim(marker.from, marker.to);
            }
            return undefined;
          }
          case 'Paragraph':
          case 'Task': {
            const p = node.node.parent;
            if (p && p.name === 'ListItem' && hideMarks) {
              const depth = depthOf(p.parent, 'ListItem');
              const firstNo = doc.lineAt(p.from).number;
              eachLine(node.from, node.to, lo, hi, (l) => {
                if (l.number === firstNo) return;
                const ws = /^[ \t]*/.exec(l.text)![0].length;
                if (ws > 0) replace(l.from, l.from + ws, new IndentWidget(0), true);
                addLine(l.from, 'cm-li-cont', `--li-depth:${depth}`);
              });
            }
            return undefined;
          }
          case 'TaskMarker':
            return false;
          case 'Emphasis':
            mark(node.from, node.to, 'cm-em');
            return undefined;
          case 'StrongEmphasis':
            mark(node.from, node.to, 'cm-strong');
            return undefined;
          case 'Strikethrough':
            mark(node.from, node.to, 'cm-strike');
            return undefined;
          case 'Highlight':
            mark(node.from, node.to, 'cm-highlight');
            return undefined;
          case 'Subscript':
            mark(node.from, node.to, 'cm-sub');
            return undefined;
          case 'Superscript':
            mark(node.from, node.to, 'cm-sup');
            return undefined;
          case 'InlineCode': {
            const marks = node.node.getChildren('CodeMark');
            const touched = touches(node.from, node.to);
            if (marks.length >= 2) {
              mark(marks[0].to, marks[marks.length - 1].from, 'cm-inline-code');
              markHide(marks[0].from, marks[0].to, touched);
              markHide(marks[marks.length - 1].from, marks[marks.length - 1].to, touched);
            }
            return false;
          }
          case 'EmphasisMark':
          case 'StrikethroughMark':
          case 'HighlightMark':
          case 'SubscriptMark':
          case 'SuperscriptMark': {
            const p = node.node.parent!;
            markHide(node.from, node.to, touches(p.from, p.to));
            return false;
          }
          case 'Escape': {
            if (hideMarks && !touches(node.from, node.to)) hide(node.from, node.from + 1);
            else dim(node.from, node.from + 1);
            return false;
          }
          case 'Link': {
            const n = node.node;
            const marks = n.getChildren('LinkMark');
            const url = n.getChild('URL');
            const label = n.getChild('LinkLabel');
            const text = doc.sliceString(node.from, node.to);
            const touched = touches(node.from, node.to);
            if (/^\[\^[^\]\s]+\]$/.test(text)) {
              mark(node.from, node.to, 'cm-footnote-ref', { 'data-footnote': text.slice(2, -1) });
              if (hideMarks && !touched) {
                hide(node.from, node.from + 2);
                hide(node.to - 1, node.to);
              }
              return false;
            }
            if ((!url && !label) || marks.length < 2) return undefined;
            const href = url ? doc.sliceString(url.from, url.to) : 'ref:' + doc.sliceString(label!.from, label!.to);
            mark(marks[0].to, marks[1].from, 'cm-link', { 'data-href': href });
            if (hideMarks && !touched) {
              hide(marks[0].from, marks[0].to);
              hide(marks[1].from, node.to);
              skipFrom = marks[1].from;
              skipTo = node.to;
            } else {
              dim(marks[0].from, marks[0].to);
              dim(marks[1].from, node.to);
            }
            return undefined;
          }
          case 'LinkMark':
          case 'LinkTitle':
          case 'LinkLabel':
            return false;
          case 'URL': {
            const p = node.node.parent;
            if (p && (p.name === 'Link' || p.name === 'Image')) return false;
            mark(node.from, node.to, 'cm-link', { 'data-href': doc.sliceString(node.from, node.to) });
            return false;
          }
          case 'Autolink': {
            const url = node.node.getChild('URL');
            const touched = touches(node.from, node.to);
            if (url) {
              mark(url.from, url.to, 'cm-link', { 'data-href': doc.sliceString(url.from, url.to) });
              markHide(node.from, url.from, touched);
              markHide(url.to, node.to, touched);
            }
            return false;
          }
          case 'Image':
            if (touches(node.from, node.to) || !hideMarks) mark(node.from, node.to, 'cm-image-src');
            return false;
          case 'InlineMath': {
            const dbl = doc.sliceString(node.from, node.from + 2) === '$$';
            const k = dbl ? 2 : 1;
            if (hideMarks && !touches(node.from, node.to)) replace(node.from, node.to, new MathWidget(doc.sliceString(node.from + k, node.to - k), dbl));
            else mark(node.from, node.to, 'cm-math-src-inline');
            return false;
          }
          case 'WikiLink': {
            const inner = doc.sliceString(node.from + 2, node.to - 2);
            const pipe = inner.indexOf('|');
            const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
            const touched = touches(node.from, node.to);
            mark(node.from + 2, node.to - 2, 'cm-wikilink', { 'data-wiki': target });
            if (hideMarks && !touched) {
              hide(node.from, node.from + 2 + (pipe >= 0 ? pipe + 1 : 0));
              hide(node.to - 2, node.to);
            } else {
              dim(node.from, node.from + 2);
              dim(node.to - 2, node.to);
            }
            return false;
          }
          case 'Emoji': {
            const key = doc.sliceString(node.from + 1, node.to - 1);
            const ch = emojiMap[key];
            if (ch && hideMarks && !touches(node.from, node.to)) replace(node.from, node.to, new EmojiWidget(ch));
            return false;
          }
          case 'CriticInsert':
          case 'CriticDelete':
          case 'CriticHighlight':
          case 'CriticComment':
          case 'CriticSubst': {
            const touched = touches(node.from, node.to);
            const a = node.from + 3;
            const b = node.to - 3;
            if (name === 'CriticSubst') {
              const inner = doc.sliceString(a, b);
              const arrow = inner.indexOf('~>');
              if (arrow >= 0) {
                mark(a, a + arrow, 'cm-critic-del');
                mark(a + arrow + 2, b, 'cm-critic-ins');
                markHide(a + arrow, a + arrow + 2, touched);
              } else mark(a, b, 'cm-critic-del');
            } else {
              const cls = { CriticInsert: 'cm-critic-ins', CriticDelete: 'cm-critic-del', CriticHighlight: 'cm-critic-hl', CriticComment: 'cm-critic-comment' }[name]!;
              mark(a, b, cls);
            }
            markHide(node.from, a, touched);
            markHide(b, node.to, touched);
            return false;
          }
          case 'HTMLTag': {
            const text = doc.sliceString(node.from, node.to);
            const m = PAIRED_TAGS.exec(text);
            if (m) {
              const tag = m[1].toLowerCase();
              let close: SyntaxNode | null = null;
              for (let s = node.node.nextSibling; s; s = s.nextSibling) {
                if (s.name === 'HTMLTag' && doc.sliceString(s.from, s.to).toLowerCase().replace(/\s/g, '') === `</${tag}>`) {
                  close = s;
                  break;
                }
              }
              if (close) {
                const touched = touches(node.from, close.to);
                const style = tag === 'span' || tag === 'font' ? safeInlineStyle(text) : '';
                mark(node.to, close.from, `cm-html-${tag}`, style ? { style } : undefined);
                markHide(node.from, node.to, touched);
                markHide(close.from, close.to, touched);
                return false;
              }
            }
            if (!/^<img\s/i.test(text)) dim(node.from, node.to);
            return false;
          }
          case 'Comment':
            mark(node.from, node.to, 'cm-comment');
            return false;
        }
        return undefined;
      },
    });
  }

  for (const [pos, e] of lines) {
    out.push(
      Decoration.line({ class: [...e.cls].join(' '), attributes: e.style.length ? { style: e.style.join(';') } : undefined }).range(pos),
    );
  }
  return { deco: Decoration.set(out, true), atomic: Decoration.set(atomic, true) };
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    result: InlineResult;
    constructor(view: EditorView) {
      this.result = buildInline(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.startState.facet(previewMode) !== u.state.facet(previewMode) ||
        u.startState.facet(syntaxLevel) !== u.state.facet(syntaxLevel) ||
        u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshPreview) || e.is(setPress)))
      ) {
        this.result = buildInline(u.view);
      }
    }
  },
  {
    decorations: (v) => v.result.deco,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.result.atomic ?? Decoration.none),
  },
);

// ---------------------------------------------------------------- behaviour

function moveIntoBlock(view: EditorView, dir: 1 | -1): boolean {
  const state = view.state;
  if (state.facet(previewMode) !== 'live') return false;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  const targetNo = line.number + dir;
  if (targetNo < 1 || targetNo > state.doc.lines) return false;
  const target = state.doc.line(targetNo);
  const spec = state.field(blockField).specs.find((s) => s.block && (dir === 1 ? s.from === target.from : s.to === target.to));
  if (!spec || selTouches(state, spec.from, spec.to)) return false;
  const moved = view.moveVertically(sel, dir === 1);
  if (moved.head >= line.from && moved.head <= line.to && moved.head !== sel.head) return false;
  if (spec.kind === 'table' && focusTableAt(view, spec.from, dir === -1)) return true;
  view.dispatch({ selection: { anchor: dir === 1 ? spec.from : spec.to }, scrollIntoView: true });
  return true;
}

const blockKeys = keymap.of([
  { key: 'ArrowDown', run: (v) => moveIntoBlock(v, 1) },
  { key: 'ArrowUp', run: (v) => moveIntoBlock(v, -1) },
]);

const linkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    const target = e.target as HTMLElement;
    const el = target.closest?.('.cm-link, .cm-wikilink, .cm-footnote-ref') as HTMLElement | null;
    if (!el) return false;
    const isRead = view.state.facet(previewMode) === 'read';
    if (!(e.ctrlKey || e.metaKey) && !isRead) return false;
    if (e.button !== 0) return false;
    e.preventDefault();
    const ctx = view.state.facet(docContext);
    if (el.dataset.wiki !== undefined) ctx.openWiki(el.dataset.wiki);
    else if (el.dataset.href) ctx.openLink(el.dataset.href);
    else if (el.dataset.footnote) {
      const id = el.dataset.footnote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`^\\[\\^${id}\\]:`, 'm').exec(view.state.doc.toString());
      if (m) view.dispatch({ selection: { anchor: m.index }, effects: EditorView.scrollIntoView(m.index, { y: 'center' }) });
    }
    return true;
  },
});

const hovers = hoverTooltip(
  (view, pos) => {
    if (view.state.facet(previewMode) === 'source') return null;
    let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 0);
    while (node && node.name !== 'Link' && node.name !== 'WikiLink' && node.name !== 'Paragraph' && node.parent) node = node.parent;
    if (!node) return null;
    const text = view.state.sliceDoc(node.from, node.to);
    if (node.name === 'Link' && /^\[\^[^\]\s]+\]$/.test(text)) {
      const id = text.slice(2, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`^\\[\\^${id}\\]:[ \\t]*(.*(?:\\n(?:[ \\t]+.*))*)`, 'm').exec(view.state.doc.toString());
      if (!m) return null;
      return {
        pos: node.from,
        end: node.to,
        above: true,
        create: () => ({ dom: h('div', { class: 'cm-tip cm-tip-footnote', html: sanitizeHtml(renderInline(m[1].replace(/\n\s+/g, ' '))) }) }),
      };
    }
    if (node.name === 'Link') {
      const url = node.getChild('URL');
      if (!url) return null;
      const href = view.state.sliceDoc(url.from, url.to);
      const isRead = view.state.facet(previewMode) === 'read';
      return {
        pos: node.from,
        end: node.to,
        above: true,
        create: () => ({ dom: h('div', { class: 'cm-tip' }, h('span', { class: 'cm-tip-url' }, href), h('span', { class: 'cm-tip-hint' }, isRead ? 'Click to open' : 'Ctrl+Click to open')) }),
      };
    }
    return null;
  },
  { hoverTime: 350 },
);

/**
 * Keeps the text still while the mouse button is down (see `pressField`).
 * After a drag the symbols update at once. After a plain click they wait a
 * moment, so a double-click or triple-click lands on the same words as the
 * first click did.
 */
const pressGuard = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | null = null;
    constructor(readonly view: EditorView) {
      view.contentDOM.addEventListener('mousedown', this.down, true);
      window.addEventListener('mouseup', this.up, true);
      window.addEventListener('dragend', this.release, true);
      window.addEventListener('blur', this.release);
    }
    down = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.view.state.field(pressField, false) === null) this.view.dispatch({ effects: setPress.of(this.view.state.selection) });
    };
    up = () => {
      if (!this.view.state.field(pressField, false)) return;
      if (this.timer) clearTimeout(this.timer);
      if (!this.view.state.selection.main.empty) this.release();
      else this.timer = setTimeout(this.release, 260);
    };
    release = () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.view.state.field(pressField, false)) this.view.dispatch({ effects: setPress.of(null) });
    };
    destroy() {
      if (this.timer) clearTimeout(this.timer);
      this.view.contentDOM.removeEventListener('mousedown', this.down, true);
      window.removeEventListener('mouseup', this.up, true);
      window.removeEventListener('dragend', this.release, true);
      window.removeEventListener('blur', this.release);
    }
  },
);

/**
 * Reads a large document to its end in the background, in short turns while the app is idle,
 * so that typing never has to wait for it. Each turn reads about 150,000 letters further and
 * hands the result to the editor, which keeps it: reading "to a nearby point" is kept by the
 * library, reading "towards the far end, interrupted" is not.
 */
const PARSE_STEP = 150_000;
const parseAhead = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | null = null;
    idle: number | null = null;
    constructor(readonly view: EditorView) {
      this.schedule();
    }
    update(u: ViewUpdate) {
      if (u.docChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.schedule();
    }
    schedule() {
      if (this.timer !== null || this.idle !== null) return;
      const { state } = this.view;
      if (state.doc.length <= PARSE_AT_ONCE || syntaxTreeAvailable(state, state.doc.length)) return;
      const run = () => {
        this.timer = this.idle = null;
        this.step();
      };
      // After typing, wait a moment: the next letter is more urgent than the far end of the document.
      if (typeof requestIdleCallback === 'function') this.idle = requestIdleCallback(run, { timeout: 500 });
      else this.timer = setTimeout(run, 60);
    }
    step() {
      const view = this.view;
      const len = view.state.doc.length;
      if (syntaxTreeAvailable(view.state, len)) return;
      const have = syntaxTree(view.state).length;
      forceParsing(view, Math.min(len, have + PARSE_STEP), 40);
      this.schedule();
    }
    destroy() {
      if (this.timer !== null) clearTimeout(this.timer);
      if (this.idle !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(this.idle);
    }
  },
);

export function livePreview(): Extension {
  return [pressField, blockField, inlinePlugin, pressGuard, parseAhead, blockKeys, linkClicks, hovers];
}

/**
 * For the automated checks: do the remembered pieces (collectBlocks) equal a fresh look through
 * the whole tree? Returns null when they do, or a short description of the first difference.
 */
export function verifyBlocks(state: EditorState): string | null {
  const tree = syntaxTree(state);
  const fresh = scanForBlocks(state, tree, 0, Math.max(1, tree.length));
  const kept = collectBlocks(state, tree);
  const show = (s?: BlockSpec) => (s ? `${s.kind} ${s.from}-${s.to}` : 'nothing');
  if (fresh.length !== kept.length) return `${kept.length} remembered, ${fresh.length} found fresh; first fresh ${show(fresh[0])}, first remembered ${show(kept[0])}`;
  for (let i = 0; i < fresh.length; i++) {
    const a = fresh[i];
    const b = kept[i];
    if (a.kind !== b.kind || a.from !== b.from || a.to !== b.to || a.block !== b.block || JSON.stringify(a.data) !== JSON.stringify(b.data)) return `piece ${i}: fresh ${show(a)}, remembered ${show(b)}`;
  }
  return null;
}

/** For the automated checks: has the whole document been read (parsed) to its end? */
export function treeDone(state: EditorState): boolean {
  return syntaxTreeAvailable(state, state.doc.length);
}
