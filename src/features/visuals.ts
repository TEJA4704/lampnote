// Diagram tools (zoom, save as an editable picture, edit on the diagram or
// beside a live preview), picture tools and running code blocks.
// Charts live in charts.ts.

import { EditorView } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { backend } from '../backend/api';
import { debounce, on } from '../app/bus';
import { register } from '../app/commands';
import { active, docs } from '../app/docs';
import { workspace } from '../app/workspace';
import { basename, dirname, encodeTarget, extname, isImage, join, relative } from '../core/path';
import { trackRange } from '../editor/extras';
import { storeImages } from '../editor/paste';
import { mermaidForCanvas, renderChart, renderGraphviz, renderMermaid } from '../render/blocks';
import { h, icon } from '../ui/dom';
import { openMenu, openModal, toast } from '../ui/overlays';

// ---------- diagram tools ----------

function withSource(svg: string, lang: string, code: string): string {
  const meta = `<metadata><lampnote-source lang="${lang}"><![CDATA[${code.replace(/]]>/g, ']]]]><![CDATA[>')}]]></lampnote-source></metadata>`;
  return svg.replace(/(<svg[^>]*>)/, `$1${meta}`);
}

export function sourceFromSvg(svg: string): { lang: string; code: string } | null {
  // Pictures saved before the app was renamed carry <patram-source>; both are read.
  const m = /<(lampnote|patram)-source lang="([\w-]+)"><!\[CDATA\[([\s\S]*?)\]\]><\/\1-source>/.exec(svg);
  return m ? { lang: m[2], code: m[3].replace(/\]\]\]\]><!\[CDATA\[>/g, ']]>') } : null;
}

async function saveDiagram(p: { svg: string; lang: string; code: string; path: string | null }) {
  if (!p.svg) return toast('The diagram has not finished drawing yet.');
  const kind = p.lang === 'mermaid' ? 'diagram' : p.lang === 'vega-lite' || p.lang === 'vega' ? 'chart' : p.lang;
  const stampName = `${kind}-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.${kind}.svg`;
  const start = p.path ? join(dirname(p.path), 'assets', stampName) : stampName;
  const out = await backend().pickSave(start, [{ name: 'Editable picture (SVG)', extensions: ['svg'] }]);
  if (!out) return;
  await backend().mkdir(dirname(out));
  let svg = p.svg;
  if (!/xmlns=/.test(svg.slice(0, 300))) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  await backend().writeText(out, withSource(svg, p.lang, p.code));
  const rel = p.path ? encodeTarget(relative(dirname(p.path), out)) : out;
  toast('Picture saved. It still holds its source, so it can be edited again.', {
    label: 'Copy link',
    run: () => navigator.clipboard.writeText(`![](${rel})`),
  });
}

function zoomDiagram(p: { svg: string }) {
  if (!p.svg) return;
  const m = openModal('Diagram', { wide: true });
  m.body.classList.add('zoom-body');
  const holder = h('div', { style: { width: '100%', transformOrigin: 'center top', transition: 'transform .08s' }, html: p.svg });
  let scale = 1;
  m.body.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      scale = Math.max(0.4, Math.min(5, scale * (e.deltaY < 0 ? 1.12 : 0.89)));
      holder.style.transform = `scale(${scale})`;
    },
    { passive: false },
  );
  m.body.append(holder);
  m.foot.append(h('span', { style: { marginRight: 'auto', color: 'var(--faint)' } }, 'Hold Ctrl and scroll to zoom'), h('button', { class: 'btn primary', onclick: () => m.close() }, 'Close'));
}

/** Edit a diagram beside a live picture of it. */
export function editDiagram(lang: string, code: string, onSave: (code: string) => void, title = 'Edit diagram') {
  const m = openModal(title, { wide: true });
  m.body.style.display = 'grid';
  m.body.style.gridTemplateColumns = 'minmax(0, 2fr) minmax(0, 3fr)';
  m.body.style.gap = '16px';
  const input = h('textarea', { class: 'field', spellcheck: false, style: { fontFamily: 'var(--font-mono)', fontSize: '13px', height: '100%', minHeight: '360px', resize: 'none', whiteSpace: 'pre', lineHeight: '1.55' }, value: code, 'aria-label': 'Diagram source' });
  const out = h('div', { style: { background: 'var(--surface)', borderRadius: '10px', padding: '16px', overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center' } });
  m.body.append(input, out);
  let token = 0;
  const draw = async () => {
    const mine = ++token;
    const r = lang === 'mermaid' ? await renderMermaid(input.value) : lang === 'dot' || lang === 'graphviz' ? await renderGraphviz(input.value) : null;
    if (mine !== token) return;
    out.textContent = '';
    if (!r) {
      const box = h('div', { style: { width: '100%' } });
      out.append(box);
      const err = await renderChart(box, input.value, active()?.path ?? null);
      if (err) out.replaceChildren(h('div', { class: 'render-error' }, err));
    } else if ('svg' in r) out.innerHTML = r.svg;
    else out.append(h('div', { class: 'render-error' }, r.error));
  };
  input.addEventListener('input', debounce(draw, 350));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      input.setRangeText('  ', input.selectionStart, input.selectionEnd, 'end');
    }
  });
  draw();
  m.foot.append(
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
    h(
      'button',
      {
        class: 'btn primary',
        onclick: () => {
          m.close();
          onSave(input.value);
        },
      },
      'Save',
    ),
  );
}

/**
 * Edit a Mermaid diagram by clicking on the picture (labels, shapes, arrows),
 * with the source beside it. Uses the open-source Visimer library, which
 * changes only the parts of the text that the edit touches.
 */
async function visualEdit(p: { view: EditorView; pos: number; code: string }) {
  // The diagram's place is tracked, so the result goes back to the same
  // diagram even if the document changes while this dialog is open.
  const place = trackRange(p.view, p.pos);
  const save = (next: string) => {
    const state = p.view.state;
    const pos = place.get().from;
    place.release();
    let node: any = syntaxTree(state).resolveInner(Math.min(pos + 1, state.doc.length), 1);
    for (; node && node.name !== 'FencedCode'; node = node.parent);
    const first = node ? state.doc.lineAt(node.from) : null;
    const last = node ? state.doc.lineAt(node.to) : null;
    const from = first ? first.to + 1 : 0;
    const to = last ? Math.max(from, last.from - 1) : 0;
    const wanted = next.replace(/\n+$/, '');
    if (!node || state.sliceDoc(from, to).replace(/\n+$/, '') !== p.code.replace(/\n+$/, '')) {
      // Someone changed or removed this diagram meanwhile. Do not guess.
      navigator.clipboard?.writeText(wanted).catch(() => {});
      toast('The diagram changed in the document while you were editing it, so nothing was replaced. Your version is on the clipboard.');
      return;
    }
    if (state.sliceDoc(from, to) !== wanted) p.view.dispatch({ changes: { from, to, insert: wanted }, userEvent: 'input.diagram' });
  };

  let core: any;
  let dom: any;
  let mm: { mermaid: any; config: Record<string, unknown> };
  try {
    [core, dom, mm] = await Promise.all([import('@visimer/core'), import('@visimer/dom'), mermaidForCanvas()]);
  } catch {
    return editDiagram('mermaid', p.code, save);
  }

  let canvas: any = null;
  const m = openModal('Edit on the diagram', {
    wide: true,
    onClose: () => {
      canvas?.destroy?.();
      place.release();
    },
  });
  m.body.style.display = 'grid';
  m.body.style.gridTemplateColumns = 'minmax(0, 2fr) minmax(0, 5fr)';
  m.body.style.gap = '16px';
  const input = h('textarea', { class: 'field', spellcheck: false, style: { fontFamily: 'var(--font-mono)', fontSize: '12.5px', height: '100%', minHeight: '380px', resize: 'none', whiteSpace: 'pre', lineHeight: '1.55' }, value: p.code, 'aria-label': 'Diagram source' });
  const holder = h('div', { style: { background: 'var(--surface)', borderRadius: '10px', position: 'relative', minHeight: '380px', overflow: 'hidden' } });
  m.body.append(input, holder);
  try {
    const editor = new core.MermaidWysiwygEditor({ code: p.code });
    canvas = new dom.MermaidCanvasView({ editor, container: holder, mermaid: mm.mermaid, mermaidConfig: mm.config });
    editor.on('change', (e: any) => {
      const code = e?.code ?? editor.code;
      if (document.activeElement !== input && input.value !== code) input.value = code;
    });
    input.addEventListener(
      'input',
      debounce(() => editor.setCode(input.value), 250),
    );
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Tab') {
        e.preventDefault();
        input.setRangeText('  ', input.selectionStart, input.selectionEnd, 'end');
      }
    });
    holder.addEventListener('keydown', (e) => e.stopPropagation());
    m.foot.append(
      h('span', { style: { marginRight: 'auto', color: 'var(--faint)' } }, 'Double-click a label to rename it. Click a shape for more choices.'),
      h('button', { class: 'btn', onclick: () => editor.undo() }, icon('undo', 14), 'Undo'),
      h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
      h(
        'button',
        {
          class: 'btn primary',
          onclick: () => {
            const code = editor.code;
            save(code); // before closing: closing lets go of the tracked place
            m.close();
          },
        },
        'Save',
      ),
    );
  } catch (err) {
    m.close();
    console.warn('visual diagram editor unavailable', err);
    editDiagram('mermaid', p.code, save);
  }
}

// ---------- pictures ----------

async function insertImageFromFile(view?: EditorView) {
  const doc = active();
  if (!doc) return;
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' } });
  document.body.append(input);
  input.onchange = async () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    if (!files.length) return;
    const md = await storeImages(doc.path, files);
    (view ?? doc.view).dispatch((view ?? doc.view).state.replaceSelection(md), { userEvent: 'input.insert' });
  };
  input.click();
}

function imageMenu(p: { view: EditorView; pos: number; x: number; y: number; src: string; alt: string }) {
  const doc = docs.find((d) => d.view === p.view);
  const abs = doc?.path && !/^[a-z]+:/i.test(p.src) ? join(dirname(doc.path), decodeURI(p.src)) : null;
  const resize = (width: string) => {
    const state = p.view.state;
    let node: any = syntaxTree(state).resolveInner(p.pos + 1, 1);
    for (; node && node.name !== 'Image' && node.name !== 'HTMLTag'; node = node.parent);
    if (!node) return;
    const insert = width ? `<img src="${p.src}" alt="${p.alt.replace(/"/g, '&quot;')}" width="${width}">` : `![${p.alt}](${p.src})`;
    p.view.dispatch({ changes: { from: node.from, to: node.to, insert }, userEvent: 'input.image' });
  };
  openMenu(p.x, p.y, [
    { label: 'Small (25%)', run: () => resize('25%') },
    { label: 'Medium (50%)', run: () => resize('50%') },
    { label: 'Large (75%)', run: () => resize('75%') },
    { label: 'Full size', run: () => resize('') },
    'sep',
    ...(abs && /\.(diagram|chart|mermaid|dot|graphviz)\.svg$/i.test(abs)
      ? [
          {
            label: 'Edit this picture',
            icon: 'pencil',
            run: async () => {
              const f = await backend().readText(abs);
              const src = sourceFromSvg(f.text);
              if (!src) return toast('This picture does not hold its source.');
              editDiagram(src.lang, src.code, async (code) => {
                const r = src.lang === 'mermaid' ? await renderMermaid(code) : src.lang === 'dot' || src.lang === 'graphviz' ? await renderGraphviz(code) : await (await import('../render/blocks')).chartToSvg(code, abs);
                if (!('svg' in r)) return toast('The picture was not saved: ' + r.error);
                let svg = r.svg;
                if (!/xmlns=/.test(svg.slice(0, 300))) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
                await backend().writeText(abs, withSource(svg, src.lang, code));
                doc?.handle.refresh();
                toast('Picture updated.');
              });
            },
          } as const,
        ]
      : []),
    { label: 'Show the picture file', icon: 'folderOpen', run: () => abs && backend().showInFolder(abs) },
    { label: 'Copy picture path', icon: 'copy', run: () => navigator.clipboard.writeText(abs ?? p.src) },
  ]);
}

// ---------- running code ----------

async function runCode(p: { view: EditorView; lang: string; code: string; to: number }) {
  const doc = docs.find((d) => d.view === p.view);
  const cwd = doc?.path ? dirname(doc.path) : (workspace.folder ?? '');
  // Windows itself asks "Run this code?" (see electron/main.cjs), so the
  // question cannot be answered by anything running inside the page.
  const place = trackRange(p.view, p.to);
  const r = await backend().runCode(p.lang, p.code, cwd);
  if (!r.ok && r.output === 'Not run.') return place.release();
  const m = openModal('Output', { onClose: () => place.release() });
  const out = h('div', { class: 'run-output' }, r.output || (r.ok ? '(no output)' : 'The code could not be run.'));
  m.body.append(out);
  m.foot.append(
    h(
      'button',
      {
        class: 'btn',
        onclick: () => {
          const at = place.get().to;
          m.close();
          p.view.dispatch({ changes: { from: at, insert: '\n\n```text\n' + r.output.replace(/\n+$/, '') + '\n```' }, userEvent: 'input.insert' });
        },
      },
      'Insert output below the code',
    ),
    h('button', { class: 'btn primary', onclick: () => m.close() }, 'Close'),
  );
}

export function registerVisuals() {
  on('command', (id: string, view?: EditorView) => {
    if (id === 'image.insert') insertImageFromFile(view);
  });
  on('diagram:save', saveDiagram);
  on('diagram:zoom', zoomDiagram);
  on('diagram:visual', visualEdit);
  on('image:menu', imageMenu);
  on('code:run', runCode);
  register(
    { id: 'image.insert', title: 'Picture from a file', group: 'Insert', run: () => insertImageFromFile(), when: () => !!active() },
    {
      id: 'image.insertPath',
      title: '_Insert picture by path',
      run: (path: string) => {
        const doc = active();
        if (!doc || !isImage(path)) return;
        const rel = doc.path ? relative(dirname(doc.path), path) : path;
        doc.view.dispatch(doc.view.state.replaceSelection(`![${basename(path, extname(path))}](${encodeTarget(rel)})`), { userEvent: 'input.insert' });
        doc.view.focus();
      },
    },
  );
}

export { icon };
