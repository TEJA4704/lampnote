// The tree view for JSON and XML: fold and unfold, see the path to where you are, filter,
// and change a value or a key in place. Each change is made to exactly the characters of that
// value; the rest of the file keeps its spacing, order and comments.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { clear, h, icon } from '../../ui/dom';
import { openMenu, promptDialog, toast } from '../../ui/overlays';
import type { RichView } from '../host';
import { mapStrip, type MapBand, type MapMark } from './mapStrip';
import { valueBar } from './valueBar';
import { wayMarks } from '../places';
import { ParseError, escapeXml, jsonText, parseJson, parseXml, type TreeNode } from './treeParse';

const ROW_H = 26;

export function createJsonView(doc: Doc): RichView {
  return makeTree(doc, 'json');
}
export function createXmlView(doc: Doc): RichView {
  return makeTree(doc, 'xml');
}

/**
 * A name for a part that stays the same when the file is read again: the keys (or tags, with
 * "which one of its name") from the top down. Worked out once per part: asking a part's place
 * among its sisters each time made a file with fifty thousand entries of one tag stand still.
 */
const pathKeys = new WeakMap<TreeNode, string>();
function pathKey(n: TreeNode): string {
  const known = pathKeys.get(n);
  if (known !== undefined) return known;
  // Up to the nearest part already named, then down again (no recursion: files can nest deeply).
  const chain: TreeNode[] = [];
  let x: TreeNode | undefined = n;
  let base: string | null = null;
  while (x && x.parent) {
    const k = pathKeys.get(x);
    if (k !== undefined) {
      base = k;
      break;
    }
    chain.push(x);
    x = x.parent;
  }
  let key = base ?? '';
  let first = base === null;
  for (let i = chain.length - 1; i >= 0; i--) {
    const c = chain[i];
    const own = c.key + (c.type === 'element' ? '#' + (c.nth ?? 1) : '');
    key = first ? own : key + '\u0001' + own;
    first = false;
    pathKeys.set(c, key);
  }
  if (!n.parent) pathKeys.set(n, '');
  return n.parent ? key : '';
}

/** Number the elements of each name among their sisters, and count the parts, without recursion (files can nest deeply). */
function numberParts(root: TreeNode): number {
  let count = 0;
  const stack: TreeNode[] = [root];
  while (stack.length) {
    const n = stack.pop()!;
    count++;
    if (!n.children) continue;
    const seen = new Map<string, number>();
    for (const c of n.children) {
      if (c.type === 'element') {
        const k = (seen.get(c.key) ?? 0) + 1;
        seen.set(c.key, k);
        c.nth = k;
      }
      stack.push(c);
    }
  }
  return count;
}

function jsonPath(n: TreeNode): string {
  const parts: string[] = [];
  for (let x: TreeNode | undefined = n; x && x.parent; x = x.parent) parts.push(x.parent.type === 'array' ? `[${x.key}]` : /^[A-Za-z_$][\w$]*$/.test(x.key) ? `.${x.key}` : `[${JSON.stringify(x.key)}]`);
  return '$' + parts.reverse().join('');
}

function xmlPath(n: TreeNode): string {
  const parts: string[] = [];
  for (let x: TreeNode | undefined = n; x && x.parent; x = x.parent) {
    if (x.type !== 'element') continue;
    const same = x.parent.children!.filter((c) => c.type === 'element' && c.key === x!.key);
    parts.push(same.length > 1 ? `${x.key}[${same.indexOf(x) + 1}]` : x.key);
  }
  return '/' + parts.reverse().join('/');
}

function makeTree(doc: Doc, lang: 'json' | 'xml'): RichView {
  let root: TreeNode | null = null;
  let failure: ParseError | null = null;
  let text = '';
  const expanded = new Set<string>();
  let flat: TreeNode[] = [];
  let top = 0;
  let active = 0;
  let frame = 0;
  let query = '';
  let readOnly = false;
  let nodes = 0;
  /** Counts each reading of the text: a row drawn from an earlier reading is drawn again. */
  let gen = 0;

  const filterInput = h('input', { class: 'tv-filter', type: 'search', placeholder: lang === 'json' ? 'Show only keys or values with…' : 'Show only tags, attributes or text with…', spellcheck: 'false', 'aria-label': 'Filter' }) as HTMLInputElement;
  const statusText = h('span', { class: 'tv-status' });
  const foldAll = h('button', { class: 'btn small', title: 'Fold everything but the first level' }, 'Fold all');
  const openAll = h('button', { class: 'btn small', title: 'Unfold everything' }, 'Unfold all');
  const bar = h('div', { class: 'tv-bar' }, h('div', { class: 'tv-find' }, icon('filter', 14), filterInput), h('span', { class: 'grow' }), statusText, foldAll, openAll);
  const problem = h('div', { class: 'tree-problem', hidden: true });
  const canvas = h('div', { class: 'tree-canvas' });
  const scroller = h('div', { class: 'tree-scroller', tabindex: '0', role: 'tree', 'aria-label': lang === 'json' ? 'JSON data' : 'XML' }, canvas);
  const map = mapStrip({ onSeek: (f) => setTop(f * maxTop()), label: (f) => labelOf(flat[Math.floor(f * Math.max(0, flat.length - 1))]) });
  const body = h('div', { class: 'tv-body' }, scroller, map.el);
  const vbar = valueBar({ back: () => scroller.focus() });
  const el = h('div', { class: 'tv tree tree-' + lang }, bar, problem, vbar.el, body);
  const pool: HTMLElement[] = [];

  const viewH = () => scroller.clientHeight;
  const maxTop = () => Math.max(0, flat.length * ROW_H - viewH() + ROW_H);
  let lastWhere = '';
  // Pins, the trail and marker pens show on the map.
  const offWay = [on('places:changed', (d: Doc) => d === doc && schedule()), on('pens:changed', schedule)];

  function labelOf(n: TreeNode | undefined): string {
    if (!n) return '';
    return lang === 'json' ? jsonPath(n) : xmlPath(n);
  }

  // ---- reading the text ----
  function parse() {
    text = doc.view.state.doc.toString();
    try {
      root = lang === 'json' ? parseJson(text) : parseXml(text);
      failure = null;
    } catch (err) {
      failure = err instanceof ParseError ? err : new ParseError(String(err), 0);
      root = null;
    }
    nodes = 0;
    gen++;
    if (root) {
      nodes = numberParts(root);
      if (!expanded.size) {
        // A first look: everything when small, two levels when not.
        const all = nodes < 400;
        const stack: TreeNode[] = [root];
        while (stack.length) {
          const n = stack.pop()!;
          if (!n.children?.length) continue;
          expanded.add(pathKey(n));
          if (all || n.depth < 1) for (const c of n.children) stack.push(c);
        }
      }
    }
    showProblem();
    try {
      flatten();
    } catch (err) {
      // Nested more deeply than can be walked: shown as text, like a file that cannot be read.
      failure = new ParseError('it is nested too deeply to show as a tree', 0);
      root = null;
      showProblem();
      flatten();
    }
  }

  function showProblem() {
    problem.hidden = !failure;
    clear(problem);
    if (!failure) return;
    const before = text.slice(0, failure.at);
    const line = before.split('\n').length;
    const col = failure.at - before.lastIndexOf('\n');
    problem.append(
      icon('shield', 15),
      h('span', null, `This file cannot be read as ${lang.toUpperCase()}: ${failure.message} (line ${line}, column ${col}). It is shown as text until that is mended.`),
      h(
        'button',
        {
          class: 'btn small',
          onclick: () =>
            import('../../app/commands').then(({ run }) => {
              run('view.mode', 'source');
              doc.view.dispatch({ selection: { anchor: failure!.at }, scrollIntoView: true });
            }),
        },
        'Show me where',
      ),
    );
  }

  function matches(n: TreeNode, q: string): boolean {
    if (n.key.toLowerCase().includes(q) || (n.value ?? '').toLowerCase().includes(q)) return true;
    // A short element shows its text on its own row: the text counts as the row's.
    if (textOnly(n) && (n.children![0].value ?? '').toLowerCase().includes(q)) return true;
    return !!n.attrs?.some((a) => a.name.toLowerCase().includes(q) || a.value.toLowerCase().includes(q));
  }

  function flatten() {
    flat = [];
    if (!root) {
      // Shown as text: one row per line.
      return schedule();
    }
    const q = query.toLowerCase();
    const keep = new Set<TreeNode>();
    if (q) {
      const walk = (n: TreeNode) => {
        if (n !== root && matches(n, q)) for (let x: TreeNode | undefined = n; x; x = x.parent) keep.add(x);
        n.children?.forEach(walk);
      };
      walk(root);
    }
    const add = (n: TreeNode) => {
      if (q && !keep.has(n)) return;
      flat.push(n);
      if (n.children && !textOnly(n) && (q || expanded.has(pathKey(n)))) n.children.forEach(add);
    };
    // The root itself is shown when it is not a container worth hiding (XML: its elements; JSON: its members).
    root.children?.forEach(add);
    if (!root.children) flat.push(root);
    paintMap();
    schedule();
  }

  // ---- the map: the first level's parts as sections ----
  let bands: MapBand[] = [];
  let marks: MapMark[] = [];
  function paintMap() {
    bands = [];
    marks = [];
    const n = Math.max(1, flat.length);
    let start = -1;
    let label = '';
    flat.forEach((node, i) => {
      if (node.depth === 1 || (lang === 'xml' && node.depth === 1)) {
        if (start >= 0) bands.push({ from: start / n, to: i / n, tone: bands.length, label });
        start = i;
        label = node.key;
      }
      if (query && matches(node, query.toLowerCase())) marks.push({ at: i / n, kind: 'hit' });
    });
    if (start >= 0) bands.push({ from: start / n, to: 1, tone: bands.length, label });
  }

  // ---- drawing ----
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function setTop(px: number) {
    top = Math.max(0, Math.min(px, maxTop()));
    schedule();
  }

  function draw() {
    frame = 0;
    if (!el.isConnected) return;
    if (!root) {
      drawText();
      paintBar();
      return;
    }
    top = Math.max(0, Math.min(top, maxTop()));
    const first = Math.floor(top / ROW_H);
    const offset = top - first * ROW_H;
    const n = Math.min(Math.ceil(viewH() / ROW_H) + 1, Math.max(0, flat.length - first));
    while (pool.length < n) {
      const row = h('div', { class: 'tree-row', role: 'treeitem' });
      canvas.append(row);
      pool.push(row);
    }
    pool.forEach((rowEl, i) => {
      if (i >= n) {
        rowEl.hidden = true;
        return;
      }
      rowEl.hidden = false;
      const at = first + i;
      const node = flat[at];
      rowEl.style.transform = `translateY(${i * ROW_H - offset}px)`;
      // A value is being typed in this row: it is left alone (drawing it again would take the
      // box away mid-word) and drawn when the box closes.
      if (rowEl.dataset.at === String(at) && rowEl.querySelector('.tree-edit')) return;
      rowEl.dataset.at = String(at);
      const open = expanded.has(pathKey(node)) || !!query;
      // The reading it was drawn from is part of it: a value changed to one of the same length
      // (an attribute, the text of a short element) leaves every position as it was.
      const key = `${gen}:${node.from}:${node.to}:${node.key}:${node.value ?? ''}:${open}:${at === active}`;
      if (rowEl.dataset.key === key) return;
      rowEl.dataset.key = key;
      rowEl.className = 'tree-row' + (at === active ? ' here' : '') + ` t-${node.type}`;
      rowEl.setAttribute('aria-level', String(node.depth));
      if (node.children) rowEl.setAttribute('aria-expanded', String(open));
      clear(rowEl);
      rowEl.append(h('span', { class: 'tree-indent', style: { width: (node.depth - 1) * 16 + 'px' } }));
      rowEl.append(node.children?.length && !textOnly(node) ? h('span', { class: 'tree-chev' + (open ? ' open' : '') }, icon('chevRight', 13)) : h('span', { class: 'tree-chev none' }));
      if (lang === 'json') drawJson(rowEl, node, open);
      else drawXml(rowEl, node, open);
    });
    const total = Math.max(1, flat.length * ROW_H);
    const way = wayMarks(doc, wayFraction, `${flat.length}:${query}:${expanded.size}`);
    map.update(top / total, Math.min(1, viewH() / total), way.length ? [...marks, ...way] : marks, bands);
    const whereKey = `${first}`;
    if (whereKey !== lastWhere) {
      lastWhere = whereKey;
      emit('rich:where', doc);
    }
    statusText.textContent = `${nodes.toLocaleString()} ${lang === 'json' ? 'values' : 'parts'}${query ? ` · ${marks.length.toLocaleString()} found` : ''}`;
    paintBar();
  }

  // ---- the value bar: the whole value of the part in hand, and its path ----
  let barSig = '';
  function paintBar() {
    const node = flat[active];
    if (!node) {
      if (barSig !== 'none') vbar.show(null);
      barSig = 'none';
      return;
    }
    const sig = `${gen}:${active}:${node.from}:${node.to}:${readOnly}`;
    if (sig === barSig) return;
    barSig = sig;
    const where = labelOf(node);
    const g = gen;
    // A change made here goes to the part that was in hand when typing began; if the file was read
    // again meanwhile (another change), its places are not true any more and nothing is written.
    const fresh = (write: () => void) => (g === gen ? write() : toast('The file changed while you were typing, so that value was left as it was.'));
    const kid = textOnly(node) ? node.children![0] : null;
    const leaf = kid ?? (node.children ? null : node);
    if (!leaf) {
      const k = node.children!.length;
      const what = lang === 'json' ? (node.type === 'object' ? `{ ${k} key${k === 1 ? '' : 's'} }` : `[ ${k} item${k === 1 ? '' : 's'} ]`) : `${k} inside`;
      vbar.show({ where, value: what, facts: node.type === 'array' ? 'a list' : lang === 'json' ? 'a group of keys' : 'an element', hint: 'This part holds others. Unfold it and take one of them in hand to change it.' });
      return;
    }
    const written = text.slice(leaf.from, leaf.to);
    const canEdit = !readOnly && (lang === 'json' || leaf.type === 'text');
    vbar.show({
      where,
      value: leaf.value ?? '',
      raw: written,
      commit: canEdit
        ? (v) =>
            fresh(() => {
              // A value written with Windows line ends keeps them.
              if (lang === 'json') change(leaf.from, leaf.to, jsonText(v, leaf.type === 'string'));
              else change(leaf.from, leaf.to, leaf.key === '#cdata' ? v.replace(/\]\]>/g, ']]]]><![CDATA[>') : escapeXml(v, false, written));
            })
        : undefined,
      hint: readOnly ? 'This is the reading view. Switch to the tree to change it.' : 'Comments and declarations are changed in the Source view.',
      open: () => editValue(node),
    });
  }

  function drawJson(rowEl: HTMLElement, node: TreeNode, open: boolean) {
    const inArray = node.parent?.type === 'array';
    rowEl.append(h('span', { class: inArray ? 'tree-index' : 'tree-key' }, inArray ? node.key : node.key), h('span', { class: 'tree-colon' }, inArray ? '' : ':'));
    if (node.type === 'object' || node.type === 'array') {
      const k = node.children!.length;
      const summary = node.type === 'object' ? `{ ${k} key${k === 1 ? '' : 's'} }` : `[ ${k} item${k === 1 ? '' : 's'} ]`;
      rowEl.append(h('span', { class: 'tree-summary' + (open ? ' faint' : '') }, summary));
      // A peek at what is inside, when folded.
      if (!open && k) {
        const peek = node.children!.slice(0, 4).map((c) => (node.type === 'object' ? c.key : c.type === 'object' ? '{…}' : c.type === 'array' ? '[…]' : c.value ?? '')).join(', ');
        rowEl.append(h('span', { class: 'tree-peek' }, peek + (k > 4 ? ', …' : '')));
      }
      return;
    }
    rowEl.append(h('span', { class: `tree-val v-${node.type}` }, node.type === 'string' ? node.value! : node.value!));
  }

  /** An XML element holding only a short text (<title>Hello</title>): shown on one row, with nothing to unfold. */
  function textOnly(node: TreeNode): boolean {
    const kids = node.children;
    return lang === 'xml' && node.type === 'element' && kids?.length === 1 && kids[0].type === 'text' && (kids[0].value ?? '').length < 120 && !kids[0].value!.includes('\n');
  }

  function drawXml(rowEl: HTMLElement, node: TreeNode, open: boolean) {
    if (node.type === 'element') {
      rowEl.append(h('span', { class: 'tree-tag' }, node.key));
      for (const a of node.attrs ?? []) rowEl.append(h('span', { class: 'tree-attr' }, h('span', { class: 'tree-attr-name' }, a.name), h('span', { class: 'tree-attr-val' }, a.value)));
      const kids = node.children ?? [];
      if (textOnly(node)) rowEl.append(h('span', { class: 'tree-val v-string' }, kids[0].value!));
      else if (!open && kids.length) rowEl.append(h('span', { class: 'tree-summary' }, `${kids.length} inside`));
      return;
    }
    if (node.type === 'text') rowEl.append(h('span', { class: 'tree-val v-string' }, node.value!));
    else if (node.type === 'comment') rowEl.append(h('span', { class: 'tree-comment' }, node.value!));
    else rowEl.append(h('span', { class: 'tree-other' }, node.value!));
  }

  function drawText() {
    // Unreadable as data: the lines, plainly, so nothing is hidden.
    clear(canvas);
    pool.length = 0;
    const lines = text.split('\n').slice(0, 2000);
    canvas.append(h('pre', { class: 'tree-plain' }, lines.join('\n') + (text.split('\n').length > 2000 ? '\n…' : '')));
  }

  // ---- input ----
  function toggle(node: TreeNode, open?: boolean) {
    if (!node.children?.length) return;
    const k = pathKey(node);
    const want = open ?? !expanded.has(k);
    if (want) expanded.add(k);
    else expanded.delete(k);
    flatten();
  }
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (!root) return;
      e.preventDefault();
      setTop(top + (e.deltaMode === 1 ? e.deltaY * ROW_H : e.deltaY));
    },
    { passive: false },
  );
  new ResizeObserver(() => schedule()).observe(scroller);
  scroller.addEventListener('mousedown', (e) => {
    const rowEl = (e.target as HTMLElement).closest('.tree-row') as HTMLElement | null;
    if (!rowEl) return;
    active = Number(rowEl.dataset.at);
    const node = flat[active];
    if ((e.target as HTMLElement).closest('.tree-chev')) toggle(node);
    schedule();
    emit('rich:where', doc);
  });
  scroller.addEventListener('dblclick', (e) => {
    const rowEl = (e.target as HTMLElement).closest('.tree-row') as HTMLElement | null;
    if (!rowEl) return;
    const node = flat[Number(rowEl.dataset.at)];
    if ((e.target as HTMLElement).closest('.tree-key')) editKey(node);
    else if (node.children?.length && lang === 'json') toggle(node);
    else editValue(node);
  });
  scroller.addEventListener('contextmenu', (e) => {
    const rowEl = (e.target as HTMLElement).closest('.tree-row') as HTMLElement | null;
    if (!rowEl) return;
    e.preventDefault();
    e.stopPropagation();
    active = Number(rowEl.dataset.at);
    schedule();
    nodeMenu(flat[active], e.clientX, e.clientY);
  });
  scroller.addEventListener('keydown', (e) => {
    const node = flat[active];
    const mod = e.ctrlKey || e.metaKey;
    let handled = true;
    if (e.key === 'ArrowDown') go(active + 1);
    else if (e.key === 'ArrowUp') go(active - 1);
    else if (e.key === 'ArrowRight') node?.children?.length && !expanded.has(pathKey(node)) ? toggle(node, true) : go(active + 1);
    else if (e.key === 'ArrowLeft') {
      if (node?.children?.length && expanded.has(pathKey(node))) toggle(node, false);
      else if (node?.parent && node.parent !== root) go(flat.indexOf(node.parent));
    } else if (e.key === 'PageDown') go(active + Math.floor(viewH() / ROW_H) - 1);
    else if (e.key === 'PageUp') go(active - Math.floor(viewH() / ROW_H) + 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(flat.length - 1);
    else if (e.key === 'Enter' || e.key === 'F2') node && (node.children?.length ? toggle(node) : editValue(node));
    else if (mod && e.key.toLowerCase() === 'f') find();
    else if (mod && e.key.toLowerCase() === 'c') node && navigator.clipboard.writeText(node.children ? text.slice(node.from, node.to) : (node.value ?? '')).then(() => toast('Copied.'));
    else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) import('@codemirror/commands').then((m) => m.undo(doc.view));
    else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) import('@codemirror/commands').then((m) => m.redo(doc.view));
    else if (e.key === 'Delete' && node && !readOnly && lang === 'json') {
      removeNode(node);
      toast(`Removed ${node.parent?.type === 'array' ? 'item ' + node.key : '“' + node.key + '”'}. Ctrl+Z brings it back.`);
    }
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  function go(i: number) {
    active = Math.max(0, Math.min(i, flat.length - 1));
    const y = active * ROW_H;
    if (y < top) setTop(y);
    else if (y + ROW_H > top + viewH()) setTop(y + ROW_H - viewH());
    schedule();
    emit('rich:where', doc);
  }

  // ---- changes: always the smallest change to the text ----
  function change(from: number, to: number, insert: string) {
    if (readOnly) return toast('This is the reading view. Switch to the tree to edit.');
    doc.view.dispatch({ changes: { from, to, insert }, userEvent: 'input.tree' });
  }

  function inlineInput(node: TreeNode, initial: string, done: (v: string) => void, multi = false) {
    // The row of the value itself, or of its element when the element shows its short text on its own row.
    const holder = node.parent && textOnly(node.parent) ? node.parent : node;
    const rowEl = pool.find((p) => !p.hidden && flat[Number(p.dataset.at)] === holder);
    if (!rowEl) return;
    const input = (multi ? h('textarea', { class: 'tree-edit multi', spellcheck: 'false' }) : h('input', { class: 'tree-edit', spellcheck: 'false' })) as HTMLInputElement;
    input.value = initial;
    // What the box shows for the old value. A box cannot hold every character (a one-line box
    // drops line breaks, a larger one turns Windows line ends into plain ones), so leaving it
    // without typing is compared with this, never with the value itself: looking is not editing.
    const shown = input.value;
    rowEl.append(input);
    input.focus();
    input.select();
    let finished = false;
    const finish = (save: boolean) => {
      if (finished) return;
      finished = true;
      let v = input.value;
      input.remove();
      rowEl.dataset.key = '';
      schedule();
      if (!document.activeElement || document.activeElement === document.body) scroller.focus();
      if (!save || v === shown) return;
      // A value written with Windows line ends keeps them.
      if (initial.includes('\r\n') && !/(^|[^\r])\n/.test(initial)) v = v.replace(/\r?\n/g, '\r\n');
      if (v !== initial) done(v);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (!multi || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      }
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  }

  function editValue(node: TreeNode) {
    if (!node || readOnly) return;
    if (lang === 'json') {
      if (node.children) return;
      const long = (node.value ?? '').length > 120 || /[\r\n]/.test(node.value ?? '');
      inlineInput(node, node.value ?? '', (v) => change(node.from, node.to, jsonText(v, node.type === 'string')), long);
    } else if (node.type === 'text') {
      inlineInput(node, node.value ?? '', (v) => change(node.from, node.to, node.key === '#cdata' ? v.replace(/\]\]>/g, ']]]]><![CDATA[>') : escapeXml(v, false, text.slice(node.from, node.to))), (node.value ?? '').length > 120 || /[\r\n]/.test(node.value ?? ''));
    } else if (node.type === 'element') {
      const kids = node.children ?? [];
      if (kids.length === 1 && kids[0].type === 'text') editValue(kids[0]);
      else if (node.attrs?.length) editAttr(node, 0);
    }
  }

  function editKey(node: TreeNode) {
    if (lang !== 'json' || node.keyFrom === undefined || readOnly) return;
    inlineInput(node, node.key, (v) => change(node.keyFrom!, node.keyTo!, JSON.stringify(v)));
  }

  async function editAttr(node: TreeNode, k: number) {
    const a = node.attrs![k];
    const v = await promptDialog(`Attribute ${a.name}`, 'Value', a.value, 'Change');
    if (v !== null && v !== a.value) change(a.from, a.to, escapeXml(v, true, text.slice(a.from, a.to)));
  }

  function removeNode(node: TreeNode) {
    const p = node.parent;
    if (!p || p === root && lang !== 'json') return;
    const sibs = p.children!;
    const i = sibs.indexOf(node);
    if (sibs.length === 1) return change(p.from + 1, p.to - 1, '');
    if (i === sibs.length - 1) return change(sibs[i - 1].to, node.to, ''); // the comma before goes with it
    change(node.memberFrom ?? node.from, sibs[i + 1].memberFrom ?? sibs[i + 1].from, '');
  }

  function addInside(node: TreeNode) {
    if (lang !== 'json' || !node.children) return;
    const kids = node.children;
    const lineStart = text.lastIndexOf('\n', (kids[0]?.memberFrom ?? node.from) - 1) + 1;
    const indent = kids.length ? text.slice(lineStart, kids[0].memberFrom).replace(/\S.*$/, '') : (text.slice(text.lastIndexOf('\n', node.from - 1) + 1, node.from).match(/^\s*/)?.[0] ?? '') + '  ';
    const item = node.type === 'object' ? `"new key": ""` : '""';
    if (!kids.length) return change(node.from + 1, node.to - 1, `\n${indent}${item}\n${indent.slice(2)}`);
    const last = kids[kids.length - 1];
    const multiline = text.slice(node.from, node.to).includes('\n');
    change(last.to, last.to, `,${multiline ? '\n' + indent : ' '}${item}`);
    expanded.add(pathKey(node));
  }

  function nodeMenu(node: TreeNode, x: number, y: number) {
    const items: any[] = [];
    if (!readOnly) {
      if (lang === 'json') {
        if (!node.children) items.push({ label: 'Change the value', icon: 'pencil', run: () => editValue(node) });
        if (node.keyFrom !== undefined) items.push({ label: 'Rename the key', icon: 'pencil', run: () => editKey(node) });
        if (node.children) items.push({ label: node.type === 'object' ? 'Add a key inside' : 'Add an item inside', icon: 'plus', run: () => addInside(node) });
        items.push({ label: 'Remove', icon: 'trash', run: () => removeNode(node) });
      } else {
        if (node.type === 'text' || (node.children?.length === 1 && node.children[0].type === 'text')) items.push({ label: 'Change the text', icon: 'pencil', run: () => editValue(node) });
        (node.attrs ?? []).forEach((a, k) => items.push({ label: `Change ${a.name}`, icon: 'pencil', run: () => editAttr(node, k) }));
      }
      items.push('sep');
    }
    items.push(
      { label: 'Copy the path', icon: 'copy', run: () => navigator.clipboard.writeText(labelOf(node)).then(() => toast('Path copied: ' + labelOf(node))) },
      { label: node.children ? 'Copy this part' : 'Copy the value', icon: 'copy', run: () => navigator.clipboard.writeText(node.children ? text.slice(node.from, node.to) : (node.value ?? '')) },
      {
        label: 'Show in the source',
        icon: 'code',
        run: () =>
          import('../../app/commands').then(({ run }) => {
            run('view.mode', 'source');
            doc.view.dispatch({ selection: { anchor: node.from, head: node.to }, scrollIntoView: true });
          }),
      },
    );
    openMenu(x, y, items);
  }

  // ---- filter and folding ----
  let timer: ReturnType<typeof setTimeout> | null = null;
  filterInput.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      query = filterInput.value.trim();
      top = 0;
      active = 0;
      flatten();
    }, 150);
  });
  filterInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      filterInput.value = query = '';
      flatten();
      scroller.focus();
    }
    if (e.key === 'ArrowDown' || e.key === 'Enter') scroller.focus();
  });
  foldAll.addEventListener('click', () => {
    expanded.clear();
    flatten();
  });
  openAll.addEventListener('click', () => {
    if (nodes > 200000) return toast('This file has too many parts to unfold all at once. Unfold the parts you need.');
    const walk = (n: TreeNode) => {
      if (n.children?.length) {
        expanded.add(pathKey(n));
        n.children.forEach(walk);
      }
    };
    if (root) walk(root);
    flatten();
  });
  function find(): boolean {
    filterInput.focus();
    filterInput.select();
    return true;
  }

  parse();

  return {
    el,
    copy() {
      const node = flat[active];
      if (node) void navigator.clipboard.writeText(node.children ? text.slice(node.from, node.to) : (node.value ?? '')).then(() => toast('Copied.'));
    },
    refresh() {
      if (doc.view.state.doc.toString() === text) return;
      parse();
    },
    setReadOnly(ro) {
      readOnly = ro;
    },
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find,
    destroy() {
      cancelAnimationFrame(frame);
      vbar.destroy();
      offWay.forEach((f) => f());
    },
    // The parts that hold the row at the top, which have scrolled out of sight.
    where() {
      const node = flat[Math.floor((top + ROW_H / 2) / ROW_H)];
      if (!node) return [];
      const parts: { label: string; at: number }[] = [];
      for (let x = node.parent; x && x.parent; x = x.parent) parts.push({ label: x.parent.type === 'array' ? `[${x.key}]` : x.key, at: x.from });
      return parts.reverse();
    },
    here() {
      return flat[Math.floor((top + ROW_H / 2) / ROW_H)]?.from ?? null;
    },
    reveal(pos: number) {
      if (!root) return;
      // The deepest part holding the place; its parents are unfolded so it can be seen.
      let node: TreeNode = root;
      for (;;) {
        const inner = node.children?.find((c) => c.from <= pos && pos < Math.max(c.to, c.from + 1));
        if (!inner || textOnly(node)) break;
        node = inner;
      }
      for (let x = node.parent; x; x = x.parent) if (x.children) expanded.add(pathKey(x));
      if (query) {
        query = '';
        filterInput.value = '';
      }
      flatten();
      const i = flat.indexOf(node);
      if (i < 0) return;
      active = i;
      setTop(i * ROW_H - Math.min(viewH() / 3, 4 * ROW_H));
    },
  } as RichView;

  /** Where a place in the text is shown: the last row starting at or before it. */
  function wayFraction(pos: number): number | null {
    let lo = 0;
    let hi = flat.length - 1;
    let r = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (flat[m].from <= pos) {
        r = m;
        lo = m + 1;
      } else hi = m - 1;
    }
    return r < 0 ? null : r / Math.max(1, flat.length);
  }
}
