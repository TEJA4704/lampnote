// Web pages and SVG pictures, drawn safely.
//
// A web page is cleaned before it is shown, by the same cleaner as HTML inside Markdown:
// nothing in it runs, nothing is fetched from the internet (pictures beside the file are shown),
// its own styles are left out so it reads in Lampnote's calm type, and links open only when
// asked. The outline is made from its headings. It is changed in the Source view.

import type { Doc } from '../../app/docs';
import { emit } from '../../app/bus';
import { h, icon } from '../../ui/dom';
import { docContext } from '../../editor/context';
import { sanitizeHtml } from '../../render/blocks';
import type { RichView } from '../host';
import { mapStrip, type MapBand } from './mapStrip';
import { closeFindBar, openFindBar } from '../findBar';
import DOMPurify from 'dompurify';

export function createPageView(doc: Doc): RichView {
  const page = h('article', { class: 'page-content md-content' });
  const paper = h('div', { class: 'page-paper' }, page);
  const scroller = h('div', { class: 'page-scroller', tabindex: '0' }, paper);
  const title = h('span', { class: 'tv-status' });
  const bar = h('div', { class: 'tv-bar' }, icon('globe', 14), title, h('span', { class: 'grow' }), h('span', { class: 'tv-status muted' }, 'Shown safely: nothing in this page runs or loads from the internet'));
  const map = mapStrip({ onSeek: (f) => (scroller.scrollTop = f * (scroller.scrollHeight - scroller.clientHeight)), label: () => '' });
  const el = h('div', { class: 'tv page-view' }, bar, h('div', { class: 'tv-body' }, scroller, map.el));
  let text = '';
  let current = '';
  let currentTop = 0;

  function render() {
    text = doc.view.state.doc.toString();
    const ctx = doc.view.state.facet(docContext);
    // The body only: the head's scripts, styles and meta tags never reach the page.
    const bodyMatch = /<body[^>]*>([\s\S]*)<\/body>/i.exec(text);
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
    title.textContent = titleMatch ? titleMatch[1].trim().replace(/\s+/g, ' ') : doc.title;
    page.innerHTML = sanitizeHtml(bodyMatch ? bodyMatch[1] : text, ctx.resolveAsset);
    paintMap();
  }

  function paintMap() {
    requestAnimationFrame(() => {
      const total = Math.max(1, scroller.scrollHeight);
      const heads = [...page.querySelectorAll<HTMLElement>('h1, h2')];
      const bands: MapBand[] = heads.map((hd, i) => ({ from: hd.offsetTop / total, to: (heads[i + 1]?.offsetTop ?? total) / total, tone: i, label: hd.textContent?.trim().slice(0, 60) }));
      map.update(scroller.scrollTop / total, scroller.clientHeight / total, [], bands);
      // The heading the reader is under, once it has scrolled out of sight.
      const seen = heads.filter((hd) => hd.offsetTop < scroller.scrollTop - 4).pop();
      const now = seen?.textContent?.trim().slice(0, 80) ?? '';
      currentTop = seen?.offsetTop ?? 0;
      if (now !== current) {
        current = now;
        emit('rich:where', doc);
      }
    });
  }
  scroller.addEventListener('scroll', paintMap);
  new ResizeObserver(paintMap).observe(scroller);

  // Links open only when asked (Ctrl+click), and through the app's own rules.
  page.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (!href) return;
    if (href.startsWith('#')) {
      page.querySelector(`[id="${CSS.escape(href.slice(1))}"], [name="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ block: 'start' });
      return;
    }
    if (e.ctrlKey || e.metaKey) doc.view.state.facet(docContext).openLink(href);
    else emit('toast', `Ctrl+click to open ${href}`);
  });

  render();
  return {
    el,
    refresh() {
      if (doc.view.state.doc.toString() !== text) render();
    },
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find() {
      openFindBar(doc, el, page, () => scroller.focus());
      return true;
    },
    selectAll() {
      getSelection()?.selectAllChildren(page);
    },
    destroy() {
      closeFindBar(el);
    },
    where() {
      return current ? [{ label: current, at: -1 - currentTop }] : [];
    },
    // The page is drawn from the text, so a place in the text is found by how far down it is.
    here() {
      const d = doc.view.state.doc;
      const f = scroller.scrollTop / Math.max(1, scroller.scrollHeight);
      return d.line(Math.min(d.lines, 1 + Math.floor(f * d.lines))).from;
    },
    reveal(at: number) {
      if (at < 0) scroller.scrollTop = -1 - at;
      else {
        const d = doc.view.state.doc;
        scroller.scrollTop = ((d.lineAt(Math.min(at, d.length)).number - 1) / Math.max(1, d.lines)) * scroller.scrollHeight;
      }
    },
  } as RichView;
}

export function createSvgView(doc: Doc): RichView {
  const frame = h('div', { class: 'svg-frame' });
  const info = h('span', { class: 'tv-status' });
  let zoom = 1;
  const zoomBtn = (label: string, f: () => void) => h('button', { class: 'btn small', onclick: f }, label);
  const bar = h('div', { class: 'tv-bar' }, icon('image', 14), info, h('span', { class: 'grow' }), zoomBtn('−', () => setZoom(zoom / 1.25)), zoomBtn('Fit', () => setZoom(1)), zoomBtn('+', () => setZoom(zoom * 1.25)));
  const scroller = h('div', { class: 'svg-scroller', tabindex: '0' }, frame);
  const el = h('div', { class: 'tv svg-view' }, bar, scroller);
  let text = '';

  function setZoom(z: number) {
    zoom = Math.max(0.1, Math.min(16, z));
    frame.style.transform = `scale(${zoom})`;
  }

  function render() {
    text = doc.view.state.doc.toString();
    // Drawn as a picture: scripts, event handlers and outside links are taken out first.
    const clean = DOMPurify.sanitize(text, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['script', 'foreignObject', 'use'], FORBID_ATTR: ['href', 'xlink:href'] });
    frame.innerHTML = clean;
    const svg = frame.querySelector('svg');
    const w = svg?.getAttribute('width') ?? svg?.viewBox.baseVal?.width;
    const hh = svg?.getAttribute('height') ?? svg?.viewBox.baseVal?.height;
    info.textContent = svg ? `SVG picture${w && hh ? ` · ${w} × ${hh}` : ''} · drawn safely` : 'This file does not hold an SVG picture that can be drawn. The Source view shows it as it is.';
  }

  render();
  return {
    el,
    refresh() {
      if (doc.view.state.doc.toString() !== text) render();
    },
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find() {
      emit('toast', 'A picture has no text to search here. The Source view (Ctrl+/) shows its code, and Ctrl+F searches that.');
      return true;
    },
    destroy() {},
  } as RichView;
}
