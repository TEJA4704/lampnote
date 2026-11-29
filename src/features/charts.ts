// Charts from a table or a CSV file.
//
// A chart made from a table stays linked to that exact table by name (see
// core/chartLink.ts). When the table changes, the chart follows. If the table
// is removed, the chart says so instead of drawing something else.

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { backend } from '../backend/api';
import { debounce, on } from '../app/bus';
import { register } from '../app/commands';
import { active, docs, type Doc } from '../app/docs';
import { index } from '../app/index';
import { workspace } from '../app/workspace';
import {
  CHART_LINK_LINE, TABLE_ID_LINE, chartLinkComment, linkedTableId, newTableId, parseChartLink, tableIdComment, tableIdsIn,
  type ChartKind, type ChartLink,
} from '../core/chartLink';
import { dirname, relative } from '../core/path';
import { trackRange, type TrackedRange } from '../editor/extras';
import { insertBlock } from '../editor/format';
import { focusTableAt, parseTable, tableToMatrix } from '../editor/tableWidget';
import { renderChart, renderMermaid } from '../render/blocks';
import { h } from '../ui/dom';
import { openModal, openPalette, toast } from '../ui/overlays';

export interface TableInfo {
  /** The table's name, if it has one (the comment line above it). */
  id: string | null;
  from: number;
  to: number;
  columns: string[];
  rows: string[][];
  line: number;
}

export function tablesIn(state: EditorState): TableInfo[] {
  const out: TableInfo[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'Table') return undefined;
      const first = state.doc.lineAt(node.from);
      const from = first.from;
      const to = state.doc.lineAt(node.to).to;
      const model = parseTable(state.sliceDoc(from, to));
      if (model) {
        const m = tableToMatrix(model);
        const above = first.number > 1 ? TABLE_ID_LINE.exec(state.doc.line(first.number - 1).text) : null;
        out.push({ id: above ? above[1] : null, from, to, columns: m[0], rows: m.slice(1), line: first.number });
      }
      return false;
    },
  });
  return out;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const head = text.split('\n')[0];
  const sep = (head.match(/\t/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0) ? '\t' : head.includes(';') && !head.includes(',') ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c)) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c)) rows.push(row);
  return rows;
}

/** A number, or null when the cell holds no number ("no measurement" is not zero). */
export function num(s: string): number | null {
  const clean = String(s ?? '').replace(/[,\s₹$€£%]/g, '');
  if (!clean || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(clean)) return null;
  const v = parseFloat(clean);
  return Number.isFinite(v) ? v : null;
}

interface Data {
  columns: string[];
  rows: string[][];
}

/** How many rows have no number in at least one of the chosen value columns. */
export function rowsWithoutNumber(t: Data, ys: string[]): number {
  const idx = ys.map((y) => t.columns.indexOf(y)).filter((i) => i >= 0);
  return t.rows.filter((r) => idx.some((i) => num(r[i] ?? '') === null)).length;
}

const q = (s: string) => `"${String(s ?? '').replace(/"/g, "'")}"`;

/** A round number at or beyond `v` (18 → 20, 1250 → 1500, -7 → -8), for an axis end. */
function niceBound(v: number): number {
  if (!v) return 0;
  const size = Math.abs(v);
  const unit = 10 ** Math.floor(Math.log10(size));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * unit >= size - 1e-9) ?? 10;
  return Math.sign(v) * Number((step * unit).toPrecision(12));
}

function mermaidChart(t: Data, l: ChartLink): string {
  const xi = t.columns.indexOf(l.x);
  const yi = l.y.map((y) => t.columns.indexOf(y));
  // Mermaid cannot draw a gap, so a row without a number is left out (or counted as zero if chosen).
  const rows = l.missing === 'zero' ? t.rows : t.rows.filter((r) => yi.every((i) => num(r[i] ?? '') !== null));
  const val = (r: string[], i: number) => num(r[i] ?? '') ?? 0;
  if (l.kind === 'pie') {
    return ['pie' + (l.title ? ` title ${l.title}` : ''), ...rows.map((r) => `  ${q(r[xi])} : ${val(r, yi[0])}`)].join('\n');
  }
  const lines = ['xychart-beta'];
  if (l.title) lines.push(`  title ${q(l.title)}`);
  lines.push(`  x-axis [${rows.map((r) => q(r[xi])).join(', ')}]`);
  // The value axis always includes zero. Left to itself the axis would start
  // at the smallest value, which makes the smallest bar look like nothing.
  const all = rows.flatMap((r) => yi.map((i) => val(r, i)));
  const range = all.length ? ` ${niceBound(Math.min(0, ...all))} --> ${niceBound(Math.max(0, ...all))}` : '';
  lines.push(`  y-axis ${q(l.y.join(', '))}${range === ' 0 --> 0' ? '' : range}`);
  for (const i of yi) lines.push(`  ${l.kind === 'bar' ? 'bar' : 'line'} [${rows.map((r) => val(r, i)).join(', ')}]`);
  return lines.join('\n');
}

function vegaChart(t: Data, l: ChartLink, csvRel: string | null): string {
  const xi = t.columns.indexOf(l.x);
  const xNumeric = l.kind === 'point' && t.rows.length > 0 && t.rows.every((r) => num(r[xi] ?? '') !== null);
  const values = t.rows.map((r) => {
    const o: Record<string, string | number | null> = {};
    t.columns.forEach((c, i) => {
      if (l.y.includes(c) || (c === l.x && xNumeric)) {
        const n = num(r[i] ?? '');
        o[c] = n === null && l.missing === 'zero' ? 0 : n; // null draws as a gap
      } else o[c] = r[i] ?? '';
    });
    return o;
  });
  const spec: any = { $schema: 'https://vega.github.io/schema/vega-lite/v6.json', data: csvRel ? { url: csvRel } : { values } };
  if (l.title) spec.title = l.title;
  if (l.kind === 'pie') {
    spec.mark = { type: 'arc', innerRadius: 50 };
    spec.encoding = { theta: { field: l.y[0], type: 'quantitative' }, color: { field: l.x, type: 'nominal', title: null } };
    spec.height = 260;
  } else {
    const xEnc = { field: l.x, type: xNumeric ? 'quantitative' : 'nominal', sort: null, title: null };
    const mark = l.kind === 'area' ? { type: 'area', line: true, opacity: 0.35 } : l.kind === 'line' ? { type: 'line', point: true } : l.kind;
    if (l.y.length === 1) {
      spec.mark = mark;
      spec.encoding = { x: xEnc, y: { field: l.y[0], type: 'quantitative', title: l.y[0] } };
    } else {
      spec.transform = [{ fold: l.y, as: ['series', 'value'] }];
      spec.mark = mark;
      spec.encoding = {
        x: xEnc,
        y: { field: 'value', type: 'quantitative', title: null },
        color: { field: 'series', type: 'nominal', title: null },
        ...(l.kind === 'bar' ? { xOffset: { field: 'series' } } : {}),
      };
    }
  }
  return JSON.stringify(spec, null, 2);
}

function buildBlock(t: Data, l: ChartLink, csvRel: string | null): string {
  return '```' + l.engine + '\n' + (l.engine === 'mermaid' ? mermaidChart(t, l) : vegaChart(t, l, csvRel)) + '\n```';
}

/** Give a table a name (a comment line above it) if it has none. Returns the name. */
function ensureTableId(view: EditorView, at: TrackedRange): string | null {
  const here = at.get();
  const t = tablesIn(view.state).find((x) => x.from === here.from);
  if (!t) return null;
  if (t.id) return t.id;
  const id = newTableId(tableIdsIn(view.state.doc.toString()));
  view.dispatch({ changes: { from: t.from, insert: tableIdComment(id) + '\n' }, userEvent: 'input.chart' });
  return id;
}

// ---------- the chart dialog ----------

interface Source extends Data {
  label: string;
  key: string;
  track?: TrackedRange;
  file?: string;
}

async function chartDialog(view?: EditorView) {
  const doc = active();
  if (!doc) return;
  const v = view ?? doc.view;
  const pos = v.state.selection.main.head;
  const tables = tablesIn(v.state);
  const sources: Source[] = tables.map((t, i) => ({
    label: `Table ${i + 1} (line ${t.line}): ${t.columns.join(', ').slice(0, 44)}`,
    key: 'table:' + i,
    columns: t.columns,
    rows: t.rows,
    track: trackRange(v, t.from, t.to),
  }));
  for (const f of [...index.assets].filter((a) => /\.(csv|tsv)$/i.test(a)).slice(0, 60)) {
    sources.push({ label: 'File: ' + (workspace.folder ? f.slice(workspace.folder.length + 1) : f), key: 'file:' + f, columns: [], rows: [], file: f });
  }
  if (!sources.length) return toast('Add a table to this document, or put a CSV file in the folder, then try again.');

  // Start with the table nearest above the cursor.
  let chosen = sources[0];
  tables.forEach((t, i) => {
    if (t.from <= pos) chosen = sources[i];
  });

  const release = () => sources.forEach((s) => s.track?.release());
  const m = openModal('Chart', { wide: true, onClose: release });
  m.body.style.display = 'grid';
  m.body.style.gridTemplateColumns = '300px minmax(0, 1fr)';
  m.body.style.gap = '20px';
  const form = h('div');
  const previewBox = h('div', { style: { minHeight: '320px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface)', borderRadius: '10px', padding: '16px', overflow: 'auto' } });
  m.body.append(form, previewBox);

  const state: ChartLink = { source: '', kind: 'bar', engine: 'mermaid', x: '', y: [], title: '', missing: 'omit' };

  const loadSource = async () => {
    if (chosen.file && !chosen.columns.length) {
      const f = await backend().readText(chosen.file);
      const rows = parseCsv(f.text);
      chosen.columns = rows[0] ?? [];
      chosen.rows = rows.slice(1);
    }
    const numeric = chosen.columns.filter((_c, i) => chosen.rows.length && chosen.rows.filter((r) => num(r[i] ?? '') !== null).length >= chosen.rows.length * 0.6);
    state.x = chosen.columns.find((c) => !numeric.includes(c)) ?? chosen.columns[0] ?? '';
    state.y = numeric.filter((c) => c !== state.x).slice(0, 1);
    if (!state.y.length && chosen.columns[1]) state.y = [chosen.columns[1]];
  };
  const csvRel = () => (chosen.file && doc.path ? relative(dirname(doc.path), chosen.file) : null);

  const renderForm = () => {
    form.textContent = '';
    const sel = (label: string, value: string, options: [string, string][], onChange: (val: string) => void) => {
      const s = h('select', { class: 'field', 'aria-label': label });
      for (const [val, text] of options) s.append(h('option', { value: val, selected: val === value }, text));
      s.onchange = () => onChange(s.value);
      form.append(h('div', { style: { margin: '0 0 10px' } }, h('div', { style: { color: 'var(--muted)', marginBottom: '4px' } }, label), s));
    };
    sel('Data', chosen.key, sources.map((s) => [s.key, s.label]), async (val) => {
      chosen = sources.find((s) => s.key === val)!;
      await loadSource();
      renderForm();
      draw();
    });
    sel('Chart type', state.kind, [['bar', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['point', 'Dots'], ['pie', 'Pie']], (val) => {
      state.kind = val as ChartKind;
      if ((val === 'area' || val === 'point') && state.engine === 'mermaid') state.engine = 'vega-lite';
      renderForm();
      draw();
    });
    sel('Labels (across)', state.x, chosen.columns.map((c) => [c, c]), (val) => {
      state.x = val;
      renderForm();
      draw();
    });
    const yBox = h('div', { style: { margin: '0 0 10px' } }, h('div', { style: { color: 'var(--muted)', marginBottom: '4px' } }, 'Values (up)'));
    for (const c of chosen.columns.filter((c2) => c2 !== state.x)) {
      const cb = h('input', { type: 'checkbox', checked: state.y.includes(c) });
      cb.onchange = () => {
        state.y = cb.checked ? [...state.y, c] : state.y.filter((y) => y !== c);
        renderForm();
        draw();
      };
      yBox.append(h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '2px 0' } }, cb, c));
    }
    form.append(yBox);
    const gaps = rowsWithoutNumber(chosen, state.y);
    if (gaps) {
      sel(
        `${gaps} row${gaps === 1 ? ' has' : 's have'} no number`,
        state.missing ?? 'omit',
        [
          ['omit', state.engine === 'mermaid' ? 'Leave those rows out' : 'Show a gap'],
          ['zero', 'Count them as zero'],
        ],
        (val) => {
          state.missing = val as 'omit' | 'zero';
          draw();
        },
      );
    }
    const title = h('input', { class: 'field', type: 'text', placeholder: 'Title (optional)', value: state.title, 'aria-label': 'Title' });
    title.oninput = debounce(() => {
      state.title = title.value;
      draw();
    }, 300);
    title.addEventListener('keydown', (e) => e.stopPropagation());
    form.append(h('div', { style: { margin: '0 0 10px' } }, title));
    sel(
      'Kind of chart block',
      state.engine,
      [
        ['mermaid', 'Simple (Mermaid: plain text, also draws on GitHub)'],
        ['vega-lite', 'Rich (Vega-Lite: more chart types and tooltips)'],
      ],
      (val) => {
        state.engine = val as ChartLink['engine'];
        if (val === 'mermaid' && (state.kind === 'area' || state.kind === 'point')) state.kind = 'line';
        renderForm();
        draw();
      },
    );
    form.append(
      h(
        'p',
        { style: { color: 'var(--faint)', fontSize: '12px', lineHeight: '1.5' } },
        chosen.file
          ? state.engine === 'vega-lite'
            ? 'The chart reads the CSV file each time it is drawn.'
            : 'A simple chart copies the numbers from the file once. Choose "Rich" to keep reading the file.'
          : 'The chart stays linked to this exact table. When the table changes, the chart follows; it never switches to another table.',
      ),
    );
  };

  const draw = async () => {
    previewBox.textContent = '';
    if (!state.x || !state.y.length) {
      previewBox.append(h('span', { style: { color: 'var(--faint)' } }, 'Pick at least one value column.'));
      return;
    }
    const inner = h('div', { style: { width: '100%' } });
    previewBox.append(inner);
    if (state.engine === 'mermaid') {
      const r = await renderMermaid(mermaidChart(chosen, state));
      if ('svg' in r) inner.innerHTML = r.svg;
      else inner.append(h('div', { class: 'render-error' }, r.error));
    } else {
      const err = await renderChart(inner, vegaChart(chosen, state, null), doc.path);
      if (err) inner.append(h('div', { class: 'render-error' }, err));
    }
  };

  await loadSource();
  renderForm();
  draw();
  m.foot.append(
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
    h(
      'button',
      {
        class: 'btn primary',
        onclick: () => {
          if (!state.x || !state.y.length) return;
          if (!docs.includes(doc)) return toast('That document was closed.');
          if (chosen.file) {
            const block = buildBlock(chosen, { ...state, source: 'file' }, state.engine === 'vega-lite' ? csvRel() : null);
            m.close();
            insertBlock(v, block);
            return;
          }
          // The table may have moved or changed while this dialog was open: look again.
          const here = chosen.track!.get();
          const now = tablesIn(v.state).find((t) => t.from === here.from);
          if (!now || now.columns.join('\u0000') !== chosen.columns.join('\u0000')) {
            return toast('The table changed while this dialog was open. Close it and open the chart dialog again.');
          }
          const id = ensureTableId(v, chosen.track!);
          if (!id) return toast('The table could not be found any more.');
          const link: ChartLink = { ...state, source: 'table:' + id };
          const end = chosen.track!.get().to;
          const text = chartLinkComment(link) + '\n' + buildBlock(now, link, null);
          m.close();
          v.dispatch({ changes: { from: end, insert: '\n\n' + text }, selection: { anchor: end }, scrollIntoView: true, userEvent: 'input.insert' });
          v.focus();
        },
      },
      'Insert chart',
    ),
  );
}

// ---------- keeping linked charts in step ----------

const CHART_BLOCK = /^([ \t]*<!--\s*(?:lampnote|patram):chart\s+\{.*\}\s*-->)[ \t]*\n(```|~~~)(mermaid|vega-lite)\n([\s\S]*?)\n\2[ \t]*$/gm;

/** Redraw each linked chart from its own table. Returns how many charts changed. */
export function syncCharts(view: EditorView): number {
  const text = view.state.doc.toString();
  if (!text.includes('lampnote:chart') && !text.includes('patram:chart')) return 0;
  const tables = tablesIn(view.state);
  const changes: { from: number; to: number; insert: string }[] = [];
  CHART_BLOCK.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CHART_BLOCK.exec(text))) {
    const link = parseChartLink(m[1]);
    const id = link && linkedTableId(link);
    if (!link || !id) continue; // not linked to a named table: leave it exactly as it is
    const t = tables.find((x) => x.id === id);
    if (!t) continue; // the table is gone: the chart keeps its last numbers and says so
    if (!t.columns.includes(link.x) || !link.y.every((y) => t.columns.includes(y))) continue;
    // The chart block starts on the line after the link comment.
    const start = m.index + m[0].indexOf('\n', m[1].length) + 1;
    const have = text.slice(start, m.index + m[0].length).replace(/[ \t]+$/, '');
    const want = buildBlock(t, link, null);
    if (want !== have) changes.push({ from: start, to: start + have.length, insert: want });
  }
  if (changes.length) view.dispatch({ changes, userEvent: 'input.chart' });
  return changes.length;
}

function gotoTable(p: { view: EditorView; id: string }) {
  const t = tablesIn(p.view.state).find((x) => x.id === p.id);
  if (!t) return toast('The table this chart was made from is no longer in the document.');
  p.view.dispatch({ effects: EditorView.scrollIntoView(t.from, { y: 'center' }) });
  setTimeout(() => focusTableAt(p.view, t.from), 60);
}

function relink(p: { view: EditorView; pos: number }) {
  const view = p.view;
  const line = view.state.doc.lineAt(Math.min(p.pos, view.state.doc.length));
  const link = parseChartLink(line.text);
  if (!link) return;
  const tables = tablesIn(view.state);
  if (!tables.length) return toast('There is no table in this document to link the chart to.');
  const comment = trackRange(view, line.from, line.to);
  const tracks = tables.map((t) => trackRange(view, t.from, t.to));
  const done = () => [comment, ...tracks].forEach((t) => t.release());
  openPalette({
    placeholder: 'Which table should this chart draw?',
    keepOrder: true,
    items: tables.map((t, i) => ({
      label: `Table ${i + 1} (line ${t.line}): ${t.columns.join(', ')}`,
      hint: `${t.rows.length} row${t.rows.length === 1 ? '' : 's'}`,
      icon: 'table',
      run: () => {
        if (!t.columns.includes(link.x) || !link.y.every((y) => t.columns.includes(y))) {
          done();
          return toast(`That table has no column "${[link.x, ...link.y].find((c) => !t.columns.includes(c))}". Make a new chart from it instead.`);
        }
        const id = ensureTableId(view, tracks[i]);
        if (!id) return done();
        const c = comment.get();
        view.dispatch({ changes: { from: c.from, to: c.to, insert: chartLinkComment({ ...link, source: 'table:' + id }) }, userEvent: 'input.chart' });
        done();
        syncCharts(view);
        toast('Chart linked to that table.');
      },
    })),
  });
}

export function registerCharts() {
  on('command', (id: string, view?: EditorView) => id === 'chart.insert' && chartDialog(view));
  on('chart:goto', gotoTable);
  on('chart:relink', relink);
  const sync = debounce((doc: Doc) => docs.includes(doc) && syncCharts(doc.view), 500);
  on('doc:changed', (doc: Doc, userEdit: boolean) => userEdit && sync(doc));
  register({ id: 'chart.insert', title: 'Chart from a table or CSV file', group: 'Insert', run: () => chartDialog(), when: () => !!active() });
}

export { CHART_LINK_LINE };
