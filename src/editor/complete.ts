// Suggestions while typing: emoji (:name), wiki links ([[), tags (#), citations
// ([@) and the slash menu (/ at the start of a line) for inserting blocks.

import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete';
import { EditorView } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { emojiMap } from '../render/markdown';
import { settings } from '../app/settings';
import { emit } from '../app/bus';
import {
  expandSnippet, insertBlock, insertCallout, insertCodeBlock, insertFootnote, insertMathBlock, insertMermaid, insertRule,
  insertTable, insertToc, setHeading, today, toggleLinePrefix,
} from './format';

export interface CompletionProvider {
  files(): { name: string; path: string }[];
  tags(): string[];
  citations(): { key: string; title: string }[];
}

let provider: CompletionProvider = { files: () => [], tags: () => [], citations: () => [] };

export function setCompletionProvider(p: CompletionProvider) {
  provider = p;
}

function inCode(ctx: CompletionContext): boolean {
  let node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1);
  for (let n: typeof node | null = node; n; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'InlineCode' || n.name === 'MathBlock' || n.name === 'InlineMath' || n.name === 'FrontMatter') return true;
  }
  return false;
}

const emojiNames = Object.keys(emojiMap);

const emojiSource: CompletionSource = (ctx) => {
  const m = ctx.matchBefore(/(?:^|(?<=\s)):[a-z0-9_+-]{2,}$/);
  if (!m || inCode(ctx)) return null;
  const q = m.text.slice(1);
  const hits = emojiNames.filter((n) => n.startsWith(q)).slice(0, 30);
  if (hits.length < 30) for (const n of emojiNames) if (hits.length < 30 && !n.startsWith(q) && n.includes(q)) hits.push(n);
  if (!hits.length) return null;
  return {
    from: m.from,
    options: hits.map((n) => ({ label: `:${n}:`, detail: emojiMap[n], type: 'text' })),
    validFor: /^:[a-z0-9_+-]*$/,
  };
};

const wikiSource: CompletionSource = (ctx) => {
  const m = ctx.matchBefore(/\[\[[^\]\n|#]*$/);
  if (!m || inCode(ctx)) return null;
  const closing = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === ']]';
  return {
    from: m.from + 2,
    options: provider.files().map((f) => ({
      label: f.name,
      detail: f.path,
      type: 'file',
      apply: (view: EditorView, _c: Completion, from: number, to: number) => {
        view.dispatch({ changes: { from, to, insert: f.name + (closing ? '' : ']]') }, selection: { anchor: from + f.name.length + 2 } });
      },
    })),
    validFor: /^[^\]\n|#]*$/,
  };
};

const tagSource: CompletionSource = (ctx) => {
  const m = ctx.matchBefore(/(?:^|(?<=[\s(]))#[\p{L}\p{N}_/-]*$/u);
  if (!m || m.text.length < 2 || inCode(ctx)) return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  if (m.from === line.from) return null; // a heading, not a tag
  const tags = provider.tags();
  if (!tags.length) return null;
  return { from: m.from + 1, options: tags.map((t) => ({ label: t, type: 'keyword' })), validFor: /^[\p{L}\p{N}_/-]*$/u };
};

const citeSource: CompletionSource = (ctx) => {
  const m = ctx.matchBefore(/\[@[\w:.-]*$/);
  if (!m || inCode(ctx)) return null;
  const cites = provider.citations();
  if (!cites.length) return null;
  return { from: m.from + 2, options: cites.map((c) => ({ label: c.key, detail: c.title, type: 'constant' })), validFor: /^[\w:.-]*$/ };
};

interface SlashItem {
  label: string;
  detail: string;
  run(view: EditorView): void;
}

function slashItems(): SlashItem[] {
  const items: SlashItem[] = [
    { label: 'Heading 1', detail: '#', run: (v) => void setHeading(1)(v) },
    { label: 'Heading 2', detail: '##', run: (v) => void setHeading(2)(v) },
    { label: 'Heading 3', detail: '###', run: (v) => void setHeading(3)(v) },
    { label: 'Bulleted list', detail: '-', run: (v) => void toggleLinePrefix('bullet')(v) },
    { label: 'Numbered list', detail: '1.', run: (v) => void toggleLinePrefix('number')(v) },
    { label: 'Task', detail: '[ ]', run: (v) => void toggleLinePrefix('task')(v) },
    { label: 'Quote', detail: '>', run: (v) => void toggleLinePrefix('quote')(v) },
    { label: 'Table', detail: 'grid', run: (v) => void insertTable(v) },
    { label: 'Code block', detail: '```', run: (v) => void insertCodeBlock(v) },
    { label: 'Maths block', detail: '$$', run: (v) => void insertMathBlock(v) },
    { label: 'Diagram', detail: 'Mermaid', run: (v) => void insertMermaid(v) },
    { label: 'Chart', detail: 'from a table or CSV', run: (v) => emit('command', 'chart.insert', v) },
    { label: 'Picture', detail: 'from a file', run: (v) => emit('command', 'image.insert', v) },
    { label: 'Divider', detail: '---', run: (v) => void insertRule(v) },
    { label: 'Table of contents', detail: '[toc]', run: (v) => void insertToc(v) },
    { label: 'Footnote', detail: '[^1]', run: (v) => void insertFootnote(v) },
    { label: 'Note box', detail: 'callout', run: (v) => void insertCallout('note')(v) },
    { label: 'Tip box', detail: 'callout', run: (v) => void insertCallout('tip')(v) },
    { label: 'Warning box', detail: 'callout', run: (v) => void insertCallout('warning')(v) },
    { label: 'Today', detail: today(), run: (v) => v.dispatch(v.state.replaceSelection(today())) },
    { label: 'Ask AI', detail: 'write or change text', run: (v) => emit('command', 'ai.ask', v) },
  ];
  for (const s of settings.snippets) {
    items.push({
      label: s.trigger,
      detail: 'snippet',
      run: (v) => v.dispatch(v.state.replaceSelection(expandSnippet(s.text))),
    });
  }
  return items;
}

const slashSource: CompletionSource = (ctx): CompletionResult | null => {
  const m = ctx.matchBefore(/^[ \t]*\/[\w ]*$/);
  if (!m || inCode(ctx)) return null;
  const slash = m.from + m.text.indexOf('/');
  return {
    from: slash + 1,
    options: slashItems().map((item) => ({
      label: item.label,
      detail: item.detail,
      type: 'function',
      apply: (view: EditorView, _c: Completion, _from: number, to: number) => {
        view.dispatch({ changes: { from: slash, to }, selection: { anchor: slash } });
        item.run(view);
      },
    })),
    validFor: /^[\w ]*$/,
  };
};

export const completionSources: CompletionSource[] = [slashSource, wikiSource, emojiSource, tagSource, citeSource];
