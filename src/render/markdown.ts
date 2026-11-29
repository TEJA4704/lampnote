// Markdown to HTML, used for export, the GitHub preview, slides, table cells
// and "copy as rich text". The live editor does not use this: it decorates the
// text directly. Output is always passed through the sanitiser.

import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import taskLists from 'markdown-it-task-lists';
import markPlugin from 'markdown-it-mark';
import subPlugin from 'markdown-it-sub';
import supPlugin from 'markdown-it-sup';
import anchor from 'markdown-it-anchor';
import { full as emojiPlugin } from 'markdown-it-emoji';
import emojiData from 'markdown-it-emoji/lib/data/full.mjs';
import hljs from 'highlight.js/lib/common';
import katex from 'katex';
import { slugify } from '../core/path';

// markdown-it's own typings vary between versions; the instance is used loosely here.
type MD = any;

export const emojiMap: Record<string, string> = emojiData as any;

export const RENDERED_LANGS = new Set(['mermaid', 'vega-lite', 'vega', 'dot', 'graphviz', 'markmap']);

/** Extra code-block renderers added by plugins (language name → draw function). */
export const blockRenderers = new Map<string, (code: string, el: HTMLElement) => void | Promise<void>>();

export interface RenderOptions {
  /** Render only what github.com would render, and note everything else. */
  github?: boolean;
  /** Write maths as MathML so the page needs no extra fonts or styles. */
  mathml?: boolean;
  resolveLink?: (href: string) => string;
}

export interface RenderResult {
  html: string;
  frontMatter: string;
  /** Notes about syntax that will not display on GitHub. */
  warnings: string[];
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function mathPlugin(md: MD, mathml: boolean) {
  md.inline.ruler.after('escape', 'math_inline', (state: any, silent: boolean) => {
    if (state.src.charCodeAt(state.pos) !== 0x24) return false;
    const dbl = state.src.charCodeAt(state.pos + 1) === 0x24;
    const open = dbl ? 2 : 1;
    const start = state.pos + open;
    const first = state.src.charCodeAt(start);
    if (!dbl && (first === 0x20 || first === 0x09 || first === 0x0a || Number.isNaN(first))) return false;
    let i = start;
    for (; i < state.posMax; i++) {
      const ch = state.src.charCodeAt(i);
      if (ch === 0x5c) {
        i++;
        continue;
      }
      if (ch !== 0x24) continue;
      if (dbl) {
        if (state.src.charCodeAt(i + 1) === 0x24) break;
        continue;
      }
      const prev = state.src.charCodeAt(i - 1);
      const nxt = state.src.charCodeAt(i + 1);
      if (prev === 0x20 || prev === 0x09 || prev === 0x0a) return false;
      if (nxt >= 0x30 && nxt <= 0x39) return false;
      break;
    }
    if (i >= state.posMax || i === start) return false;
    if (!silent) {
      const token = state.push(dbl ? 'math_display_inline' : 'math_inline', 'math', 0);
      token.content = state.src.slice(start, i);
      token.markup = dbl ? '$$' : '$';
    }
    state.pos = i + open;
    return true;
  });

  md.block.ruler.after(
    'blockquote',
    'math_block',
    (state: any, startLine: number, endLine: number, silent: boolean) => {
      const pos = state.bMarks[startLine] + state.tShift[startLine];
      const max = state.eMarks[startLine];
      if (pos + 2 > max || state.src.slice(pos, pos + 2) !== '$$') return false;
      const firstLine = state.src.slice(pos + 2, max);
      let content = '';
      let next = startLine;
      const single = firstLine.trim().endsWith('$$') && firstLine.trim().length > 2;
      if (single) {
        content = firstLine.trim().slice(0, -2);
      } else {
        const lines: string[] = [];
        if (firstLine.trim()) lines.push(firstLine);
        let found = false;
        for (next = startLine + 1; next < endLine; next++) {
          const l = state.src.slice(state.bMarks[next] + state.tShift[next], state.eMarks[next]);
          if (l.trim().endsWith('$$')) {
            const before = l.trim().slice(0, -2);
            if (before.trim()) lines.push(before);
            found = true;
            break;
          }
          lines.push(l);
        }
        if (!found) return false;
        content = lines.join('\n');
      }
      if (silent) return true;
      const token = state.push('math_block', 'math', 0);
      token.block = true;
      token.content = content;
      token.map = [startLine, next + 1];
      token.markup = '$$';
      state.line = next + 1;
      return true;
    },
    { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
  );

  const render = (tex: string, display: boolean) => {
    try {
      return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: mathml ? 'mathml' : 'htmlAndMathml' });
    } catch {
      return `<code>${esc(tex)}</code>`;
    }
  };
  md.renderer.rules.math_inline = (tokens: any, idx: number) => render(tokens[idx].content, false);
  md.renderer.rules.math_display_inline = (tokens: any, idx: number) => render(tokens[idx].content, true);
  md.renderer.rules.math_block = (tokens: any, idx: number) => `<div class="math-block">${render(tokens[idx].content, true)}</div>\n`;
}

function wikiPlugin(md: MD, resolve: (href: string) => string) {
  md.inline.ruler.before('link', 'wikilink', (state: any, silent: boolean) => {
    if (state.src.charCodeAt(state.pos) !== 0x5b || state.src.charCodeAt(state.pos + 1) !== 0x5b) return false;
    const end = state.src.indexOf(']]', state.pos + 2);
    if (end < 0 || end > state.posMax) return false;
    const inner = state.src.slice(state.pos + 2, end);
    if (!inner || /[\n\[]/.test(inner)) return false;
    if (!silent) {
      const pipe = inner.indexOf('|');
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
      const open = state.push('link_open', 'a', 1);
      open.attrSet('href', resolve('wiki:' + target));
      open.attrSet('class', 'wikilink');
      const text = state.push('text', '', 0);
      text.content = label;
      state.push('link_close', 'a', -1);
    }
    state.pos = end + 2;
    return true;
  });
}

function criticPlugin(md: MD) {
  const kinds: Record<string, [string, string, string]> = {
    '++': ['++}', 'ins', 'critic-ins'],
    '--': ['--}', 'del', 'critic-del'],
    '>>': ['<<}', 'span', 'critic-comment'],
    '==': ['==}', 'mark', 'critic-hl'],
    '~~': ['~~}', 'span', 'critic-subst'],
  };
  md.inline.ruler.before('emphasis', 'critic', (state: any, silent: boolean) => {
    if (state.src.charCodeAt(state.pos) !== 0x7b) return false;
    const key = state.src.slice(state.pos + 1, state.pos + 3);
    const spec = kinds[key];
    if (!spec) return false;
    const end = state.src.indexOf(spec[0], state.pos + 3);
    if (end < 0 || end > state.posMax) return false;
    if (!silent) {
      const inner = state.src.slice(state.pos + 3, end);
      const token = state.push('html_inline', '', 0);
      if (key === '~~') {
        const [oldText, newText = ''] = inner.split('~>');
        token.content = `<del class="critic-del">${esc(oldText)}</del><ins class="critic-ins">${esc(newText)}</ins>`;
      } else {
        token.content = `<${spec[1]} class="${spec[2]}">${esc(inner)}</${spec[1]}>`;
      }
    }
    state.pos = end + 3;
    return true;
  });
}

function alertsPlugin(md: MD) {
  const titles: Record<string, string> = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };
  md.core.ruler.after('block', 'alerts', (state: any) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'blockquote_open') continue;
      const inline = tokens[i + 2];
      if (!inline || inline.type !== 'inline') continue;
      const m = /^\[!(\w+)\][+-]?[ \t]*(.*)(\n|$)/.exec(inline.content);
      if (!m) continue;
      const type = m[1].toLowerCase();
      tokens[i].attrJoin('class', `callout callout-${type}`);
      inline.content = inline.content.slice(m[0].length);
      const title = new state.Token('html_block', '', 0);
      title.content = `<p class="callout-title">${esc(m[2].trim() || titles[type] || m[1])}</p>\n`;
      tokens.splice(i + 1, 0, title);
    }
  });
}

function tocPlugin(md: MD) {
  md.core.ruler.push('toc', (state: any) => {
    const tokens = state.tokens;
    const heads: { level: number; text: string; id: string }[] = [];
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'heading_open') {
        heads.push({ level: +tokens[i].tag.slice(1), text: tokens[i + 1].content, id: tokens[i].attrGet('id') ?? '' });
      }
    }
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'inline' && /^\[toc\]$/i.test(tokens[i].content.trim()) && tokens[i - 1]?.type === 'paragraph_open') {
        const min = Math.min(...heads.map((h) => h.level), 6);
        const html =
          '<nav class="toc">' +
          heads
            .map((h) => `<a class="toc-l${h.level - min + 1}" href="#${esc(h.id)}">${md.renderInline(h.text)}</a>`)
            .join('') +
          '</nav>\n';
        const t = new state.Token('html_block', '', 0);
        t.content = html;
        tokens.splice(i - 1, 3, t);
      }
    }
  });
}

function build(opts: RenderOptions, warnings: string[]): MD {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight(code: string, lang: string) {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        } catch {
          /* fall through */
        }
      }
      return '';
    },
  });
  const slugs = new Map<string, number>();
  md.use(anchor, {
    slugify: (s: string) => {
      let slug = slugify(s);
      const n = slugs.get(slug) ?? 0;
      slugs.set(slug, n + 1);
      if (n > 0) slug = `${slug}-${n}`;
      return slug;
    },
    tabIndex: false,
  });
  md.use(footnote).use(taskLists, { enabled: false, label: true }).use(emojiPlugin);
  mathPlugin(md, !!opts.mathml);
  alertsPlugin(md);
  if (!opts.github) {
    md.use(markPlugin).use(subPlugin).use(supPlugin);
    wikiPlugin(md, opts.resolveLink ?? ((h) => h));
    criticPlugin(md);
    tocPlugin(md);
  }

  const fence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens: any, idx: number, options: any, env: any, self: any) => {
    const token = tokens[idx];
    const lang = token.info.trim().split(/\s+/)[0].toLowerCase();
    if (RENDERED_LANGS.has(lang)) {
      if (opts.github && lang !== 'mermaid') {
        warnings.push(`A "${lang}" block shows as plain code on GitHub.`);
      } else {
        return `<div class="render-block" data-lang="${esc(lang)}"><pre>${esc(token.content)}</pre></div>\n`;
      }
    }
    return fence(tokens, idx, options, env, self);
  };

  const defaultLink = md.renderer.rules.link_open ?? ((tokens: any, idx: number, options: any, _env: any, self: any) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens: any, idx: number, options: any, env: any, self: any) => {
    const href = String(tokens[idx].attrGet('href') ?? '');
    if (opts.resolveLink && !href.startsWith('wiki:')) tokens[idx].attrSet('href', opts.resolveLink(href));
    return defaultLink(tokens, idx, options, env, self);
  };
  return md;
}

export function splitFrontMatter(text: string): { front: string; body: string } {
  const m = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { front: '', body: text };
  return { front: m[1], body: text.slice(m[0].length) };
}

export function renderMarkdown(text: string, opts: RenderOptions = {}): RenderResult {
  const warnings: string[] = [];
  const { front, body } = splitFrontMatter(text);
  if (opts.github) {
    if (/==[^=\n]+==/.test(body)) warnings.push('==Highlight== is not supported on GitHub; the equals signs will show.');
    if (/\[\[[^\]\n]+\]\]/.test(body)) warnings.push('[[Wiki links]] are not supported on GitHub; the brackets will show.');
    if (/\{(\+\+|--|~~|>>|==)[\s\S]*?(\+\+|--|~~|<<|==)\}/.test(body)) warnings.push('CriticMarkup review marks show as plain text on GitHub.');
    if (/^\[toc\]\s*$/im.test(body)) warnings.push('[toc] is not supported on GitHub; it will show as text.');
    if (/(^|[^~])~[^~\s][^~\n]*~(?!~)/.test(body.replace(/```[\s\S]*?```/g, ''))) warnings.push('~Subscript~ may show as strikethrough or plain text on GitHub.');
    if (/\^[^\^\s\n]+\^/.test(body.replace(/```[\s\S]*?```/g, '').replace(/\$[^$\n]*\$/g, ''))) warnings.push('^Superscript^ is not supported on GitHub.');
  }
  const md = build(opts, warnings);
  const html = md.render(body);
  return { html, frontMatter: front, warnings: [...new Set(warnings)] };
}

let inlineMd: MD | null = null;

/** Render a short piece of inline Markdown (used inside table cells). */
export function renderInline(text: string): string {
  if (!inlineMd) inlineMd = build({}, []);
  return inlineMd.renderInline(text);
}
