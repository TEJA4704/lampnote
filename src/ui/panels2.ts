// Sidebar panels that use the folder index: search, links, tags and tasks,
// plus the note graph in the right panel.

import { backend } from '../backend/api';
import { debounce, on } from '../app/bus';
import { register, run } from '../app/commands';
import { active, findDoc, openFile, type Doc } from '../app/docs';
import {
  allTags, allTasks, backlinksTo, brokenLinks, graphAround, index, outgoingFrom, searchFolder, unusedAssets, updateIndexed, type SearchHit,
} from '../app/index';
import { workspace } from '../app/workspace';
import { splitEol } from '../core/fidelity';
import { basename, stem } from '../core/path';
import { clear, escapeHtml, h, icon, iconButton } from './dom';
import { confirmDialog, toast } from './overlays';
import { registerRightPanel, registerSidePanel, showSide, toggleRight } from './shell';

const rel = (p: string) => (workspace.folder && p.startsWith(workspace.folder + '/') ? p.slice(workspace.folder.length + 1) : p);

function needFolder(el: HTMLElement): boolean {
  if (workspace.folder) return false;
  el.append(h('div', { class: 'side-empty' }, 'Open a folder to use this.'), h('button', { class: 'btn', onclick: () => run('file.openFolder') }, icon('folderOpen'), 'Open a folder'));
  return true;
}

// ---------- search ----------

let lastQuery = '';

function searchPanel(el: HTMLElement, again = false) {
  if (needFolder(el)) return;
  const opts = { caseSensitive: false, word: false, regex: false };
  const input = h('input', { class: 'field', type: 'search', placeholder: 'Search in this folder', 'aria-label': 'Search in this folder', value: lastQuery });
  const replace = h('input', { class: 'field', type: 'text', placeholder: 'Replace with…', 'aria-label': 'Replace with', style: { marginTop: '6px' } });
  const results = h('div', { style: { marginTop: '8px' } });
  let hits: SearchHit[] = [];
  const toggle = (label: string, title: string, key: keyof typeof opts) => {
    const b = h('button', { class: 'icon-btn', title, 'aria-pressed': 'false', style: { fontSize: '12px', fontWeight: '600' } }, label);
    b.onclick = () => {
      opts[key] = !opts[key];
      b.classList.toggle('on', opts[key]);
      b.setAttribute('aria-pressed', String(opts[key]));
      go();
    };
    return b;
  };
  const go = () => {
    lastQuery = input.value;
    clear(results);
    if (!input.value) return;
    hits = searchFolder(input.value, opts);
    if (!hits.length) {
      results.append(h('div', { class: 'side-empty' }, index.building ? 'Still reading the folder…' : 'No matches.'));
      return;
    }
    const groups = new Map<string, SearchHit[]>();
    for (const hit of hits) groups.set(hit.path, [...(groups.get(hit.path) ?? []), hit]);
    results.append(h('div', { class: 'side-empty', style: { padding: '0 6px 4px' } }, `${hits.length}${hits.length >= 400 ? '+' : ''} matches in ${groups.size} file${groups.size === 1 ? '' : 's'}`));
    for (const [path, list] of groups) {
      results.append(h('div', { class: 'group-title', title: path }, stem(path), h('span', { class: 'count' }, String(list.length))));
      for (const hit of list.slice(0, 30)) {
        const a = Math.max(0, hit.col - 40);
        const html = escapeHtml(hit.text.slice(a, hit.col)) + '<mark>' + escapeHtml(hit.text.slice(hit.col, hit.col + hit.length)) + '</mark>' + escapeHtml(hit.text.slice(hit.col + hit.length, hit.col + hit.length + 80));
        results.append(
          h('div', {
            class: 'hit',
            onclick: async () => {
              const d = await openFile(path, { line: hit.line + 1 });
              if (d) {
                const line = d.view.state.doc.line(Math.min(hit.line + 1, d.view.state.doc.lines));
                d.view.dispatch({ selection: { anchor: line.from + hit.col, head: line.from + hit.col + hit.length }, scrollIntoView: true });
              }
            },
            html: `<div class="snippet">${a > 0 ? '…' : ''}${html}</div>`,
          }),
        );
      }
    }
  };
  const doReplace = async () => {
    if (!input.value || !hits.length) return;
    const files = new Set(hits.map((x) => x.path));
    if (!(await confirmDialog('Replace in folder?', `Replace ${hits.length} match${hits.length === 1 ? '' : 'es'} of "${input.value}" with "${replace.value}" in ${files.size} file${files.size === 1 ? '' : 's'}?\n\nOnly the matching text changes. Earlier versions are kept in Versions.`, 'Replace all'))) return;
    const src = opts.regex ? input.value : input.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(opts.word ? `\\b(?:${src})\\b` : src, opts.caseSensitive ? 'g' : 'gi');
    const to = opts.regex ? replace.value : replace.value.replace(/\$/g, '$$$$');
    for (const path of files) {
      const doc = findDoc(path);
      if (doc) {
        const text = doc.view.state.doc.toString();
        const changes: { from: number; to: number; insert: string }[] = [];
        let m: RegExpExecArray | null;
        re.lastIndex = 0;
        while ((m = re.exec(text))) {
          if (!m[0]) {
            re.lastIndex++;
            continue;
          }
          changes.push({ from: m.index, to: m.index + m[0].length, insert: m[0].replace(new RegExp(re.source, re.flags.replace('g', '')), to) });
        }
        if (changes.length) doc.view.dispatch({ changes, userEvent: 'input.replace' });
      } else {
        const file = await backend().readText(path);
        await backend().historyAdd(path, file.text, 'Before replace in folder');
        const next = file.text.replace(re, to);
        if (next !== file.text) {
          await backend().writeText(path, next, { bom: file.bom, encoding: file.encoding });
          updateIndexed(path, splitEol(next).text);
        }
      }
    }
    toast(`Replaced in ${files.size} file${files.size === 1 ? '' : 's'}.`);
    go();
  };
  input.addEventListener('input', debounce(go, 220));
  el.append(
    h('div', { class: 'side-title' }, h('span', null, 'Search'), h('span', null, toggle('Aa', 'Match case', 'caseSensitive'), toggle('W', 'Whole word', 'word'), toggle('.*', 'Regular expression', 'regex'))),
    input,
    replace,
    h('div', { style: { marginTop: '6px' } }, h('button', { class: 'btn small', onclick: doReplace }, 'Replace all…')),
    results,
  );
  const off = on('index:updated', debounce(go, 400));
  // Into the search box when the panel is opened; not when a result just opened its file.
  if (!again) setTimeout(() => input.focus(), 0);
  if (lastQuery) go();
  return off;
}

// ---------- links ----------

function linksPanel(el: HTMLElement) {
  if (needFolder(el)) return;
  const body = h('div');
  let whole = false;
  const render = () => {
    clear(body);
    const doc = active();
    const open = (path: string, line?: number) => openFile(path, line !== undefined ? { line: line + 1 } : {});
    if (whole) {
      const broken = brokenLinks();
      const unused = unusedAssets();
      body.append(h('div', { class: 'group-title' }, 'Broken links in the folder', h('span', { class: 'count' }, String(broken.length))));
      if (!broken.length) body.append(h('div', { class: 'side-empty' }, 'None. Every link leads somewhere.'));
      for (const b of broken.slice(0, 200)) {
        body.append(h('div', { class: 'hit', onclick: () => open(b.from, b.link.line) }, h('div', null, b.link.text || b.link.target), h('div', { class: 'where' }, `${rel(b.from)} · ${b.reason}`)));
      }
      body.append(h('div', { class: 'group-title' }, 'Pictures nothing links to', h('span', { class: 'count' }, String(unused.length))));
      if (!unused.length) body.append(h('div', { class: 'side-empty' }, 'None.'));
      for (const u of unused.slice(0, 200)) {
        body.append(
          h(
            'div',
            { class: 'row', title: u },
            icon('image', 14),
            h('span', { class: 'label', onclick: () => backend().showInFolder(u) }, rel(u)),
            iconButton('trash', 'Move to Recycle Bin', () => run('file.delete', u)),
          ),
        );
      }
      return;
    }
    if (!doc?.path) {
      body.append(h('div', { class: 'side-empty' }, 'Open a saved document to see its links.'));
      return;
    }
    const back = backlinksTo(doc.path);
    body.append(h('div', { class: 'group-title' }, 'Linked from', h('span', { class: 'count' }, String(back.length))));
    if (!back.length) body.append(h('div', { class: 'side-empty' }, index.building ? 'Still reading the folder…' : 'No other document links here yet.'));
    for (const b of back) {
      body.append(h('div', { class: 'hit', onclick: () => open(b.from, b.line) }, h('div', null, stem(b.from)), h('div', { class: 'snippet' }, b.context)));
    }
    const out = outgoingFrom(doc.path);
    const good = out.filter((o) => o.resolved.kind === 'file');
    const bad = brokenLinks(doc.path);
    body.append(h('div', { class: 'group-title' }, 'Links to', h('span', { class: 'count' }, String(good.length))));
    for (const o of good) {
      const p = (o.resolved as any).path as string;
      body.append(h('div', { class: 'row', onclick: () => open(p), title: p }, icon('fileText', 14), h('span', { class: 'label' }, stem(p)), o.link.anchor ? h('span', { class: 'meta' }, '#' + o.link.anchor) : null));
    }
    if (bad.length) {
      body.append(h('div', { class: 'group-title', style: { color: 'var(--danger)' } }, 'Broken links here', h('span', { class: 'count' }, String(bad.length))));
      for (const b of bad) {
        body.append(h('div', { class: 'hit', onclick: () => doc.path && open(doc.path, b.link.line) }, h('div', null, b.link.text || b.link.target), h('div', { class: 'where' }, b.reason)));
      }
    }
  };
  el.append(
    h(
      'div',
      { class: 'side-title' },
      h('span', null, 'Links'),
      h(
        'span',
        null,
        iconButton('shield', 'Check the whole folder for broken links and unused pictures', () => {
          whole = !whole;
          render();
        }),
        iconButton('graph', 'Show the note graph', () => toggleRight('graph')),
      ),
    ),
    body,
  );
  const rerender = debounce(render, 300);
  const offs = [on('index:updated', rerender), on('doc:saved', rerender)];
  render();
  return () => offs.forEach((off) => off());
}

// ---------- tags and tasks ----------

function tagsPanel(el: HTMLElement) {
  if (needFolder(el)) return;
  const body = h('div');
  let picked: string | null = null;
  const render = () => {
    clear(body);
    const tags = allTags();
    body.append(h('div', { class: 'group-title' }, 'Tags', h('span', { class: 'count' }, String(tags.size))));
    if (!tags.size) body.append(h('div', { class: 'side-empty' }, 'No tags yet. Write #word anywhere to make one.'));
    const chips = h('div', { style: { padding: '0 4px' } });
    for (const [tag, list] of tags) {
      chips.append(
        h(
          'span',
          {
            class: 'chip',
            style: picked === tag ? { color: 'var(--accent)', background: 'var(--accent-soft)' } : null,
            onclick: () => {
              picked = picked === tag ? null : tag;
              render();
            },
          },
          '#' + tag,
          h('span', { style: { color: 'var(--faint)' } }, String(list.length)),
        ),
      );
    }
    body.append(chips);
    if (picked && tags.has(picked)) {
      for (const hit of tags.get(picked)!) {
        body.append(h('div', { class: 'row', onclick: () => openFile(hit.path, { line: hit.line + 1 }) }, icon('fileText', 14), h('span', { class: 'label' }, stem(hit.path)), h('span', { class: 'meta' }, 'line ' + (hit.line + 1))));
      }
    }
    const tasks = allTasks().filter((t) => !t.done);
    body.append(h('div', { class: 'group-title' }, 'Open tasks in the folder', h('span', { class: 'count' }, String(tasks.length))));
    if (!tasks.length) body.append(h('div', { class: 'side-empty' }, 'Nothing open.'));
    for (const t of tasks.slice(0, 150)) {
      body.append(h('div', { class: 'hit', onclick: () => openFile(t.path, { line: t.line + 1 }) }, h('div', null, t.text || '(empty task)'), h('div', { class: 'where' }, rel(t.path))));
    }
  };
  el.append(body);
  const off = on('index:updated', debounce(render, 400));
  render();
  return off;
}

// ---------- note graph ----------

function graphPanel(el: HTMLElement) {
  el.style.padding = '0';
  el.style.overflow = 'hidden';
  let stop: (() => void) | null = null;
  const draw = async () => {
    stop?.();
    clear(el);
    const doc = active();
    const data = graphAround(doc?.path ?? null);
    if (!workspace.folder || data.nodes.length < 2) {
      el.append(h('div', { class: 'side-empty', style: { padding: '14px' } }, 'The graph shows this document and the documents linked with it. There are no links here yet.'));
      return;
    }
    const d3 = await import('d3-force');
    const w = el.clientWidth || 320;
    const hgt = Math.max(320, el.clientHeight || 420);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'graph-canvas');
    svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
    el.append(svg);
    const nodes = data.nodes.map((n) => ({ ...n, x: w / 2 + (Math.random() - 0.5) * 80, y: hgt / 2 + (Math.random() - 0.5) * 80 })) as any[];
    const links = data.links.map((l) => ({ ...l })) as any[];
    const mk = (tag: string) => document.createElementNS('http://www.w3.org/2000/svg', tag);
    const lineEls = links.map(() => svg.appendChild(mk('line')));
    const groups = nodes.map((n) => {
      const g = svg.appendChild(mk('g'));
      const c = g.appendChild(mk('circle'));
      c.setAttribute('r', n.me ? '7' : '5');
      if (n.me) c.setAttribute('class', 'me');
      const t = g.appendChild(mk('text'));
      t.textContent = n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label;
      t.setAttribute('x', '9');
      t.setAttribute('y', '4');
      g.addEventListener('click', () => openFile(n.id));
      const title = g.appendChild(mk('title'));
      title.textContent = rel(n.id);
      return g;
    });
    const sim = d3
      .forceSimulation(nodes)
      .force('link', d3.forceLink(links).id((d: any) => d.id).distance(70))
      .force('charge', d3.forceManyBody().strength(-170))
      .force('center', d3.forceCenter(w / 2, hgt / 2))
      .force('collide', d3.forceCollide(16))
      .on('tick', () => {
        lineEls.forEach((le, i) => {
          const l = links[i];
          le.setAttribute('x1', l.source.x);
          le.setAttribute('y1', l.source.y);
          le.setAttribute('x2', l.target.x);
          le.setAttribute('y2', l.target.y);
        });
        groups.forEach((g, i) => {
          const n = nodes[i];
          n.x = Math.max(12, Math.min(w - 12, n.x));
          n.y = Math.max(12, Math.min(hgt - 12, n.y));
          g.setAttribute('transform', `translate(${n.x},${n.y})`);
        });
      });
    stop = () => sim.stop();
  };
  const redraw = debounce(draw, 500);
  const offs = [on('index:updated', redraw), on('doc:saved', redraw)];
  draw();
  return () => {
    stop?.();
    offs.forEach((off) => off());
  };
}

export function registerFolderPanels() {
  registerSidePanel({ id: 'search', title: 'Search the folder', icon: 'search', render: searchPanel });
  registerSidePanel({ id: 'links', title: 'Links', icon: 'link', render: linksPanel });
  registerSidePanel({ id: 'tags', title: 'Tags and tasks', icon: 'tag', render: tagsPanel });
  registerRightPanel({ id: 'graph', title: 'Note graph', icon: 'graph', render: graphPanel });
  register(
    { id: 'side.show', title: '_Show sidebar panel', run: (id: string) => showSide(id) },
    { id: 'search.folder', title: 'Search in the folder', group: 'Go', keys: 'Ctrl+Shift+F', run: () => showSide('search') },
    { id: 'links.show', title: 'Show links and backlinks', group: 'Go', run: () => showSide('links') },
    { id: 'links.graph', title: 'Note graph', group: 'View', run: () => toggleRight('graph') },
    { id: 'tags.show', title: 'Show tags and open tasks', group: 'Go', run: () => showSide('tags') },
    { id: 'outline.show', title: 'Show the outline', group: 'Go', run: () => showSide('outline') },
    { id: 'files.show', title: 'Show files', group: 'Go', run: () => showSide('files') },
  );
}

export type { Doc };
export { basename };
