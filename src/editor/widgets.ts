// Small pieces the live preview draws in place of Markdown source:
// bullets, checkboxes, rules, maths, images, diagrams, charts, HTML, the
// table of contents and code-block headers.

import { EditorView, WidgetType } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { h, icon } from '../ui/dom';
import { emit } from '../app/bus';
import { renderChart, renderGraphviz, renderMath, renderMermaid, sanitizeHtml, type AssetResolver } from '../render/blocks';
import { blockRenderers } from '../render/markdown';
import { docContext, previewMode, scanOf } from './context';

const reading = (view: EditorView) => view.state.facet(previewMode) === 'read';

/** Move the cursor into the source behind a widget, which reveals it. */
function reveal(view: EditorView, el: HTMLElement, offset: number) {
  if (reading(view)) return;
  const pos = view.posAtDOM(el);
  view.dispatch({ selection: { anchor: Math.min(pos + offset, view.state.doc.length) }, scrollIntoView: false });
  view.focus();
}

export class BulletWidget extends WidgetType {
  constructor(readonly text: string, readonly ordered: boolean) {
    super();
  }
  eq(o: BulletWidget) {
    return o.text === this.text && o.ordered === this.ordered;
  }
  toDOM() {
    return h('span', { class: 'cm-bullet' + (this.ordered ? ' cm-bullet-num' : ''), 'aria-hidden': 'true' }, this.text);
  }
}

export class IndentWidget extends WidgetType {
  constructor(readonly depth: number) {
    super();
  }
  eq(o: IndentWidget) {
    return o.depth === this.depth;
  }
  toDOM() {
    // The same cap as the line's own indent in app.css (45% of the editor's width), less the bullet's own step:
    // a list ten levels deep in a narrow column must not push its text out of the column.
    return h('span', { class: 'cm-indent', style: { width: `max(0px, calc(min(${this.depth + 1} * var(--li-step), 45cqw) - var(--li-step)))` }, 'aria-hidden': 'true' });
  }
}

export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly markerOffset: number) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked && o.markerOffset === this.markerOffset;
  }
  toDOM(view: EditorView) {
    const box = h('input', { type: 'checkbox', class: 'cm-task-box', checked: this.checked, 'aria-label': 'Task done' });
    const wrap = h('span', { class: 'cm-bullet cm-bullet-task' }, box);
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      e.preventDefault();
      if (view.state.readOnly && !reading(view)) return;
      const pos = view.posAtDOM(wrap) + this.markerOffset + 1;
      const cur = view.state.sliceDoc(pos, pos + 1);
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: cur === ' ' ? 'x' : ' ' }, userEvent: 'input.task' });
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

export class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    return h('span', { class: 'cm-hr' });
  }
}

export class EmojiWidget extends WidgetType {
  constructor(readonly char: string) {
    super();
  }
  eq(o: EmojiWidget) {
    return o.char === this.char;
  }
  toDOM() {
    return h('span', { class: 'cm-emoji' }, this.char);
  }
}

const CALLOUT_ICONS: Record<string, string> = { note: 'note', tip: 'sparkles', important: 'comment', warning: 'shield', caution: 'shield' };

export class CalloutLabelWidget extends WidgetType {
  constructor(readonly type: string, readonly label: string) {
    super();
  }
  eq(o: CalloutLabelWidget) {
    return o.type === this.type && o.label === this.label;
  }
  toDOM() {
    return h('span', { class: 'cm-callout-label' }, icon(CALLOUT_ICONS[this.type] ?? 'note', 15), this.label);
  }
}

const RUNNABLE = new Set(['js', 'javascript', 'python', 'py', 'powershell', 'ps1', 'bash', 'sh', 'node']);

export class CodeHeaderWidget extends WidgetType {
  constructor(readonly lang: string) {
    super();
  }
  eq(o: CodeHeaderWidget) {
    return o.lang === this.lang;
  }
  toDOM(view: EditorView) {
    const wrap = h('span', { class: 'cm-code-head' });
    const codeAt = () => {
      const pos = view.posAtDOM(wrap);
      let node = syntaxTree(view.state).resolveInner(pos, 1);
      while (node && node.name !== 'FencedCode' && node.parent) node = node.parent;
      if (!node || node.name !== 'FencedCode') return null;
      const first = view.state.doc.lineAt(node.from);
      const last = view.state.doc.lineAt(node.to);
      const closed = last.number > first.number && /^\s*(`{3,}|~{3,})\s*$/.test(last.text);
      const from = Math.min(first.to + 1, node.to);
      const to = closed ? Math.max(from, last.from - 1) : node.to;
      return { code: view.state.sliceDoc(from, to), from: node.from, to: node.to };
    };
    const copy = h('button', { class: 'cm-code-btn', title: 'Copy code', 'aria-label': 'Copy code' }, icon('copy', 13));
    copy.addEventListener('mousedown', (e) => e.preventDefault());
    copy.addEventListener('click', () => {
      const c = codeAt();
      if (!c) return;
      navigator.clipboard?.writeText(c.code).then(() => {
        copy.classList.add('done');
        setTimeout(() => copy.classList.remove('done'), 900);
      });
    });
    wrap.append(h('span', { class: 'cm-code-lang' }, this.lang || 'text'));
    if (RUNNABLE.has(this.lang)) {
      const run = h('button', { class: 'cm-code-btn', title: 'Run this code', 'aria-label': 'Run this code' }, icon('play', 13));
      run.addEventListener('mousedown', (e) => e.preventDefault());
      run.addEventListener('click', () => {
        const c = codeAt();
        if (c) emit('code:run', { view, lang: this.lang, code: c.code, to: c.to });
      });
      wrap.append(run);
    }
    wrap.append(copy);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

export class MathWidget extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean, readonly preview = false) {
    super();
  }
  eq(o: MathWidget) {
    return o.tex === this.tex && o.display === this.display && o.preview === this.preview;
  }
  toDOM(view: EditorView) {
    const el = h(this.display ? 'div' : 'span', {
      class: (this.display ? 'cm-math-block' : 'cm-math-inline') + (this.preview ? ' is-preview' : ''),
      html: renderMath(this.tex, this.display),
    });
    if (!this.preview) {
      el.addEventListener('mousedown', (e) => {
        if (reading(view)) return;
        e.preventDefault();
        reveal(view, el, this.display ? 3 : 1);
      });
    }
    return el;
  }
  ignoreEvent() {
    return !this.preview;
  }
}

const heights = new Map<string, number>();

export class DiagramWidget extends WidgetType {
  constructor(readonly lang: string, readonly code: string, readonly themeKey: string, readonly preview: boolean) {
    super();
  }
  eq(o: DiagramWidget) {
    return o.lang === this.lang && o.code === this.code && o.themeKey === this.themeKey && o.preview === this.preview;
  }
  private get key() {
    return this.lang + '\u0000' + this.code;
  }
  toDOM(view: EditorView) {
    const body = h('div', { class: 'cm-diagram-body' }, h('span', { class: 'cm-diagram-wait' }, 'Drawing…'));
    const wrap = h('div', { class: `cm-diagram cm-diagram-${this.lang}` + (this.preview ? ' is-preview' : '') }, body);
    const known = heights.get(this.key);
    if (known) body.style.minHeight = known + 'px';
    const ctx = view.state.facet(docContext);

    const done = (error?: string | null) => {
      if (error) {
        body.textContent = '';
        body.append(h('div', { class: 'render-error' }, icon('shield', 14), ' ' + error));
      }
      body.style.minHeight = '';
      requestAnimationFrame(() => {
        if (!wrap.isConnected) return;
        heights.set(this.key, body.offsetHeight);
        view.requestMeasure();
      });
    };

    if (this.lang === 'mermaid') {
      renderMermaid(this.code).then((r) => {
        if ('svg' in r) {
          body.innerHTML = r.svg;
          done();
        } else done(r.error);
      });
    } else if (this.lang === 'dot' || this.lang === 'graphviz') {
      renderGraphviz(this.code).then((r) => {
        if ('svg' in r) {
          body.innerHTML = r.svg;
          done();
        } else done(r.error);
      });
    } else if (this.lang === 'markmap') {
      import('../features/mindmap').then((m) => m.renderMarkmapInto(body, this.code)).then(() => done(), (e) => done(String(e?.message ?? e)));
    } else if (blockRenderers.has(this.lang)) {
      body.textContent = '';
      Promise.resolve()
        .then(() => blockRenderers.get(this.lang)!(this.code, body))
        .then(() => done(), (e) => done(String(e?.message ?? e)));
    } else {
      requestAnimationFrame(() => {
        renderChart(body, this.code, ctx.path).then((err) => done(err));
      });
    }

    if (!this.preview) {
      const tools = h('div', { class: 'cm-diagram-tools' });
      const btn = (name: string, title: string, fn: () => void) => {
        const b = h('button', { class: 'cm-table-btn', title, 'aria-label': title }, icon(name, 14));
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
        });
        tools.append(b);
      };
      if (!reading(view)) {
        btn('code', 'Edit source', () => reveal(view, wrap, 0));
        if (this.lang === 'mermaid') btn('pencil', 'Edit on the diagram', () => emit('diagram:visual', { view, pos: view.posAtDOM(wrap), code: this.code }));
      }
      btn('download', 'Save as picture', () => emit('diagram:save', { svg: body.querySelector('svg')?.outerHTML ?? '', lang: this.lang, code: this.code, path: ctx.path }));
      btn('expand', 'View larger', () => emit('diagram:zoom', { svg: body.querySelector('svg')?.outerHTML ?? '' }));
      wrap.append(tools);
      body.addEventListener('dblclick', () => reveal(view, wrap, 0));
    }
    return wrap;
  }
  get estimatedHeight() {
    return heights.get(this.key) ?? 240;
  }
  ignoreEvent() {
    return true;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly title: string,
    readonly width: string,
    readonly url: string,
    readonly blocked: boolean,
    readonly preview: boolean,
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt && o.title === this.title && o.width === this.width && o.url === this.url && o.blocked === this.blocked && o.preview === this.preview;
  }
  toDOM(view: EditorView) {
    const wrap = h('span', { class: 'cm-image' + (this.preview ? ' is-preview' : '') });
    const show = (url: string) => {
      wrap.textContent = '';
      const img = h('img', { src: url, alt: this.alt, title: this.title || this.alt, draggable: false });
      if (this.width) img.style.width = /^\d+$/.test(this.width) ? this.width + 'px' : this.width;
      img.addEventListener('load', () => view.requestMeasure());
      img.addEventListener('error', () => {
        wrap.textContent = '';
        wrap.append(h('span', { class: 'cm-image-missing' }, icon('image', 14), ` Picture not found: ${this.src}`));
        view.requestMeasure();
      });
      wrap.append(img);
    };
    if (this.blocked) {
      const b = h('button', { class: 'cm-image-blocked', title: this.src }, icon('shield', 14), ' Remote picture blocked. Click to load it once.');
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        show(this.src);
      });
      wrap.append(b);
    } else if (!this.url) {
      wrap.append(h('span', { class: 'cm-image-missing' }, icon('image', 14), ` Picture not found: ${this.src}`));
    } else show(this.url);

    if (!this.preview) {
      wrap.addEventListener('mousedown', (e) => {
        if (reading(view) || (e.target as HTMLElement).closest('button')) return;
        e.preventDefault();
        reveal(view, wrap, 1);
      });
      wrap.addEventListener('contextmenu', (e) => {
        if (reading(view)) return;
        e.preventDefault();
        emit('image:menu', { view, pos: view.posAtDOM(wrap), x: e.clientX, y: e.clientY, src: this.src, alt: this.alt });
      });
    }
    return wrap;
  }
  ignoreEvent() {
    return !this.preview;
  }
}

export class HtmlWidget extends WidgetType {
  constructor(readonly html: string, readonly docPath: string | null, readonly resolve: AssetResolver) {
    super();
  }
  eq(o: HtmlWidget) {
    return o.html === this.html && o.docPath === this.docPath;
  }
  toDOM(view: EditorView) {
    const el = h('div', { class: 'cm-html-block', html: sanitizeHtml(this.html, this.resolve) });
    el.addEventListener('mousedown', (e) => {
      const t = e.target as HTMLElement;
      if (reading(view) || t.closest('summary, video, audio, a')) return;
      e.preventDefault();
      reveal(view, el, 0);
    });
    el.querySelectorAll('img').forEach((img) => img.addEventListener('load', () => view.requestMeasure()));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Stands in for a line that only matters to the program (a table's name). */
export class HiddenMarker extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    return h('div', { class: 'cm-hidden-marker', 'aria-hidden': 'true' });
  }
}

/**
 * The line above a chart that says which table it draws. Quiet when all is
 * well; plain and visible when the table is gone or the chart is not linked.
 */
export class ChartLinkWidget extends WidgetType {
  constructor(readonly status: 'linked' | 'missing' | 'unlinked', readonly id: string, readonly readOnly: boolean) {
    super();
  }
  eq(o: ChartLinkWidget) {
    return o.status === this.status && o.id === this.id && o.readOnly === this.readOnly;
  }
  toDOM(view: EditorView) {
    const el = h('div', { class: 'cm-chart-link is-' + this.status });
    const text =
      this.status === 'linked'
        ? 'Chart linked to its table'
        : this.status === 'missing'
          ? 'The table this chart was made from is no longer in the document. The chart shows its last numbers.'
          : 'This chart is not linked to a table, so it will not follow changes.';
    el.append(icon(this.status === 'linked' ? 'chart' : 'shield', 13), h('span', null, text));
    const btn = (label: string, fn: () => void) => {
      const b = h('button', { class: 'cm-chart-link-btn' }, label);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', fn);
      el.append(b);
    };
    if (this.status === 'linked') btn('Go to table', () => emit('chart:goto', { view, id: this.id }));
    if (!this.readOnly) btn(this.status === 'linked' ? 'Use another table' : 'Link to a table', () => emit('chart:relink', { view, pos: view.posAtDOM(el) }));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class TocWidget extends WidgetType {
  constructor(readonly signature: string) {
    super();
  }
  eq(o: TocWidget) {
    return o.signature === this.signature;
  }
  toDOM(view: EditorView) {
    const heads = scanOf(view.state).headings;
    const min = Math.min(...heads.map((x) => x.level), 6);
    const nav = h('nav', { class: 'cm-toc' });
    if (!heads.length) nav.append(h('span', { class: 'cm-toc-empty' }, 'No headings yet'));
    heads.forEach((hd, i) => {
      const a = h('a', { class: `cm-toc-item cm-toc-l${hd.level - min + 1}`, href: '#' }, hd.text || '(empty heading)');
      a.addEventListener('mousedown', (e) => e.preventDefault());
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const target = scanOf(view.state).headings[i];
        if (!target) return;
        view.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 24 }) });
        view.focus();
      });
      nav.append(a);
    });
    const edit = h('button', { class: 'cm-table-btn cm-toc-edit', title: 'Edit source', 'aria-label': 'Edit source' }, icon('code', 13));
    edit.addEventListener('mousedown', (e) => e.preventDefault());
    edit.addEventListener('click', () => reveal(view, nav, 0));
    if (!reading(view)) nav.append(edit);
    return nav;
  }
  ignoreEvent() {
    return true;
  }
}
