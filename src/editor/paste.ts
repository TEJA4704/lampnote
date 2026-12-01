// Smart paste and drop: rich text from the web, Word or Excel arrives as clean
// Markdown; a link pasted over a selection becomes a Markdown link; pictures
// are saved next to the document and linked.

import { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import DOMPurify from 'dompurify';
import { backend } from '../backend/api';
import { settings } from '../app/settings';
import { emit } from '../app/bus';
import { dirname, encodeTarget, isImage, isMarkdown, join, relative } from '../core/path';
import { docContext } from './context';

let turndown: Promise<any> | null = null;

function getTurndown(): Promise<any> {
  if (!turndown) {
    turndown = Promise.all([import('turndown'), import('turndown-plugin-gfm')]).then(([t, g]) => {
      const Service = (t as any).default ?? t;
      const service = new Service({
        headingStyle: 'atx',
        codeBlockStyle: 'fenced',
        bulletListMarker: '-',
        emDelimiter: '*',
        hr: '---',
        linkStyle: 'inlined',
      });
      service.use((g as any).gfm);
      service.remove(['style', 'script', 'meta', 'title', 'head', 'noscript']);
      // The library writes lists as '-   item' (three spaces). One space is what people type and what this editor writes.
      service.addRule('listItem', {
        filter: 'li',
        replacement(content: string, node: HTMLElement) {
          const parent = node.parentNode as HTMLElement | null;
          let prefix = '- ';
          if (parent?.nodeName === 'OL') {
            const start = parent.getAttribute('start');
            const index = Array.prototype.indexOf.call(parent.children, node);
            prefix = (start ? Number(start) + index : index + 1) + '. ';
          }
          const body = content
            .replace(/^\n+/, '')
            .replace(/\n+$/, '\n')
            .replace(/\n/gm, '\n' + ' '.repeat(prefix.length));
          return prefix + body + (node.nextSibling && !/\n$/.test(body) ? '\n' : '');
        },
      });
      service.addRule('mark', { filter: ['mark'], replacement: (content: string) => `==${content}==` });
      return service;
    });
  }
  return turndown;
}

export async function htmlToMarkdown(html: string): Promise<string> {
  const service = await getTurndown();
  const clean = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'], WHOLE_DOCUMENT: false });
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  // Spreadsheet tables have no header row: promote the first row so they become Markdown tables.
  tpl.content.querySelectorAll('table').forEach((table) => {
    if (table.querySelector('th')) return;
    const first = table.querySelector('tr');
    first?.querySelectorAll('td').forEach((td) => {
      const th = document.createElement('th');
      th.innerHTML = td.innerHTML;
      td.replaceWith(th);
    });
  });
  tpl.content.querySelectorAll('td, th').forEach((cell) => {
    cell.innerHTML = cell.innerHTML.replace(/\n+/g, ' ');
  });
  const holder = document.createElement('div');
  holder.appendChild(tpl.content);
  const md: string = service.turndown(holder);
  return md.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
}

function looksRich(html: string): boolean {
  return /<(h[1-6]|ul|ol|li|table|a\s|strong|b>|em>|i>|blockquote|pre|code|img|p[\s>])/i.test(html);
}

function insideCode(view: EditorView): boolean {
  let node: any = syntaxTree(view.state).resolveInner(view.state.selection.main.head, -1);
  for (; node; node = node.parent) if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'InlineCode') return true;
  return false;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function toBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Save picture files beside the document and return Markdown that links them. */
export async function storeImages(docPath: string | null, files: File[]): Promise<string> {
  const parts: string[] = [];
  for (const [i, file] of files.entries()) {
    const ext = (/\.(\w+)$/.exec(file.name)?.[1] ?? file.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg').toLowerCase();
    const base64 = await toBase64(file);
    if (!docPath) {
      parts.push(`![](data:${file.type};base64,${base64})`);
      continue;
    }
    const dir = settings.imageFolder ? join(dirname(docPath), settings.imageFolder) : dirname(docPath);
    await backend().mkdir(dir);
    const given = file.name && !/^image\.\w+$/i.test(file.name) ? file.name.replace(/[\\/:*?"<>|]/g, '-') : '';
    let name = given || `image-${stamp()}${files.length > 1 ? '-' + (i + 1) : ''}.${ext}`;
    let n = 1;
    while (await backend().exists(join(dir, name))) name = name.replace(/(-\d+)?(\.\w+)$/, `-${n++}$2`);
    await backend().writeBinary(join(dir, name), base64);
    const alt = given ? given.replace(/\.\w+$/, '') : '';
    parts.push(`![${alt}](${encodeTarget(relative(dirname(docPath), join(dir, name)))})`);
  }
  return parts.join('\n\n');
}

export function pasteAndDrop(): Extension {
  return EditorView.domEventHandlers({
    paste(e, view) {
      const cd = e.clipboardData;
      if (!cd || view.state.readOnly) return false;
      const path = view.state.facet(docContext).path;
      const images = Array.from(cd.files).filter((f) => f.type.startsWith('image/'));
      if (images.length) {
        e.preventDefault();
        if (!path) emit('toast', 'Save this document first so pictures can be stored beside it. The picture was embedded for now.');
        storeImages(path, images).then(
          (md) => view.dispatch(view.state.replaceSelection(md), { userEvent: 'input.paste' }),
          (err) => emit('toast', 'Could not save the picture: ' + err.message),
        );
        return true;
      }
      const text = cd.getData('text/plain');
      const html = cd.getData('text/html');
      const sel = view.state.selection.main;
      if (insideCode(view)) return false;
      if (!sel.empty && /^https?:\/\/\S+$/.test(text.trim()) && !view.state.sliceDoc(sel.from, sel.to).includes('\n')) {
        e.preventDefault();
        const label = view.state.sliceDoc(sel.from, sel.to);
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: `[${label}](${text.trim()})` }, userEvent: 'input.paste' });
        return true;
      }
      if (settings.smartPaste && html && looksRich(html) && !cd.types.includes('vscode-editor-data')) {
        e.preventDefault();
        htmlToMarkdown(html).then(
          (md) => view.dispatch(view.state.replaceSelection(md || text), { userEvent: 'input.paste', scrollIntoView: true }),
          () => view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste' }),
        );
        return true;
      }
      return false;
    },
    drop(e, view) {
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return false;
      const images = files.filter((f) => f.type.startsWith('image/') || isImage(f.name));
      const docs = files.filter((f) => isMarkdown(f.name));
      if (!images.length && !docs.length) return false;
      e.preventDefault();
      if (docs.length) emit('files:dropped', docs);
      if (images.length && !view.state.readOnly) {
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
        const path = view.state.facet(docContext).path;
        storeImages(path, images).then((md) => view.dispatch({ changes: { from: pos, insert: md }, userEvent: 'input.drop' }));
      }
      return true;
    },
  });
}
