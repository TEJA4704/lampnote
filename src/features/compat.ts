// "Will my existing notes look right here?" Scans the open folder for things
// that Typora (or another editor) draws and Lampnote shows differently, and
// lists each one with a link to the exact place.

import { register } from '../app/commands';
import { openFile } from '../app/docs';
import { index } from '../app/index';
import { workspace } from '../app/workspace';
import { RENDERED_LANGS } from '../render/markdown';
import { h } from '../ui/dom';
import { openModal, toast } from '../ui/overlays';

interface Finding {
  path: string;
  line: number;
  kind: string;
}

const KINDS: [string, string][] = [
  ['flow', 'Typora "flow" diagrams (flowchart.js): shown as code here. Rewrite as a Mermaid flowchart to draw them.'],
  ['sequence', 'Typora "sequence" diagrams (js-sequence): shown as code here. Rewrite as a Mermaid sequenceDiagram to draw them.'],
  ['diagram', 'Other diagram languages that are not drawn here (PlantUML and similar): shown as code.'],
  ['nested-table', 'Tables inside a list or a quote: shown as plain text, not as a grid.'],
  ['tex-delims', 'Maths written with \\( … \\) or \\[ … \\]: not drawn. Use $ … $ and $$ … $$.'],
  ['iframe', 'Embedded web pages (iframe): blocked for safety.'],
];

const DIAGRAM_LANGS = new Set(['plantuml', 'puml', 'ditaa', 'nomnoml', 'wavedrom', 'd2', 'blockdiag', 'seqdiag', 'excalidraw']);

export function scanCompatibility(): Finding[] {
  const out: Finding[] = [];
  for (const f of index.files.values()) {
    const lines = f.text.split(/\r\n?|\n/);
    let fence: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fm = /^\s{0,3}(`{3,}|~{3,})\s*([\w.+-]*)/.exec(line);
      if (fm) {
        if (fence) {
          if (line.trim().startsWith(fence[0]) && /^\s{0,3}[`~]+\s*$/.test(line)) fence = null;
        } else {
          fence = fm[1];
          const lang = fm[2].toLowerCase();
          if (lang === 'flow') out.push({ path: f.path, line: i, kind: 'flow' });
          else if (lang === 'sequence') out.push({ path: f.path, line: i, kind: 'sequence' });
          else if (DIAGRAM_LANGS.has(lang) && !RENDERED_LANGS.has(lang)) out.push({ path: f.path, line: i, kind: 'diagram' });
        }
        continue;
      }
      if (fence) continue;
      if (/^(\s{2,}|\s*>\s*)\|.*\|\s*$/.test(line) && /^(\s{2,}|\s*>\s*)\|?\s*:?-{3,}/.test(lines[i + 1] ?? '')) out.push({ path: f.path, line: i, kind: 'nested-table' });
      if (/\\\((?=\S)[^\n]*?\\\)|^\s*\\\[\s*$/.test(line)) out.push({ path: f.path, line: i, kind: 'tex-delims' });
      if (/<iframe[\s>]/i.test(line)) out.push({ path: f.path, line: i, kind: 'iframe' });
    }
  }
  return out;
}

function report() {
  if (!workspace.folder) return toast('Open a folder first.');
  if (index.building) return toast('Still reading the folder. Try again in a moment.');
  const found = scanCompatibility();
  const m = openModal('How this folder will look in Lampnote', { wide: true });
  const rel = (p: string) => (workspace.folder && p.startsWith(workspace.folder + '/') ? p.slice(workspace.folder.length + 1) : p);
  m.body.append(h('p', { style: { marginTop: '0' } }, `${index.files.size} documents were checked for things that Typora draws and Lampnote shows differently.`));
  if (!found.length) m.body.append(h('p', { style: { color: 'var(--ok)' } }, 'Nothing was found. These documents use only what Lampnote draws.'));
  for (const [kind, text] of KINDS) {
    const list = found.filter((x) => x.kind === kind);
    if (!list.length) continue;
    m.body.append(h('div', { class: 'group-title' }, text, h('span', { class: 'count' }, String(list.length))));
    for (const x of list.slice(0, 60)) {
      m.body.append(
        h(
          'div',
          {
            class: 'row',
            onclick: () => {
              m.close();
              openFile(x.path, { line: x.line + 1 });
            },
          },
          h('span', { class: 'label' }, rel(x.path)),
          h('span', { class: 'meta' }, 'line ' + (x.line + 1)),
        ),
      );
    }
    if (list.length > 60) m.body.append(h('div', { class: 'row muted' }, `…and ${list.length - 60} more`));
  }
  m.foot.append(h('button', { class: 'btn primary', onclick: () => m.close() }, 'Close'));
}

export function registerCompat() {
  register({ id: 'folder.compat', title: 'Check how this folder will look here (Typora compatibility)', group: 'Folder', run: report });
}
