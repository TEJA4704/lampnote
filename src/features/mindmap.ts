// Mind-map view of a document (its headings and lists), drawn with Markmap.
// It is a view only: nothing is written to the file.

import { debounce, on } from '../app/bus';
import { register } from '../app/commands';
import { active, goTo, type Doc } from '../app/docs';
import { chartPalette, sanitizeHtml } from '../render/blocks';
import { splitFrontMatter } from '../render/markdown';
import { isReader } from '../kinds/kinds';
import { h } from '../ui/dom';
import { registerRightPanel, toggleRight } from '../ui/shell';

let lib: Promise<{ Transformer: any; Markmap: any }> | null = null;
let transformer: any = null;

function load() {
  // Only plugins that work offline are used (no code-colouring or maths scripts from the internet).
  lib ??= Promise.all([import('markmap-lib/no-plugins'), import('markmap-lib/plugins'), import('markmap-view')]).then(([a, p, b]) => ({
    Transformer: class extends (a as any).Transformer {
      constructor() {
        super([(p as any).pluginFrontmatter, (p as any).pluginCheckbox, (p as any).pluginSourceLines]);
      }
    },
    Markmap: b.Markmap,
  }));
  return lib;
}

/** Keep only headings and list items, blanking other lines so line numbers still match. */
export function outlineOnly(markdown: string): string {
  let fence: string | null = null;
  return markdown
    .split('\n')
    .map((line) => {
      const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (fm) {
        fence = fence ? (line.trim().startsWith(fence[0]) ? null : fence) : fm[1];
        return '';
      }
      if (fence) return '';
      if (/^ {0,3}#{1,6}\s/.test(line)) return line;
      if (/^\s*([-*+]|\d+[.)])\s+\S/.test(line)) return line.length > 90 ? line.slice(0, 88) + '…' : line;
      return '';
    })
    .join('\n');
}

export async function renderMarkmapInto(el: HTMLElement, markdown: string, onLine?: (line: number) => void, height = 320): Promise<any> {
  const { Transformer, Markmap } = await load();
  transformer ??= new Transformer();
  const { root } = transformer.transform(markdown);
  // The map library puts each heading's HTML straight into the page. Clean it first, as everywhere else:
  // a heading may hold HTML from the document (a picture from the internet, an element with a script handler).
  // Pictures are left out of the map altogether.
  const cleanNode = (node: any) => {
    if (node && typeof node.content === 'string') node.content = sanitizeHtml(node.content, () => null);
    for (const child of node?.children ?? []) cleanNode(child);
  };
  cleanNode(root);
  el.textContent = '';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'markmap-svg');
  // Fixed pixel sizes: the drawing library reads them even after the panel is closed.
  svg.setAttribute('width', String(Math.max(240, el.clientWidth || 320)));
  svg.setAttribute('height', String(height));
  svg.style.maxWidth = '100%';
  el.append(svg);
  const palette = chartPalette();
  const mm = Markmap.create(
    svg,
    {
      color: (node: any) => palette[(node.state?.depth ?? 0) % palette.length],
      duration: 220,
      maxWidth: 300,
      paddingX: 14,
      spacingVertical: 8,
      spacingHorizontal: 60,
      autoFit: true,
      initialExpandLevel: 4,
    },
    root,
  );
  if (onLine) {
    svg.addEventListener('click', (e) => {
      const g = (e.target as Element).closest('g.markmap-node') as any;
      if (!g || (e.target as Element).closest('circle')) return;
      const lines = g.querySelector('[data-lines]')?.getAttribute('data-lines') ?? g.__data__?.payload?.lines;
      if (lines) onLine(parseInt(String(lines).split(',')[0], 10));
    });
  }
  return mm;
}

function panel(el: HTMLElement) {
  const box = h('div', { style: { height: '100%', minHeight: '360px' } });
  el.style.padding = '0';
  el.style.overflow = 'hidden';
  el.append(box);
  let offset = 0;
  let map: any = null;

  const draw = async () => {
    const doc = active();
    try {
      map?.destroy?.();
    } catch {
      /* already gone */
    }
    map = null;
    if (!doc) {
      box.textContent = '';
      box.append(h('div', { class: 'side-empty', style: { padding: '14px' } }, 'Open a document to see its mind map.'));
      return;
    }
    const text = doc.view.state.doc.toString();
    const { front, body } = splitFrontMatter(text);
    offset = front ? text.slice(0, text.length - body.length).split('\n').length - 1 : 0;
    const outline = outlineOnly(body);
    if (!outline.trim()) {
      // Nothing to draw: an empty map has no size, and fitting it to the panel makes numbers
      // that are not numbers (errors in the window).
      box.textContent = '';
      box.append(h('div', { class: 'side-empty', style: { padding: '14px' } }, isReader(doc) ? `A mind map is drawn from the headings of a document that is written here. ${doc.title} is only read.` : 'This document has no headings yet to draw a map from.'));
      return;
    }
    try {
      map = await renderMarkmapInto(box, outline, (line) => goTo(doc, { line: line + offset + 1 }), Math.max(360, el.clientHeight));
    } catch (err: any) {
      box.textContent = 'Could not draw the mind map: ' + (err?.message ?? err);
    }
  };
  const redraw = debounce(draw, 600);
  const offs = [on('doc:changed', (d: Doc) => d === active() && redraw()), on('theme', draw)];
  draw();
  return () => {
    offs.forEach((off) => off());
    try {
      map?.destroy?.();
    } catch {
      /* already gone */
    }
  };
}

export function registerMindmap() {
  registerRightPanel({ id: 'mindmap', title: 'Mind map', icon: 'mindmap', render: panel });
  register({ id: 'view.mindmap', title: 'Mind map of this document', group: 'View', run: () => toggleRight('mindmap') });
}
