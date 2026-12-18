// The table view: rows and columns, calm to read, smooth at any size.
//
// Only the rows and columns on screen are drawn. The view keeps its own scroll position (a
// table of ten million rows is far taller than a page may be), and the strip on the right is
// both the scroll bar and a map: where you are, and where the unsaved changes are.
//
// Every change goes through the row source (tableSource.ts), which turns it into the smallest
// change to the file.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { clear, h, icon } from '../../ui/dom';
import { openMenu, toast } from '../../ui/overlays';
import { isLarge } from '../large';
import type { RichView } from '../host';
import type { ColumnType } from '../csv';
import { LargeTableSource, TextTableSource, type GridRow, type RowSource } from './tableSource';
import { mapStrip, type MapMark } from './mapStrip';
import { valueBar, type BarValue } from './valueBar';
import { wayMarks } from '../places';

const ROW_H = 30;
const HEAD_H = 34;
const MIN_W = 64;
const MAX_W = 420;

const TYPE_ICON: Record<ColumnType, string> = { number: 'hash', date: 'clock', bool: 'check', text: 'type', empty: 'minus' };

export function createTableView(doc: Doc): RichView {
  const source: RowSource = isLarge(doc) ? new LargeTableSource(doc, doc.kind.id === 'jsonl' ? 'jsonl' : 'csv') : new TextTableSource(doc, doc.kind.id === 'jsonl' ? 'jsonl' : 'csv');
  let readOnly = false;

  // ---- layout ----
  const filterInput = h('input', { class: 'tv-filter', type: 'search', placeholder: 'Show only rows with…', 'aria-label': 'Show only rows containing this text', spellcheck: 'false' }) as HTMLInputElement;
  const columnPick = h('select', { class: 'tv-pick', 'aria-label': 'Which column to look in', title: 'Which column to look in' }) as HTMLSelectElement;
  const caseBtn = h('button', { class: 'tv-case', title: 'Match capital and small letters exactly', 'aria-pressed': 'false' }, 'Aa');
  const clearBtn = h('button', { class: 'icon-btn tv-clear', title: 'Show all rows, in the file’s order', 'aria-label': 'Show all rows' }, icon('x', 14));
  const statusText = h('span', { class: 'tv-status' });
  const busyBar = h('div', { class: 'tv-busy' }, h('div', { class: 'tv-busy-fill' }));
  const busyLabel = h('span', { class: 'tv-busy-label' });
  const stopBtn = h('button', { class: 'btn small tv-stop', title: 'Stop' }, 'Stop');
  const addBtn = h('button', { class: 'btn small', title: 'A new row at the end of what is shown' }, icon('plus', 13), 'Row');
  const toolbar = h(
    'div',
    { class: 'tv-bar' },
    h('div', { class: 'tv-find' }, icon('filter', 14), filterInput, columnPick, caseBtn, clearBtn),
    h('span', { class: 'grow' }),
    busyLabel,
    stopBtn,
    statusText,
    addBtn,
  );
  const canvas = h('div', { class: 'tv-canvas' });
  const scroller = h('div', { class: 'tv-scroller', tabindex: '0', role: 'grid', 'aria-label': 'Table' }, canvas);
  const map = mapStrip({
    onSeek: (fraction) => {
      setTop(fraction * maxTop());
    },
    label: (fraction) => `Row ${(Math.floor(fraction * Math.max(0, source.count() - 1)) + 1).toLocaleString()}`,
  });
  const body = h('div', { class: 'tv-body' }, scroller, map.el);
  const bar = valueBar({ back: () => scroller.focus(), jump: { hint: 'Row number…', go: (text) => jumpToRow(text) } });
  const el = h('div', { class: 'tv' }, toolbar, busyBar, bar.el, body);

  // ---- state ----
  let top = 0; // pixels scrolled from the first data row
  let widths: number[] = [];
  let lefts: number[] = [];
  let numW = 56;
  let active = { at: 0, col: 0 };
  let editor: HTMLElement | null = null;
  let editing: { at: number; col: number; key: string } | null = null;
  let frame = 0;
  let caseSensitive = false;
  let sortState: { col: number; desc: boolean } | null = null;
  const pool: HTMLElement[] = [];

  const viewH = () => Math.max(0, scroller.clientHeight - HEAD_H);
  const visible = () => Math.ceil(viewH() / ROW_H) + 1;
  const maxTop = () => Math.max(0, source.count() * ROW_H - viewH() + ROW_H / 2);

  /**
   * The row-number column's width for a table of `count` rows, from the number as it is shown
   * (10,145,043: eight digits and two separators). A very large file is still being counted when it
   * opens, so the column widens as the count grows (draw()), never cutting a number short.
   */
  function numWidth(count: number): number {
    const shown = (count + 1).toLocaleString();
    const digits = shown.replace(/\D/g, '').length;
    return Math.max(48, 18 + 8 * digits + 4 * (shown.length - digits));
  }
  function widenNumbers(count: number) {
    const need = numWidth(count);
    if (need <= numW) return;
    const d = need - numW;
    numW = need;
    lefts = lefts.map((x) => x + d);
    canvas.style.width = (parseFloat(canvas.style.width) || 0) + d + 'px';
  }

  function measure() {
    const cols = source.columns();
    const types = source.types();
    const sample = source.rowsAt(0, 200).filter((r): r is GridRow => !!r);
    // Measured with the cells' own font, padding and digits, so nothing is cut short by guesswork.
    // Before the table is on screen nothing can be measured: a rough guess now, the real
    // measure at the first drawing.
    blind = !el.isConnected || !el.offsetWidth;
    const probe = h('span', { class: 'tv-measure' }) as HTMLElement;
    canvas.append(probe);
    const widthOf = (text: string, cls: string) => {
      if (blind) return Math.ceil(text.length * 8.2) + 22;
      probe.className = 'tv-measure ' + cls;
      probe.textContent = text;
      return probe.offsetWidth;
    };
    const old = widths;
    widths = cols.map((name, c) => {
      if (old[c] && userSized.has(c)) return old[c];
      const cls = types[c] === 'number' ? 'tv-c num' : `tv-c ${types[c]}`;
      const longest = sample
        .map((r) => (r.cells[c] ?? '').slice(0, 80))
        .sort((a, b) => b.length - a.length)
        .slice(0, 4);
      let w = widthOf(name, 'tv-h') + 26;
      for (const s of longest) w = Math.max(w, widthOf(s, cls) + 6);
      if (types[c] === 'number' || types[c] === 'date') w = Math.min(w, 280);
      return Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));
    });
    probe.remove();
    numW = numWidth(source.count());
    lefts = [];
    let x = numW;
    for (const w of widths) {
      lefts.push(x);
      x += w;
    }
    canvas.style.width = x + 'px';
  }
  const userSized = new Set<number>();
  let blind = false;

  function columnOptions() {
    const cols = source.columns();
    const keep = columnPick.value;
    clear(columnPick);
    columnPick.append(h('option', { value: '-1' }, 'in any column'), ...cols.map((c, i) => h('option', { value: String(i) }, 'in ' + c)));
    columnPick.value = keep && Number(keep) < cols.length ? keep : '-1';
  }

  // ---- drawing ----
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = 0;
    if (!el.isConnected) return;
    if (blind) measure();
    const count = source.count();
    widenNumbers(count);
    top = Math.max(0, Math.min(top, maxTop()));
    const first = Math.floor(top / ROW_H);
    const offset = top - first * ROW_H;
    const n = Math.min(visible(), Math.max(0, count - first));
    source.ensure(Math.max(0, first - 40), n + 80);
    const rows = source.rowsAt(first, n);
    const cols = source.columns();
    const types = source.types();
    const left = scroller.scrollLeft;
    const right = left + scroller.clientWidth;
    let c0 = 0;
    while (c0 < cols.length && lefts[c0] + widths[c0] < left + numW) c0++;
    let c1 = c0;
    while (c1 < cols.length && lefts[c1] < right) c1++;

    // The header: column names, their kinds, and the order shown.
    const head = headEl();
    clear(head);
    head.style.width = canvas.style.width;
    head.append(
      h(
        'div',
        {
          class: 'tv-num tv-corner',
          style: { width: numW + 'px' },
          title: source.canSetHeader() ? 'Row numbers. Click to say whether the first row holds the column names.' : 'Row numbers',
          onclick: (e: MouseEvent) => cornerMenu(e),
        },
        '#',
      ),
    );
    for (let c = c0; c < c1; c++) {
      const sorted = sortState?.col === c;
      const cell = h(
        'div',
        {
          class: 'tv-h' + (types[c] === 'number' ? ' num' : '') + (sorted ? ' sorted' : '') + (c === active.col ? ' on' : ''),
          style: { left: lefts[c] + 'px', width: widths[c] + 'px' },
          title: `${cols[c]}: click for sorting, filtering and a summary`,
          onclick: (e: MouseEvent) => columnMenu(c, e),
        },
        icon(TYPE_ICON[types[c] ?? 'text'], 12),
        h('span', { class: 'tv-hname' }, cols[c]),
        sorted ? icon(sortState!.desc ? 'arrowDown' : 'arrowUp', 12) : null,
        h('span', { class: 'tv-resize', onmousedown: (e: MouseEvent) => startResize(c, e) }),
      );
      head.append(cell);
    }

    // The rows: the same few elements reused as the table scrolls.
    while (pool.length < n) {
      const row = h('div', { class: 'tv-row', role: 'row' });
      canvas.append(row);
      pool.push(row);
    }
    for (let i = 0; i < pool.length; i++) {
      const rowEl = pool[i];
      if (i >= n) {
        rowEl.hidden = true;
        continue;
      }
      rowEl.hidden = false;
      const at = first + i;
      const r = rows[i];
      const y = HEAD_H + i * ROW_H - offset;
      rowEl.style.transform = `translateY(${y}px)`;
      rowEl.style.width = canvas.style.width;
      const key = r ? `${r.key}|${r.state}|${c0}-${c1}|${numW}|${at === active.at ? active.col : -1}|${r.cells.join('\u0001').length}|${r.cells.slice(c0, c1).join('\u0001')}` : `wait${at}|${c0}-${c1}|${numW}`;
      rowEl.className = 'tv-row' + (at % 2 ? ' odd' : '') + (r ? ' ' + r.state : ' waiting') + (at === active.at ? ' here' : '');
      if (rowEl.dataset.key === key) continue;
      rowEl.dataset.key = key;
      rowEl.dataset.at = String(at);
      clear(rowEl);
      const num = r?.fileRow !== null && r?.fileRow !== undefined ? r.fileRow + (source.hasHeader() && source.kind === 'csv' ? 0 : 1) : null;
      rowEl.append(
        h(
          'div',
          { class: 'tv-num', style: { width: numW + 'px' }, title: r?.state === 'new' ? 'A new row: written when you save' : r?.state === 'deleted' ? 'Removed when you save. Click to keep it.' : 'Row of the file' },
          r?.state === 'new' ? '+' : num !== null ? num.toLocaleString() : '',
        ),
      );
      if (!r) {
        rowEl.append(h('div', { class: 'tv-c waiting', style: { left: (lefts[c0] ?? numW) + 'px', width: '200px' } }, '…'));
        continue;
      }
      for (let c = c0; c < c1; c++) {
        const v = r.cells[c] ?? '';
        const t = types[c];
        const cls = 'tv-c' + (t === 'number' ? ' num' : t === 'date' ? ' date' : t === 'bool' ? ' bool' : '') + (!v ? ' empty' : '') + (at === active.at && c === active.col ? ' active' : '') + (r.cut[c] || v.length > 300 || v.includes('\n') ? ' more' : '');
        rowEl.append(h('div', { class: cls, style: { left: lefts[c] + 'px', width: widths[c] + 'px' }, 'data-col': String(c) }, v.length > 300 ? v.slice(0, 300) : v.replace(/\s*\n\s*/g, ' ⏎ ')));
      }
    }
    // Map: where you are, and the marks.
    const total = Math.max(1, count * ROW_H);
    const way = wayMarks(doc, (p) => {
      const r = source.rowOfPlace(p);
      return r === null ? null : r / Math.max(1, count);
    }, `${count}:${source.viewActive()}`);
    map.update(top / total, Math.min(1, viewH() / total), way.length ? [...(source.marks() as MapMark[]), ...way] : (source.marks() as MapMark[]));
    paintStatus();
    paintBar();
    if (editor) placeEditor();
  }

  let headNode: HTMLElement | null = null;
  function headEl(): HTMLElement {
    if (!headNode) {
      headNode = h('div', { class: 'tv-head', role: 'row' });
      canvas.prepend(headNode);
    }
    return headNode;
  }

  function paintStatus() {
    const s = source.status();
    statusText.textContent = s.text;
    busyBar.classList.toggle('on', !!s.busy);
    (busyBar.firstChild as HTMLElement).style.width = `${Math.round((s.busy?.fraction ?? 0) * 100)}%`;
    busyLabel.textContent = s.busy?.label ?? '';
    stopBtn.hidden = !s.busy || !source.large || /^Reading/.test(s.busy.label);
    clearBtn.hidden = !source.viewActive() && !filterInput.value;
    addBtn.hidden = readOnly;
  }

  // ---- scrolling ----
  function setTop(px: number) {
    top = Math.max(0, Math.min(px, maxTop()));
    schedule();
  }
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey) return; // zoom
      const dy = e.deltaMode === 1 ? e.deltaY * ROW_H : e.deltaMode === 2 ? e.deltaY * viewH() : e.deltaY;
      if (Math.abs(dy) < Math.abs(e.deltaX) && !e.shiftKey) return; // sideways: the browser scrolls it
      if (e.shiftKey) return;
      e.preventDefault();
      setTop(top + dy);
    },
    { passive: false },
  );
  scroller.addEventListener('scroll', schedule);
  new ResizeObserver(() => schedule()).observe(scroller);

  // ---- the active cell, and the keyboard ----
  function reveal() {
    const y = active.at * ROW_H;
    if (y < top) setTop(y);
    else if (y + ROW_H > top + viewH()) setTop(y + ROW_H - viewH());
    const x = lefts[active.col] ?? 0;
    const w = widths[active.col] ?? 0;
    if (x < scroller.scrollLeft + numW) scroller.scrollLeft = x - numW;
    else if (x + w > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = x + w - scroller.clientWidth;
    schedule();
    emit('rich:where', doc);
  }
  function move(at: number, col: number) {
    active = { at: Math.max(0, Math.min(at, source.count() - 1)), col: Math.max(0, Math.min(col, source.columns().length - 1)) };
    reveal();
  }

  scroller.addEventListener('mousedown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.tv-head') || t.closest('.tv-edit')) return;
    const rowEl = t.closest('.tv-row') as HTMLElement | null;
    if (!rowEl) return;
    const at = Number(rowEl.dataset.at);
    if (t.closest('.tv-num')) {
      e.preventDefault();
      rowMenu(at, e);
      return;
    }
    const cell = t.closest('.tv-c') as HTMLElement | null;
    if (!cell?.dataset.col) return;
    const col = Number(cell.dataset.col);
    const again = active.at === at && active.col === col;
    active = { at, col };
    schedule();
    emit('rich:where', doc);
    if (again && cell.classList.contains('more')) showCard(at, col);
  });
  scroller.addEventListener('dblclick', (e) => {
    const cell = (e.target as HTMLElement).closest('.tv-c') as HTMLElement | null;
    if (!cell?.dataset.col) return;
    startEdit();
  });
  scroller.addEventListener('contextmenu', (e) => {
    const rowEl = (e.target as HTMLElement).closest('.tv-row') as HTMLElement | null;
    if (!rowEl) return;
    e.preventDefault();
    e.stopPropagation();
    const cell = (e.target as HTMLElement).closest('.tv-c') as HTMLElement | null;
    if (cell?.dataset.col) active = { at: Number(rowEl.dataset.at), col: Number(cell.dataset.col) };
    schedule();
    rowMenu(Number(rowEl.dataset.at), e);
  });

  scroller.addEventListener('keydown', (e) => {
    if (editor) return;
    const page = Math.max(1, Math.floor(viewH() / ROW_H) - 1);
    const k = e.key;
    // AltGr (the key that types @, € or { on many keyboards) reports Ctrl and Alt held; it is typing, not a shortcut.
    const altGr = !!e.getModifierState?.('AltGraph');
    const mod = (e.ctrlKey || e.metaKey) && !altGr;
    let handled = true;
    if (k === 'ArrowDown') move(active.at + 1, active.col);
    else if (k === 'ArrowUp') move(active.at - 1, active.col);
    else if (k === 'ArrowRight' || (k === 'Tab' && !e.shiftKey)) move(active.at, active.col + 1);
    else if (k === 'ArrowLeft' || (k === 'Tab' && e.shiftKey)) move(active.at, active.col - 1);
    else if (k === 'PageDown') move(active.at + page, active.col);
    else if (k === 'PageUp') move(active.at - page, active.col);
    else if (k === 'Home') mod ? move(0, 0) : move(active.at, 0);
    else if (k === 'End') mod ? move(source.count() - 1, active.col) : move(active.at, source.columns().length - 1);
    else if (k === 'Enter' || k === 'F2') startEdit();
    else if (k === ' ' && !mod) showCard(active.at, active.col);
    else if (mod && k.toLowerCase() === 'c') copyCell();
    else if (mod && k.toLowerCase() === 'v') pasteCell();
    else if (mod && k.toLowerCase() === 'f') find();
    else if (mod && k.toLowerCase() === 'z' && !e.shiftKey) source.undo() || toast('Nothing to undo.');
    else if (mod && (k.toLowerCase() === 'y' || (k.toLowerCase() === 'z' && e.shiftKey))) source.redo();
    else if (k === 'Delete' && !readOnly) setValue(active.at, active.col, '');
    else if (k.length === 1 && !mod && (!e.altKey || altGr) && !readOnly) startEdit(k);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  function current(at: number): GridRow | null {
    return source.rowsAt(at, 1)[0] ?? null;
  }

  async function copyCell() {
    const v = await source.fullCell(active.at, active.col).catch(() => current(active.at)?.cells[active.col] ?? '');
    await navigator.clipboard.writeText(v);
    toast('Cell copied.');
  }
  async function pasteCell() {
    if (readOnly) return;
    const text = await navigator.clipboard.readText().catch(() => '');
    setValue(active.at, active.col, text.replace(/\r?\n$/, ''));
  }

  async function setValue(at: number, col: number, value: string) {
    const r = current(at);
    if (!r) return;
    if (r.damaged) return toast('This row holds bytes that are not text (or is too long to edit here), so it is left as it is.');
    if (r.state === 'deleted') return toast('This row is marked to be removed. Click its number to keep it, then edit it.');
    try {
      await source.setCell(at, col, value);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
    schedule();
  }

  /**
   * A cell remembered by itself, for a box that stores its text later (the box in the cell, the
   * value bar): its place, and what its row holds. Another program may add or remove rows above
   * it while the box is open, and "row 7" is then a different row; `store` finds the row again
   * by what it held, or leaves the cell alone and says so.
   */
  function cellRef(at0: number, col: number, r: GridRow) {
    const rowWas = r.cells.join('\u0001');
    const sameRow = (at: number) => {
      const now = current(at);
      return !!now && now.cells.join('\u0001') === rowWas;
    };
    const ref = {
      at: at0,
      col,
      key: r.key,
      /** Where the row is now: where it was, or the one row near it that holds the same cells. */
      find(): number | null {
        if (current(ref.at)?.key === ref.key && sameRow(ref.at)) return ref.at;
        const hits: number[] = [];
        for (let at = Math.max(0, ref.at - 200); at < Math.min(source.count(), ref.at + 200) && hits.length < 2; at++) if (sameRow(at)) hits.push(at);
        return hits.length === 1 ? hits[0] : null;
      },
      store(v: string) {
        const at = ref.find();
        if (at !== null) {
          setValue(at, ref.col, v);
          ref.at = at;
        } else {
          navigator.clipboard?.writeText(v).catch(() => {});
          toast('The rows changed while you were typing (another program rewrote the file), so that cell was left as it was. What you typed is on the clipboard.', undefined, 9000);
        }
      },
    };
    return ref;
  }

  // ---- the value bar: all of the cell in hand, and where it is ----
  let barSig = '';
  function paintBar() {
    const r = current(active.at);
    const cols = source.columns();
    if (!r || !cols.length) {
      if (barSig !== 'none') bar.show(null);
      barSig = 'none';
      return;
    }
    const col = Math.min(active.col, cols.length - 1);
    const shown = r.cells[col] ?? '';
    const sig = `${active.at}:${col}:${r.key}:${r.state}:${readOnly}:${shown.length}:${shown.slice(0, 200)}:${cols[col]}`;
    if (sig === barSig) return;
    barSig = sig;
    const num = r.state === 'new' ? 'New row' : `Row ${((r.fileRow ?? 0) + (source.hasHeader() && source.kind === 'csv' ? 0 : 1)).toLocaleString()}`;
    const ref = cellRef(active.at, col, r);
    const canEdit = !readOnly && !r.damaged && r.state !== 'deleted';
    const make = (value: string, raw?: string): BarValue => ({
      where: `${num} · ${cols[col]}`,
      value,
      raw,
      commit: canEdit ? (v) => ref.store(v) : undefined,
      hint: readOnly ? 'This is the reading view. Switch to the table to change it.' : r.damaged ? 'This row holds bytes that are not text, so it is left as it is.' : r.state === 'deleted' ? 'This row is marked to be removed.' : undefined,
      open: () => showCard(ref.at, ref.col, canEdit),
    });
    bar.show(make(shown));
    // The whole value (a long cell is cut short in the table) and the cell as the file has it written.
    Promise.all([r.cut[col] ? source.fullCell(active.at, col).catch(() => shown) : shown, source.rawCell(active.at, col).catch(() => null)]).then(([full, raw]) => {
      if (barSig !== sig) return;
      if (full !== shown || (raw !== null && raw !== full)) bar.show(make(full, raw ?? undefined));
    });
  }
  function jumpToRow(text: string) {
    const n = parseInt(text.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(n) || n < 1) return toast('Type the number of a row, as shown at the left of the table.');
    if (source.viewActive()) return toast('Rows are filtered or sorted now. Show all rows first, then go to a row by its number.');
    move(n - 1, active.col);
  }

  // ---- editing a cell ----
  function startEdit(first?: string) {
    if (readOnly) return toast('This is the reading view. Switch to the table to edit.');
    const r = current(active.at);
    if (!r) return;
    if (r.damaged) return toast('This row holds bytes that are not text (or is too long to edit here), so it is left as it is.');
    const value = r.cells[active.col] ?? '';
    if (r.cut[active.col] || value.includes('\n') || value.length > 200) return showCard(active.at, active.col, true);
    const input = h('input', { class: 'tv-edit', spellcheck: 'false', value: first ?? value }) as HTMLInputElement;
    // The cell being typed in is remembered by itself. A click on another cell moves the active
    // cell before this box loses the keyboard; the typing must still go where it was typed.
    // …and by what its row holds: another program may add or remove rows above it while the box
    // is open, and "row 7" is then a different row.
    const cell = cellRef(active.at, active.col, r);
    editing = cell;
    editor = input;
    canvas.append(input);
    placeEditor();
    input.focus();
    if (first === undefined) input.select();
    // What the box shows for the old value (a box drops characters it cannot hold): leaving
    // without typing must never count as a change.
    const shown = first === undefined ? input.value : null;
    const done = (save: boolean, then?: () => void) => {
      if (editor !== input) return;
      const v = input.value;
      // Cleared first: taking the box away makes it lose the keyboard, which calls this again.
      editor = null;
      editing = null;
      input.remove();
      if (save && v !== shown && v !== value) cell.store(v);
      if (then) {
        scroller.focus();
        then();
      } else if (!document.activeElement || document.activeElement === document.body) scroller.focus();
      schedule();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        done(true, () => move(cell.at + 1, cell.col));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        done(false, () => move(cell.at, cell.col));
      } else if (e.key === 'Tab') {
        e.preventDefault();
        done(true, () => move(cell.at, cell.col + (e.shiftKey ? -1 : 1)));
      }
    });
    input.addEventListener('blur', () => done(true));
  }
  function placeEditor() {
    if (!editor || !editing) return;
    const first = Math.floor(top / ROW_H);
    const y = HEAD_H + (editing.at - first) * ROW_H - (top - first * ROW_H);
    Object.assign(editor.style, { left: (lefts[editing.col] ?? 0) + 'px', top: y + 'px', width: (widths[editing.col] ?? 120) + 'px', height: ROW_H + 'px' });
  }

  // ---- the card: a whole value, to read or edit ----
  async function showCard(at: number, col: number, editing = false) {
    document.querySelectorAll('.tv-card').forEach((n) => n.remove());
    const r = current(at);
    if (!r) return;
    const name = source.columns()[col] ?? '';
    let value = r.cells[col] ?? '';
    if (r.cut[col]) value = await source.fullCell(at, col).catch(() => value);
    const area = h('textarea', { class: 'tv-card-text', spellcheck: 'false', readonly: !editing || readOnly ? 'true' : undefined }) as HTMLTextAreaElement;
    area.value = value;
    const close = () => {
      card.remove();
      scroller.focus();
    };
    const save = h('button', { class: 'btn primary small', hidden: !editing || readOnly }, 'Save cell');
    const edit = h('button', { class: 'btn small', hidden: editing || readOnly }, icon('pencil', 13), 'Edit');
    save.onclick = () => {
      // The box turns Windows line ends into plain ones; a value that was written with them keeps them.
      let v = area.value;
      if (value.includes('\r\n') && !/(^|[^\r])\n/.test(value)) v = v.replace(/\r?\n/g, '\r\n');
      if (v !== value) setValue(at, col, v);
      close();
    };
    edit.onclick = () => {
      area.readOnly = false;
      area.focus();
      edit.hidden = true;
      save.hidden = false;
    };
    const card = h(
      'div',
      { class: 'tv-card', role: 'dialog', 'aria-label': `Cell ${name}` },
      h('div', { class: 'tv-card-head' }, h('b', null, name), h('span', { class: 'muted' }, ` · row ${(r.fileRow ?? 0).toLocaleString()} · ${value.length.toLocaleString()} characters`), h('span', { class: 'grow' }), h('button', { class: 'icon-btn', title: 'Close (Esc)', onclick: close }, icon('x', 14))),
      area,
      h('div', { class: 'tv-card-foot' }, h('button', { class: 'btn small', onclick: () => navigator.clipboard.writeText(area.value).then(() => toast('Copied.')) }, icon('copy', 13), 'Copy'), h('span', { class: 'grow' }), edit, save),
    );
    card.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !area.readOnly) save.click();
    });
    el.append(card);
    if (editing) area.focus();
    else (card.querySelector('button') as HTMLElement)?.focus();
  }

  // ---- menus ----
  function columnMenu(c: number, e: MouseEvent) {
    e.stopPropagation();
    const t = source.types()[c];
    const numeric = t === 'number';
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.bottom + 2, [
      { label: numeric ? 'Smallest first' : 'A to Z', icon: 'arrowUp', run: () => doSort(c, numeric, false) },
      { label: numeric ? 'Largest first' : 'Z to A', icon: 'arrowDown', run: () => doSort(c, numeric, true) },
      ...(t !== 'number' ? [{ label: 'As numbers, smallest first', run: () => doSort(c, true, false) }, { label: 'As numbers, largest first', run: () => doSort(c, true, true) }] : []),
      'sep' as const,
      {
        label: 'Show only rows with… in this column',
        icon: 'filter',
        run: () => {
          columnPick.value = String(c);
          filterInput.focus();
        },
      },
      { label: 'Summary of this column', icon: 'chart', run: () => summary(c) },
      'sep' as const,
      ...(source.kind === 'csv' && source.hasHeader() && !readOnly ? [{ label: 'Rename column…', icon: 'pencil', run: () => rename(c) }] : []),
      { label: 'Copy the name', icon: 'copy', run: () => navigator.clipboard.writeText(source.columns()[c]) },
    ]);
  }

  /** The corner: what the first row is. The guess can be wrong (a header made of years reads as data). */
  function cornerMenu(e: MouseEvent) {
    e.stopPropagation();
    if (!source.canSetHeader()) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const has = source.hasHeader();
    const set = (on: boolean) =>
      source
        .setHeader(on)
        .then(() => {
          sortState = null;
          pool.forEach((p) => (p.dataset.key = ''));
          schedule();
        })
        .catch((x) => toast(String(x.message ?? x)));
    openMenu(r.left, r.bottom + 2, [
      { label: 'The first row holds the column names', icon: has ? 'check' : undefined, run: () => set(true) },
      { label: 'The first row is data', icon: has ? undefined : 'check', run: () => set(false) },
    ] as any);
  }

  function rowMenu(at: number, e: MouseEvent) {
    const r = current(at);
    active.at = at;
    schedule();
    const items = [
      ...(!readOnly
        ? [
            { label: 'New row above', icon: 'arrowUp', run: () => source.insertRow(at, false).catch((x) => toast(String(x.message ?? x))) },
            { label: 'New row below', icon: 'arrowDown', run: () => source.insertRow(at, true).catch((x) => toast(String(x.message ?? x))) },
            { label: r?.state === 'deleted' ? 'Keep this row' : 'Remove this row', icon: 'trash', run: () => source.deleteRow(at) },
            'sep' as const,
          ]
        : []),
      {
        label: 'Copy the row',
        icon: 'copy',
        run: () => navigator.clipboard.writeText((r?.cells ?? []).join('\t')).then(() => toast('Row copied, cells separated by tabs.')),
      },
    ];
    openMenu(e.clientX, e.clientY, items as any);
  }

  async function doSort(col: number, numeric: boolean, desc: boolean) {
    try {
      sortState = { col, desc };
      await source.sort(col, numeric, desc);
      setTop(0);
    } catch (err) {
      sortState = null;
      toast(String((err as Error).message ?? err));
    }
  }

  async function summary(c: number) {
    try {
      const s = await source.stats(c);
      const name = source.columns()[c];
      const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 4 }));
      const lines = [
        `${fmt(s.rows)} rows${source.viewActive() ? ' shown' : ''}, ${fmt(s.empty)} empty`,
        s.numbers ? `${fmt(s.numbers)} numbers · smallest ${fmt(s.min)} · largest ${fmt(s.max)} · total ${fmt(s.sum)} · average ${fmt(s.sum !== null && s.sum !== undefined ? s.sum / s.numbers : null)}` : 'No numbers in it',
        `shortest value ${fmt(s.shortest)} characters, longest ${fmt(s.longest)}`,
      ];
      toast(`${name}: ${lines.join(' — ')}`, undefined, 12000);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }

  async function rename(c: number) {
    const { promptDialog } = await import('../../ui/overlays');
    const name = await promptDialog('Rename column', 'New name', source.columns()[c], 'Rename');
    if (name === null) return;
    await (source as any).renameColumn?.(c, name);
    measure();
    schedule();
  }

  function startResize(c: number, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = widths[c];
    const moveFn = (ev: MouseEvent) => {
      widths[c] = Math.max(MIN_W, Math.min(1200, w0 + ev.clientX - x0));
      userSized.add(c);
      let x = numW;
      lefts = widths.map((w) => {
        const l = x;
        x += w;
        return l;
      });
      canvas.style.width = x + 'px';
      pool.forEach((p) => (p.dataset.key = ''));
      schedule();
    };
    const up = () => {
      window.removeEventListener('mousemove', moveFn);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', moveFn);
    window.addEventListener('mouseup', up);
  }

  // ---- filter ----
  let filterTimer: ReturnType<typeof setTimeout> | null = null;
  const runFilter = async () => {
    try {
      await source.filter(filterInput.value, Number(columnPick.value), caseSensitive);
      if (sortState) await source.sort(sortState.col, source.types()[sortState.col] === 'number', sortState.desc);
      setTop(0);
      active.at = 0;
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
    schedule();
  };
  filterInput.addEventListener('input', () => {
    if (filterTimer) clearTimeout(filterTimer);
    // Large files: only on Enter (each filter reads the whole file). Ordinary ones: as you type.
    if (!source.large) filterTimer = setTimeout(runFilter, 180);
    paintStatus();
  });
  filterInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') runFilter();
    if (e.key === 'Escape') {
      filterInput.value = '';
      clearAll();
      scroller.focus();
    }
    if (e.key === 'ArrowDown') scroller.focus();
  });
  columnPick.addEventListener('change', () => filterInput.value && runFilter());
  caseBtn.addEventListener('click', () => {
    caseSensitive = !caseSensitive;
    caseBtn.setAttribute('aria-pressed', String(caseSensitive));
    caseBtn.classList.toggle('on', caseSensitive);
    if (filterInput.value) runFilter();
  });
  const clearAll = async () => {
    filterInput.value = '';
    sortState = null;
    await source.clearView();
    setTop(0);
    schedule();
  };
  clearBtn.addEventListener('click', clearAll);
  stopBtn.addEventListener('click', () => {
    import('../../backend/api').then(({ backend }) => {
      const st = (source as any).st;
      if (st) backend().largeCancelJob(st.id);
    });
  });
  addBtn.addEventListener('click', async () => {
    if (!source.columns().length) return toast('This file is empty, so there are no columns yet. Type its first line in the Source view (Ctrl+/).');
    try {
      await source.insertRow(source.count() - 1, true);
      move(source.count() - 1, 0);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  });

  function find(): boolean {
    filterInput.focus();
    filterInput.select();
    return true;
  }

  // ---- changes from elsewhere ----
  let lastCols = '';
  const off = source.onChange(() => {
    const sig = source.columns().join('\u0001') + '|' + source.types().join(',');
    if (sig !== lastCols) {
      lastCols = sig;
      measure();
      columnOptions();
      pool.forEach((p) => (p.dataset.key = ''));
    }
    schedule();
  });

  // Pins, the trail and marker pens show on the map.
  const offWay = [on('places:changed', (d: Doc) => d === doc && schedule()), on('pens:changed', schedule)];

  measure();
  columnOptions();
  lastCols = source.columns().join('\u0001') + '|' + source.types().join(',');
  schedule();

  return {
    el,
    copy: () => copyCell(),
    async cut() {
      if (readOnly) return copyCell();
      await copyCell();
      await setValue(active.at, active.col, '');
    },
    paste: () => pasteCell(),
    refresh() {
      source.refresh();
      schedule();
    },
    setReadOnly(ro) {
      readOnly = ro;
      el.classList.toggle('read-only', ro);
      schedule();
    },
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find,
    destroy() {
      off();
      bar.destroy();
      offWay.forEach((f) => f());
      source.dispose();
      cancelAnimationFrame(frame);
    },
    // The header row and the row numbers stay in sight: a table needs no "you are here".
    where() {
      return [];
    },
    here() {
      return source.placeOf(Math.min(source.count() - 1, Math.floor((top + ROW_H / 2) / ROW_H)));
    },
    reveal(place: number) {
      const at = source.rowOfPlace(place);
      if (at === null) {
        toast(source.viewActive() ? 'That row is not among the rows shown now. Show all rows to go there.' : 'That row is no longer in the file.');
        return;
      }
      active = { at, col: active.col };
      setTop(at * ROW_H - Math.min(viewH() / 3, 4 * ROW_H));
    },
  } as RichView;
}
