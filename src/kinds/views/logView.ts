// The log view, and the line view for any very large text file.
//
// A log reads as a timeline: the time in its own quiet column, the level as a coloured word,
// the message. Lines that belong to the entry above (a stack trace) are folded under it,
// a run of the same message is folded into one line ("× 214"), and a long quiet gap is
// marked between entries. Errors and warnings are marked on the map strip, and the hours of
// the day are its sections. "Follow" keeps the end of a growing log in view.
//
// Very large files come from the large-file core, line by line; there the folding is left
// out (it would need the whole file), and the filter runs on all processor cores.

import type { Doc } from '../../app/docs';
import { backend, type LargeRow } from '../../backend/api';
import { emit, on } from '../../app/bus';
import { clear, h, icon } from '../../ui/dom';
import { toast } from '../../ui/overlays';
import { LOG_LEVEL, LOG_TIME } from '../kinds';
import { isLarge, largeOf, onLargeChange, replaceRow, runJob, undoLarge, redoLarge, editCount } from '../large';
import type { RichView } from '../host';
import { mapStrip, type MapBand, type MapMark } from './mapStrip';
import { valueBar } from './valueBar';
import { wayMarks } from '../places';

const LINE_H = 24;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2 Dec 2026" from a log time that carries a date; '' when it has only the time of day. */
function dayOf(time: string): string {
  const m = /(\d{4})[-/.](\d{2})[-/.](\d{2})/.exec(time);
  if (!m || +m[2] < 1 || +m[2] > 12) return '';
  return `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}`;
}

type Level = 'error' | 'warn' | 'info' | 'debug' | '';

export function levelOf(word: string | undefined): Level {
  if (!word) return '';
  const w = word.toUpperCase();
  if (/^(ERROR|ERR|FATAL|CRITICAL|CRIT|SEVERE|ALERT|EMERG)$/.test(w)) return 'error';
  if (/^WARN/.test(w)) return 'warn';
  if (/^(INFO|NOTICE)$/.test(w)) return 'info';
  return 'debug';
}

interface Parsed {
  time: string;
  ms: number | null;
  level: Level;
  levelWord: string;
  message: string;
}

function parseTime(t: string): number | null {
  const iso = /(\d{4})[-/.](\d{2})[-/.](\d{2})[T _](\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,](\d+))?/.exec(t);
  if (iso) return Date.UTC(+iso[1], +iso[2] - 1, +iso[3], +iso[4], +iso[5], +(iso[6] ?? 0), +(iso[7] ?? '0').slice(0, 3).padEnd(3, '0'));
  const clock = /(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?/.exec(t);
  if (clock) return ((+clock[1] * 60 + +clock[2]) * 60 + +clock[3]) * 1000 + +(clock[4] ?? '0').slice(0, 3).padEnd(3, '0');
  if (/^\d{10}(\.\d+)?$/.test(t)) return Number(t) * 1000;
  return null;
}

export function parseLine(line: string): Parsed {
  const tm = LOG_TIME.exec(line);
  const lv = LOG_LEVEL.exec(line.slice(0, 300));
  let message = line;
  let time = '';
  if (tm && tm.index === 0) {
    time = tm[0].replace(/^\[|\]$/g, '');
    message = line.slice(tm[0].length);
  }
  let levelWord = '';
  if (lv && (!tm || lv.index >= (tm.index === 0 ? tm[0].length : 0))) {
    levelWord = lv[1];
    let at = lv.index - (line.length - message.length);
    let len = lv[0].length;
    if (at >= 0 && at < 40) {
      // "[INFO]" or "<WARN>": the brackets go with the word.
      if (/[[(<]/.test(message[at - 1] ?? '') && /[\])>]/.test(message[at + len] ?? '')) {
        at--;
        len += 2;
      }
      message = (message.slice(0, at) + message.slice(at + len)).replace(/^[\s|:-]+/, '');
    }
  }
  return { time, ms: time ? parseTime(time) : null, level: levelOf(levelWord), levelWord, message: message.replace(/^\s+/, '') };
}

interface Entry {
  line: number; // first line (0-based)
  lines: number; // how many lines it covers (itself and folded continuation lines)
  p: Parsed;
  repeat: number; // the same message this many times in a row
  gapBefore: number; // ms since the previous entry (when times are known)
  folded?: number; // a line shown under the entry that starts at this line (the reader opened it)
}

/**
 * Colour codes a terminal understands (ESC [ 31 m and their relatives). Logs copied from a
 * terminal, or written by a program that thought it was talking to one, are full of them; shown
 * as they are they read as "[1;31mERROR[0m". They are left out of what is shown, never out of the file.
 */
const ANSI = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
export const stripAnsi = (s: string) => (s.includes('\u001b') ? s.replace(ANSI, '') : s);

/** A log as read so far. More lines can be added at its end without reading the rest again. */
interface Built {
  entries: Entry[];
  lines: string[];
  prevMs: number | null;
}

/** Read more lines into a log. Returns the first entry that is new or was changed (a line can join the entry before it). */
function addLines(b: Built, more: string[]): number {
  let first = b.entries.length;
  for (const raw of more) {
    const i = b.lines.length;
    const shown = stripAnsi(raw);
    b.lines.push(shown);
    const p = parseLine(shown.replace(/\r$/, ''));
    const starts = !!p.time || !!p.levelWord || !b.entries.length;
    // A line without a time or a level, after an entry, belongs to it (a stack trace, a wrapped message).
    if (!starts) {
      b.entries[b.entries.length - 1].lines++;
      first = Math.min(first, b.entries.length - 1);
      continue;
    }
    const last = b.entries[b.entries.length - 1];
    if (last && last.lines === last.repeat && last.p.message === p.message && last.p.level === p.level && p.message) {
      last.repeat++;
      last.lines++;
      first = Math.min(first, b.entries.length - 1);
      continue;
    }
    b.entries.push({ line: i, lines: 1, p, repeat: 1, gapBefore: p.ms !== null && b.prevMs !== null ? p.ms - b.prevMs : 0 });
    if (p.ms !== null) b.prevMs = p.ms;
  }
  return first;
}

function buildEntries(text: string): Built {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const b: Built = { entries: [], lines: [], prevMs: null };
  addLines(b, lines);
  return b;
}

function fmtGap(ms: number): string {
  const s = ms / 1000;
  if (s < 90) return `${Math.round(s)} seconds`;
  if (s < 5400) return `${Math.round(s / 60)} minutes`;
  if (s < 129600) return `${(s / 3600).toFixed(1).replace(/\.0$/, '')} hours`;
  return `${Math.round(s / 86400)} days`;
}

// ---------------------------------------------------------------- the view

export function createLogView(doc: Doc): RichView {
  return makeView(doc, true);
}

export function createLinesView(doc: Doc): RichView {
  return makeView(doc, false);
}

function makeView(doc: Doc, isLog: boolean): RichView {
  const large = isLarge(doc) ? largeOf(doc)! : null;
  const levels = new Set<Level>(['error', 'warn', 'info', 'debug', '']);
  let word = '';
  let follow = false;
  let wrap = false;
  let top = 0;
  let active = 0;
  let frame = 0;
  const open = new Set<number>(); // folded entries opened by the reader

  // Ordinary files: entries built from the text.
  let lines: string[] = [];
  let entries: Entry[] = [];
  let shown: Entry[] = [];
  let medianGap = 0;

  // ---- layout ----
  const levelBtn = (lv: Level, label: string) => {
    const b = h('button', { class: `lv-btn lv-${lv || 'none'} on`, 'aria-pressed': 'true', title: `Show or hide ${label.toLowerCase()} lines` }, label);
    b.onclick = () => {
      if (levels.has(lv)) levels.delete(lv);
      else levels.add(lv);
      b.classList.toggle('on', levels.has(lv));
      b.setAttribute('aria-pressed', String(levels.has(lv)));
      if (large) {
        // Very large logs: one level at a time, through the core.
        const only = (['error', 'warn', 'info', 'debug'] as Level[]).filter((x) => levels.has(x));
        largeFilter(only.length === 1 ? { error: 'ERROR', warn: 'WARN', info: 'INFO', debug: 'DEBUG' }[only[0] as 'error'] : word);
      } else applyFilter();
    };
    return b;
  };
  const wordInput = h('input', { class: 'tv-filter', type: 'search', placeholder: isLog ? 'Show only lines with…' : 'Show only lines with…', spellcheck: 'false', 'aria-label': 'Show only lines containing this text' }) as HTMLInputElement;
  const followBtn = h('button', { class: 'btn small lv-follow', title: 'Keep the end of the file in view as it grows', 'aria-pressed': 'false' }, icon('follow', 13), 'Follow');
  const wrapBtn = h('button', { class: 'icon-btn', title: 'Wrap long lines', 'aria-pressed': 'false' }, icon('wrap', 15));
  const statusText = h('span', { class: 'tv-status' });
  const busyBar = h('div', { class: 'tv-busy' }, h('div', { class: 'tv-busy-fill' }));
  const busyLabel = h('span', { class: 'tv-busy-label' });
  const bar = h(
    'div',
    { class: 'tv-bar' },
    h('div', { class: 'tv-find' }, icon('filter', 14), wordInput),
    isLog ? h('div', { class: 'lv-levels' }, levelBtn('error', 'Errors'), levelBtn('warn', 'Warnings'), levelBtn('info', 'Info'), levelBtn('debug', 'Debug')) : null,
    h('span', { class: 'grow' }),
    busyLabel,
    statusText,
    wrapBtn,
    followBtn,
  );
  const canvas = h('div', { class: 'lv-canvas' });
  const scroller = h('div', { class: 'lv-scroller', tabindex: '0', role: 'log', 'aria-label': isLog ? 'Log' : 'Lines' }, canvas);
  const map = mapStrip({ onSeek: (f) => setTop(f * maxTop()), label: (f) => labelAt(f) });
  const body = h('div', { class: 'tv-body' }, scroller, map.el);
  const vbar = valueBar({ back: () => scroller.focus() });
  const el = h('div', { class: 'tv lv' + (isLog ? ' is-log' : '') }, bar, busyBar, vbar.el, body);

  // ---- the value bar: the whole of the line in hand (lines are cut at the window's edge) ----
  let barSig = '';
  function paintBar() {
    if (large) {
      const r = largeLine(active);
      const edited = r ? large.replaced.get(r.row) : undefined;
      const line = edited ?? r?.text ?? '';
      const sig = r ? `${r.row}:${line.length}:${line.slice(0, 120)}` : 'none';
      if (sig === barSig) return;
      barSig = sig;
      if (!r) return vbar.show(null);
      vbar.show({ where: `Line ${(r.row + 1).toLocaleString()}`, value: stripAnsi(line) + (r.rowCut && edited === undefined ? ' …' : ''), raw: line, hint: 'Double-click the line to change it.' });
      return;
    }
    const e = shown[active];
    const sig = e ? `${e.line}:${e.lines}:${lines.length}` : 'none';
    if (sig === barSig) return;
    barSig = sig;
    if (!e) return vbar.show(null);
    const all = lines.slice(e.line, e.line + e.lines).map((l) => l.replace(/\r$/, ''));
    const where = `Line ${(e.line + 1).toLocaleString()}${e.lines > 1 ? `–${(e.line + e.lines).toLocaleString()}` : ''}${e.p.time ? ' · ' + e.p.time : ''}`;
    vbar.show({ where, value: e.repeat > 1 ? all[0] : all.join('\n'), hint: 'A log is for reading here. The Text view (Ctrl+/) changes it.' });
  }
  const pool: HTMLElement[] = [];

  const viewH = () => scroller.clientHeight;
  const count = () => (large ? (large.info.viewRows ?? large.info.rows) : shown.length);
  const maxTop = () => Math.max(0, count() * LINE_H - viewH() + LINE_H);

  function labelAt(f: number): string {
    const i = Math.floor(f * Math.max(0, count() - 1));
    if (large) return `Line ${(i + 1).toLocaleString()}`;
    const e = shown[i];
    return e ? `Line ${(e.line + 1).toLocaleString()}${e.p.time ? ' · ' + e.p.time : ''}` : '';
  }

  // ---- ordinary: build and filter ----
  let built: Built | null = null;
  let builtText = '';
  function rebuild() {
    if (large) return;
    const text = doc.view.state.doc.toString();
    // A log that only grew at its end (it is being written): the new lines alone are read. Reading
    // a 17 MB log again for every few lines added stopped the window for most of a second each time.
    if (isLog && built && builtText.endsWith('\n') && text.length > builtText.length && text.startsWith(builtText)) {
      const more = text.slice(builtText.length).split('\n');
      if (more[more.length - 1] === '') more.pop();
      const first = addLines(built, more);
      builtText = text;
      return grown(first);
    }
    built = isLog ? buildEntries(text) : null;
    builtText = text;
    ({ entries, lines } = built ?? { entries: [], lines: text.split('\n') });
    if (!isLog) entries = lines.map((l, i) => ({ line: i, lines: 1, p: { time: '', ms: null, level: '' as Level, levelWord: '', message: l }, repeat: 1, gapBefore: 0 }));
    const gaps = entries.map((e) => e.gapBefore).filter((g) => g > 0).sort((a, b) => a - b);
    medianGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
    applyFilter(false);
  }
  const passes = (e: Entry, w: string) => levels.has(e.p.level) && (!w || lines.slice(e.line, e.line + e.lines).some((l) => l.toLowerCase().includes(w)));
  /** Entries from `first` on are new or changed: what is shown is brought up to date from there. */
  function grown(first: number) {
    const from = entries[first]?.line ?? Infinity;
    while (shown.length && shown[shown.length - 1].line >= from) {
      const gone = shown.pop()!;
      if (gone.p.level === 'error') errors--;
      else if (gone.p.level === 'warn') warns--;
    }
    const w = word.toLowerCase();
    for (let k = first; k < entries.length; k++) {
      const e = entries[k];
      if (!passes(e, w)) continue;
      shown.push(e);
      if (e.p.level === 'error') errors++;
      else if (e.p.level === 'warn') warns++;
      if (open.has(e.line) && e.lines > 1 && e.repeat === 1) shown.push(...foldedLines(e));
    }
    pool.forEach((p) => (p.dataset.key = ''));
    paintMap();
    schedule();
  }
  let errors = 0;
  let warns = 0;
  function applyFilter(reset = true) {
    const w = word.toLowerCase();
    shown = entries.filter((e) => passes(e, w));
    errors = 0;
    warns = 0;
    for (const e of shown) {
      if (e.p.level === 'error') errors++;
      else if (e.p.level === 'warn') warns++;
    }
    // Entries the reader opened stay open: their lines are put back below them. (Without this an
    // entry still said "hide" after a filter, and pressing it took other entries off the screen.)
    if (open.size) {
      const out: Entry[] = [];
      for (const e of shown) {
        out.push(e);
        if (open.has(e.line) && e.lines > 1 && e.repeat === 1) out.push(...foldedLines(e));
      }
      shown = out;
      for (const line of [...open]) if (!entries.some((e) => e.line === line && e.lines > 1 && e.repeat === 1)) open.delete(line);
    }
    if (reset) top = follow ? maxTop() : 0;
    pool.forEach((p) => (p.dataset.key = ''));
    paintMap();
    schedule();
  }

  async function largeFilter(q: string) {
    if (!large) return;
    try {
      if (q) await runJob(doc, () => backend().largeFilter(large.id, q, -1, /^[A-Z]+$/.test(q) && q !== word));
      else {
        await backend().largeClearView(large.id);
        large.info = await backend().largeInfo(large.id);
      }
      cache.clear();
      top = 0;
      schedule();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }

  // ---- very large: lines read in blocks ----
  const BLOCK = 200;
  const cache = new Map<string, LargeRow[]>();
  const pending = new Set<string>();
  const inView = () => !!large && large.info.viewRows !== null && large.info.viewRows !== undefined;
  function largeLine(i: number): LargeRow | null {
    const b = Math.floor(i / BLOCK);
    const key = `${large!.info.generation}:${inView() ? 'v' : 'f'}:${b}`;
    const block = cache.get(key);
    if (block) return block[i - b * BLOCK] ?? null;
    if (!pending.has(key)) {
      pending.add(key);
      backend()
        .largeRows(large!.id, b * BLOCK, BLOCK, 4000, inView())
        .then((rows) => {
          pending.delete(key);
          if (cache.size > 300) cache.clear();
          if (rows.length === BLOCK || large!.info.done) cache.set(key, rows);
          schedule();
        })
        .catch(() => pending.delete(key));
    }
    return null;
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
    top = Math.max(0, Math.min(top, maxTop()));
    const first = Math.floor(top / LINE_H);
    const offset = top - first * LINE_H;
    const n = Math.min(Math.ceil(viewH() / LINE_H) + 1, Math.max(0, count() - first));
    while (pool.length < n) {
      const row = h('div', { class: 'lv-row' });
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
      rowEl.style.transform = `translateY(${i * LINE_H - offset}px)`;
      rowEl.dataset.at = String(at);
      if (large) drawLarge(rowEl, at);
      else drawEntry(rowEl, at);
      rowEl.classList.toggle('here', at === active);
    }
    paintStatus();
    paintBar();
    const total = Math.max(1, count() * LINE_H);
    const way = wayMarks(doc, wayFraction, `${count()}:${word}:${[...levels].join()}:${open.size}:${large?.info.generation ?? ''}`);
    map.update(top / total, Math.min(1, viewH() / total), way.length ? [...marks, ...way] : marks, bands);
    const day = where();
    if (day !== lastDay) {
      lastDay = day;
      emit('rich:where', doc);
    }
  }
  let lastDay: string | undefined;
  const where = () => {
    if (!isLog) return '';
    const i = Math.max(0, Math.floor((top + LINE_H / 2) / LINE_H));
    return dayOf(large ? parseLine(largeLine(i)?.text ?? '').time : (shown[i]?.p.time ?? ''));
  };

  function drawEntry(rowEl: HTMLElement, at: number) {
    const e = shown[at];
    const opened = open.has(e.line);
    const gap = isLog && e.gapBefore > Math.max(60000, medianGap * 20) ? e.gapBefore : 0;
    const key = `${e.line}:${e.lines}:${opened}:${gap}:${wrap}`;
    if (rowEl.dataset.key === key) return;
    rowEl.dataset.key = key;
    clear(rowEl);
    rowEl.className = `lv-row lv-${e.p.level || 'none'}` + (gap ? ' gap' : '');
    if (!isLog) {
      rowEl.append(h('span', { class: 'lv-n' }, String(e.line + 1)), h('span', { class: 'lv-msg' }, e.p.message));
      return;
    }
    if (gap) rowEl.title = `${fmtGap(gap)} later`;
    rowEl.append(
      h('span', { class: 'lv-time', title: e.p.time }, e.p.time.replace(/^\d{4}-\d{2}-\d{2}[T ]/, '').replace(/(\.\d{3})\d+/, '$1').replace(/Z$/, '')),
      h('span', { class: `lv-level lv-${e.p.level || 'none'}` }, e.p.levelWord ? e.p.levelWord.slice(0, 5).toUpperCase() : ''),
      h('span', { class: 'lv-msg' }, e.p.message),
    );
    if (e.repeat > 1) rowEl.append(h('span', { class: 'lv-badge', title: 'The same message, this many times in a row' }, `× ${e.repeat}`));
    else if (e.lines > 1) rowEl.append(h('button', { class: 'lv-badge more', title: 'Lines that belong to this entry', onclick: () => toggleOpen(e) }, opened ? 'hide' : `+${e.lines - 1} lines`));
    if (gap) rowEl.prepend(h('span', { class: 'lv-gap' }, `· ${fmtGap(gap)} later ·`));
  }

  function drawLarge(rowEl: HTMLElement, at: number) {
    const r = largeLine(at);
    const edited = r ? large!.replaced.get(r.row) : undefined;
    const text = stripAnsi(edited ?? r?.text ?? '');
    const key = r ? `${r.row}:${text.length}:${text.slice(0, 80)}:${edited !== undefined}` : `w${at}`;
    if (rowEl.dataset.key === key) return;
    rowEl.dataset.key = key;
    clear(rowEl);
    if (!r) {
      rowEl.className = 'lv-row waiting';
      rowEl.append(h('span', { class: 'lv-n' }, ''), h('span', { class: 'lv-msg muted' }, '…'));
      return;
    }
    rowEl.dataset.row = String(r.row);
    if (isLog) {
      const p = parseLine(text);
      rowEl.className = `lv-row lv-${p.level || 'none'}` + (edited !== undefined ? ' edited' : '');
      rowEl.append(
        h('span', { class: 'lv-n' }, (r.row + 1).toLocaleString()),
        h('span', { class: 'lv-time', title: p.time }, p.time.replace(/^\d{4}-\d{2}-\d{2}[T ]/, '').replace(/(\.\d{3})\d+/, '$1').replace(/Z$/, '')),
        h('span', { class: `lv-level lv-${p.level || 'none'}` }, p.levelWord ? p.levelWord.slice(0, 5).toUpperCase() : ''),
        h('span', { class: 'lv-msg' }, p.message),
      );
    } else {
      rowEl.className = 'lv-row' + (edited !== undefined ? ' edited' : '');
      rowEl.append(h('span', { class: 'lv-n' }, (r.row + 1).toLocaleString()), h('span', { class: 'lv-msg' }, text));
    }
    if (r.rowCut) rowEl.append(h('span', { class: 'lv-badge', title: `This line is ${r.bytes.toLocaleString()} bytes long; only its start is shown` }, 'cut'));
  }

  function toggleOpen(e: Entry) {
    if (open.has(e.line)) open.delete(e.line);
    else open.add(e.line);
    // An opened entry shows its folded lines as entries of their own, right below it.
    const i = shown.indexOf(e);
    if (i < 0) return;
    if (open.has(e.line)) shown.splice(i + 1, 0, ...foldedLines(e));
    else {
      // Only the lines that are really below it now.
      let k = 0;
      while (k < e.lines - 1 && shown[i + 1 + k]?.folded === e.line) k++;
      shown.splice(i + 1, k);
    }
    pool.forEach((p) => (p.dataset.key = ''));
    paintMap();
    schedule();
  }
  /** The lines folded under an entry, as rows of their own. */
  function foldedLines(e: Entry): Entry[] {
    return lines.slice(e.line + 1, e.line + e.lines).map((l, k) => ({ line: e.line + 1 + k, lines: 1, p: { time: '', ms: null, level: '' as Level, levelWord: '', message: l.replace(/\r$/, '') }, repeat: 1, gapBefore: 0, folded: e.line }));
  }

  // ---- the map: errors and warnings, hours as sections ----
  let marks: MapMark[] = [];
  let bands: MapBand[] = [];
  function paintMap() {
    marks = [];
    bands = [];
    if (large || !isLog) return;
    const n = Math.max(1, shown.length);
    let hourStart = 0;
    let hour = '';
    shown.forEach((e, i) => {
      if (e.p.level === 'error') marks.push({ at: i / n, kind: 'error' });
      else if (e.p.level === 'warn') marks.push({ at: i / n, kind: 'warn' });
      const hh = /(\d{1,2}):\d{2}/.exec(e.p.time)?.[1] ?? '';
      if (hh && hh !== hour) {
        if (hour) bands.push({ from: hourStart / n, to: i / n, tone: bands.length, label: `${hour}:00` });
        hour = hh;
        hourStart = i;
      }
    });
    if (hour) bands.push({ from: hourStart / n, to: 1, tone: bands.length, label: `${hour}:00` });
    if (marks.length > 3000) marks = marks.filter((_, i) => i % Math.ceil(marks.length / 3000) === 0);
  }

  function paintStatus() {
    if (large) {
      const info = large.info;
      const gb = info.size / 1073741824;
      const size = gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(info.size / 1048576)} MB`;
      const edits = editCount(large);
      statusText.textContent = `${inView() ? `${(info.viewRows ?? 0).toLocaleString()} of ` : ''}${info.rows.toLocaleString()} lines · ${size}${edits ? ` · ${edits} unsaved (Ctrl+S)` : ''}`;
      const busy = !info.done ? { label: `Reading… ${Math.floor((info.indexed / Math.max(1, info.size)) * 100)}%`, f: info.indexed / Math.max(1, info.size) } : large.job?.running ? { label: `Filtering… ${Math.floor(large.job.progress * 100)}%`, f: large.job.progress } : null;
      busyBar.classList.toggle('on', !!busy);
      (busyBar.firstChild as HTMLElement).style.width = `${Math.round((busy?.f ?? 0) * 100)}%`;
      busyLabel.textContent = busy?.label ?? '';
      return;
    }
    statusText.textContent = isLog ? `${shown.length.toLocaleString()} entries · ${lines.length.toLocaleString()} lines${errors ? ` · ${errors} errors` : ''}${warns ? ` · ${warns} warnings` : ''}` : `${lines.length.toLocaleString()} lines`;
  }

  // ---- input ----
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * LINE_H : e.deltaMode === 2 ? e.deltaY * viewH() : e.deltaY;
      setTop(top + dy);
      if (dy < 0) setFollow(false);
    },
    { passive: false },
  );
  new ResizeObserver(() => schedule()).observe(scroller);
  scroller.addEventListener('mousedown', (e) => {
    const rowEl = (e.target as HTMLElement).closest('.lv-row') as HTMLElement | null;
    if (!rowEl?.dataset.at) return;
    active = Number(rowEl.dataset.at);
    schedule();
    emit('rich:where', doc);
  });
  scroller.addEventListener('dblclick', (e) => {
    const rowEl = (e.target as HTMLElement).closest('.lv-row') as HTMLElement | null;
    if (!rowEl) return;
    if (large && rowEl.dataset.row) editLargeLine(Number(rowEl.dataset.row), rowEl);
    else if (!large) {
      const entry = shown[Number(rowEl.dataset.at)];
      if (entry) {
        // Edited in the plain text: the log view is for reading.
        import('../../app/commands').then(({ run }) => {
          run('view.mode', 'source');
          const pos = doc.view.state.doc.line(entry.line + 1).from;
          doc.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        });
      }
    }
  });
  scroller.addEventListener('keydown', (e) => {
    const page = Math.max(1, Math.floor(viewH() / LINE_H) - 1);
    const mod = e.ctrlKey || e.metaKey;
    let handled = true;
    if (e.key === 'ArrowDown') go(active + 1);
    else if (e.key === 'ArrowUp') go(active - 1);
    else if (e.key === 'PageDown') go(active + page);
    else if (e.key === 'PageUp') go(active - page);
    else if (e.key === 'Home' && mod) go(0);
    else if (e.key === 'End' && mod) go(count() - 1);
    else if (mod && e.key.toLowerCase() === 'f') find();
    else if (mod && e.key.toLowerCase() === 'c') copyLine();
    else if (large && mod && e.key.toLowerCase() === 'z' && !e.shiftKey) undoLarge(doc);
    else if (large && mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) redoLarge(doc);
    else if (e.key === 'Enter' && !large && shown[active]?.lines > 1) toggleOpen(shown[active]);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  function go(i: number) {
    active = Math.max(0, Math.min(i, count() - 1));
    const y = active * LINE_H;
    if (y < top) setTop(y);
    else if (y + LINE_H > top + viewH()) setTop(y + LINE_H - viewH());
    schedule();
    emit('rich:where', doc);
  }
  async function copyLine() {
    let text = '';
    if (large) {
      const r = largeLine(active);
      if (r) text = large.replaced.get(r.row) ?? (await backend().largeCell(large.id, r.row, 0));
    } else {
      const e = shown[active];
      text = e ? lines.slice(e.line, e.line + e.lines).join('\n') : '';
    }
    await navigator.clipboard.writeText(text);
    toast('Line copied.');
  }

  async function editLargeLine(row: number, rowEl: HTMLElement) {
    let raw: string;
    try {
      raw = large!.replaced.get(row) ?? (await backend().largeRowRaw(large!.id, row));
    } catch (err) {
      return toast(String((err as Error).message ?? err));
    }
    // A one-line box drops carriage returns (progress lines are full of them): such a line would
    // change by being looked at, so it is left as it is.
    if (/[\r\n]/.test(raw)) return toast('This line holds control characters (a progress line, perhaps), so it is left as it is.');
    const input = h('input', { class: 'lv-edit', spellcheck: 'false', value: raw }) as HTMLInputElement;
    rowEl.append(input);
    input.focus();
    const shown = input.value;
    let finished = false;
    const done = (save: boolean) => {
      // Once only: taking the box away makes it lose the keyboard, which calls this again.
      if (finished) return;
      finished = true;
      const v = input.value;
      input.remove();
      rowEl.dataset.key = '';
      if (save && v !== shown && v !== raw) replaceRow(doc, row, v);
      if (!document.activeElement || document.activeElement === document.body) scroller.focus();
      schedule();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => done(true));
  }

  let wordTimer: ReturnType<typeof setTimeout> | null = null;
  wordInput.addEventListener('input', () => {
    word = wordInput.value;
    if (large) return;
    if (wordTimer) clearTimeout(wordTimer);
    wordTimer = setTimeout(() => applyFilter(), 150);
  });
  wordInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && large) largeFilter(word);
    if (e.key === 'Escape') {
      wordInput.value = word = '';
      large ? largeFilter('') : applyFilter();
      scroller.focus();
    }
  });
  function setFollow(on: boolean) {
    follow = on;
    followBtn.classList.toggle('on', on);
    followBtn.setAttribute('aria-pressed', String(on));
    if (on) setTop(maxTop());
  }
  followBtn.addEventListener('click', () => setFollow(!follow));
  wrapBtn.addEventListener('click', () => {
    wrap = !wrap;
    el.classList.toggle('wrap', wrap);
    wrapBtn.setAttribute('aria-pressed', String(wrap));
    pool.forEach((p) => (p.dataset.key = ''));
    schedule();
  });

  function find(): boolean {
    wordInput.focus();
    wordInput.select();
    return true;
  }

  // ---- changes ----
  const offLarge = large
    ? onLargeChange(doc, () => {
        if (follow) top = maxTop();
        schedule();
      })
    : () => {};
  const offGrown = on('large:grown', (d: Doc) => {
    if (d === doc && follow) setTop(maxTop());
  });
  const offReloaded = on('large:reloaded', (d: Doc) => {
    if (d !== doc) return;
    cache.clear();
    pool.forEach((p) => (p.dataset.key = ''));
    schedule();
  });

  // Pins, the trail and marker pens show on the map.
  const offWay = [on('places:changed', (d: Doc) => d === doc && schedule()), on('pens:changed', schedule)];

  rebuild();
  schedule();

  return {
    el,
    copy: () => copyLine(),
    refresh() {
      if (!large) {
        rebuild();
        if (follow) setTop(maxTop());
      }
      schedule();
    },
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find,
    destroy() {
      offLarge();
      offGrown();
      offReloaded();
      vbar.destroy();
      offWay.forEach((f) => f());
      cancelAnimationFrame(frame);
    },
    // The rows show the time of day; the bar above says which day it is.
    where() {
      if (!isLog) return [];
      const i = Math.max(0, Math.floor((top + LINE_H / 2) / LINE_H));
      const time = large ? parseLine(largeLine(i)?.text ?? '').time : (shown[i]?.p.time ?? '');
      const day = dayOf(time);
      return day ? [{ label: day }] : [];
    },
    here() {
      const i = Math.min(count() - 1, Math.floor((top + LINE_H / 2) / LINE_H));
      if (i < 0) return null;
      if (large) return inView() ? (largeLine(i)?.row ?? null) : i;
      const e = shown[i];
      return e ? doc.view.state.doc.line(Math.min(doc.view.state.doc.lines, e.line + 1)).from : null;
    },
    reveal(place: number) {
      const i = large ? (inView() ? null : place) : indexOfPos(place);
      if (i === null || i < 0 || i >= count()) {
        toast(large ? 'That line is not among the lines shown now. Clear the filter to go there.' : 'That line is not shown now: a filter or a level hides it.');
        return;
      }
      setFollow(false);
      active = i;
      setTop(i * LINE_H - Math.min(viewH() / 3, 4 * LINE_H));
      emit('rich:where', doc);
    },
  } as RichView;

  /** The shown row holding a place in the text (the entry it belongs to). */
  function indexOfPos(pos: number): number {
    const d = doc.view.state.doc;
    const line = d.lineAt(Math.max(0, Math.min(pos, d.length))).number - 1;
    let lo = 0;
    let hi = shown.length - 1;
    let r = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (shown[m].line <= line) {
        r = m;
        lo = m + 1;
      } else hi = m - 1;
    }
    return r >= 0 && line < shown[r].line + shown[r].lines ? r : -1;
  }
  function wayFraction(place: number): number | null {
    if (large) return inView() ? null : place / Math.max(1, count());
    const i = indexOfPos(place);
    return i < 0 ? null : i / Math.max(1, count());
  }
}
