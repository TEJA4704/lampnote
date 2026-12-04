// Never lost in a file. The tools around the places kept in places.ts:
//
// - the scroll map beside the text (tables, trees and logs draw their own): the file's sections
//   as soft bands, pins, the trail and marker-pen words as marks, the window you are looking at;
// - "you are here": a quiet chip at the top naming the heading, key, section or day you are
//   in, once it has scrolled out of sight; each part goes back to where it starts;
// - the trail: where you stopped to read for two seconds or more; Back and Forward (Alt+Left,
//   Alt+Right) walk it, and it is drawn as dots on the map;
// - pins (Ctrl+F2) and "Where was that?" (Ctrl+Alt+L): the pins and the last places you
//   looked at, each with its section and a line of its text, to be recognised by sight;
// - marker pens (Ctrl+Alt+H): a word in a colour, lit up wherever it appears, in every view;
// - side by side (Ctrl+Alt+\): the same file twice, so two parts can be seen together;
// - a file in a table, a tree or a log opens where you left it.

import { Annotation, Compartment, EditorState, Transaction, type Text } from '@codemirror/state';
import { EditorView, drawSelection, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, redo, undo } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { emit, on } from '../app/bus';
import { register } from '../app/commands';
import { PEN_STYLES, highlightStyles } from './highlightStyles';
import { active, docs, type Doc } from '../app/docs';
import { scanOf } from '../editor/context';
import { codeHighlight, languageFor, sourceHighlight } from '../editor/editor';
import { clear, h, icon } from '../ui/dom';
import { openPalette, promptDialog, toast } from '../ui/overlays';
import { makeRichView, richShown, richViewOf, type Crumb, type RichView } from './host';
import { isLarge, largeOf } from './large';
import { isReader } from './kinds';
import { mapStrip, type MapBand } from './views/mapStrip';
import { addStop, clearPens, flushPlaces, loadPlaces, mapPlaces, pens, placesOf, removePin, savePlacesNow, togglePen, togglePin, wayMarks, type Place } from './places';

const STOP_MS = 2000;

interface Split {
  pane: HTMLElement;
  cm: EditorView | null;
  rich: RichView | null;
  /** The view it was made for: another view (Source instead of Table) rebuilds it. */
  key: string;
}

interface Way {
  map: ReturnType<typeof mapStrip> | null;
  chip: HTMLElement;
  chipSig: string;
  timer: ReturnType<typeof setTimeout> | null;
  frame: number;
  /** The place Back, a pin or "you are here" just took the reader to. */
  revealedAt: number | null;
  split: Split | null;
  reopened: boolean;
  sections: { text: Text | null; list: Section[] };
  sectionsTimer: ReturnType<typeof setTimeout> | null;
  heads: { text: Text | null; list: { level: number; text: string; from: number }[]; timer: ReturnType<typeof setTimeout> | null };
}

interface Section {
  at: number;
  label: string;
  level: number;
}

const ways = new WeakMap<Doc, Way>();
const fromMain = Annotation.define<boolean>();
const fromSplit = Annotation.define<boolean>();

let trailHook: ((doc: Doc, at: number) => void) | null = null;

/** Back and Forward (in main.ts) hear about each new stop, with the place that came before. */
export function setTrailHook(fn: (doc: Doc, at: number) => void) {
  trailHook = fn;
}

// ---------------------------------------------------------------- setting up a document

function setup(doc: Doc): Way {
  let w = ways.get(doc);
  if (w) return w;
  const chip = h('nav', { class: 'way-here', hidden: true, 'aria-label': 'You are here' });
  doc.host.append(chip);
  w = { map: null, chip, chipSig: '', timer: null, frame: 0, revealedAt: null, split: null, reopened: false, sections: { text: null, list: [] }, sectionsTimer: null, heads: { text: null, list: [], timer: null } };
  ways.set(doc, w);
  const way = w;
  if (!isLarge(doc) && !isReader(doc)) {
    doc.handle.setSlot(
      'wayfinding',
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          mapPlaces(doc, (p) => u.changes.mapPos(p, 1));
          // The second view of side by side follows.
          const cm = way.split?.cm;
          if (cm) {
            for (const tr of u.transactions) {
              if (!tr.docChanged || tr.annotation(fromSplit)) continue;
              try {
                cm.dispatch({ changes: tr.changes, annotations: fromMain.of(true) });
              } catch {
                cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: doc.view.state.doc }, annotations: fromMain.of(true) });
              }
            }
          }
        }
        if (u.docChanged || u.viewportChanged || u.geometryChanged) schedule(doc);
      }),
    );
    doc.view.scrollDOM.addEventListener('scroll', () => schedule(doc), { passive: true });
  }
  // Any movement restarts the wait for a stop.
  for (const ev of ['wheel', 'keydown', 'mousedown', 'scroll']) doc.host.addEventListener(ev, () => moved(doc), { capture: true, passive: true });
  placesOf(doc);
  return w;
}

/** The text view gets its own map; a rich view (table, tree, log…) has one already. */
function syncMap(doc: Doc) {
  const w = setup(doc);
  const want = !richShown(doc) && !isLarge(doc);
  doc.host.classList.toggle('has-map', want);
  if (want && !w.map) {
    w.map = mapStrip({
      onSeek: (f) => {
        const s = doc.view.scrollDOM;
        s.scrollTop = f * (s.scrollHeight - s.clientHeight);
      },
      label: (f) => mapLabel(doc, f),
    });
    w.map.el.classList.add('way-map');
    doc.host.append(w.map.el);
  }
  if (w.map) w.map.el.hidden = !want;
  schedule(doc);
}

function schedule(doc: Doc) {
  const w = ways.get(doc);
  if (!w || w.frame) return;
  w.frame = requestAnimationFrame(() => {
    w.frame = 0;
    paint(doc);
  });
}

function paint(doc: Doc) {
  const w = ways.get(doc);
  if (!w || !doc.host.classList.contains('active')) return;
  if (w.map && !w.map.el.hidden) {
    const v = doc.view;
    const s = v.scrollDOM;
    const total = Math.max(1, s.scrollHeight);
    const height = Math.max(1, v.contentHeight);
    const frac = (pos: number) => v.lineBlockAt(Math.max(0, Math.min(pos, v.state.doc.length))).top / height;
    const list = sectionsOf(doc);
    const bands: MapBand[] = list.map((sec, i) => ({ from: frac(sec.at), to: i + 1 < list.length ? frac(list[i + 1].at) : 1, tone: i, label: sec.label }));
    w.map.update(s.scrollTop / total, s.clientHeight / total, wayMarks(doc, frac, `t:${Math.round(height)}`), bands);
  }
  paintChip(doc);
}

function mapLabel(doc: Doc, f: number): string {
  const v = doc.view;
  const block = v.lineBlockAtHeight(f * v.contentHeight);
  const line = v.state.doc.lineAt(block.from).number;
  const crumbs = textCrumbs(doc, block.from);
  return `Line ${line.toLocaleString()}${crumbs.length ? ' · ' + crumbs[crumbs.length - 1].label : ''}`;
}

// ---------------------------------------------------------------- sections and "you are here" in text

const DEF = /^(\s*)(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:static\s+)?(?:def|class|function\*?|fn|impl|struct|enum|trait|interface|type|func|module|namespace|object|record|sub|proc|macro_rules!)\s+([A-Za-z_$][\w$:<>.!]*)/;
const JS_METHOD = /^(\s*)(?:public\s+|private\s+|protected\s+|static\s+|async\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^={]+)?\{\s*$/;
const CONST_FN = /^(\s*)(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/;
const YAML_KEY = /^(\s*)(?:- )?([^\s#:][^:#]*?|"[^"]+"|'[^']+')\s*:(?:\s*(?:#.*)?$|\s+[|>][-+]?\s*$|\s+&\S+\s*$)/;
const JSON_KEY = /^(\s*)"((?:[^"\\]|\\.)*)"\s*:\s*[[{]\s*$/;
const XML_OPEN = /^(\s*)<([A-Za-z_][\w:.-]*)(?=[\s>])(?![^>]*\/>)[^<]*$/;
const INI_SECTION = /^\s*\[\[?([^\]]+)\]\]?\s*(?:[#;].*)?$/;

function indentOf(s: string): number {
  let n = 0;
  for (const ch of s) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

/**
 * A Markdown file's headings. Reading them means reading the whole file again, so in a big file
 * the headings from a moment ago serve while you type, and are read again after a pause.
 */
function headingsOf(doc: Doc): { level: number; text: string; from: number }[] {
  const w = setup(doc);
  const text = doc.view.state.doc;
  if (w.heads.text === text) return w.heads.list;
  if (w.heads.text && text.length > 200_000) {
    if (w.heads.timer) clearTimeout(w.heads.timer);
    w.heads.timer = setTimeout(() => {
      w.heads.timer = null;
      w.heads.text = null;
      schedule(doc);
    }, 700);
    return w.heads.list;
  }
  w.heads = { text, list: scanOf(doc.view.state).headings, timer: null };
  return w.heads.list;
}

/** The parts holding a place in the text: the headings, functions, keys or section it is in. */
function textCrumbs(doc: Doc, pos: number): Crumb[] {
  const state = doc.view.state;
  const d = state.doc;
  pos = Math.max(0, Math.min(pos, d.length));
  const kind = doc.kind;
  if (kind.id === 'markdown') {
    const stack: { level: number; label: string; at: number }[] = [];
    for (const hd of headingsOf(doc)) {
      if (hd.from > pos) break;
      while (stack.length && stack[stack.length - 1].level >= hd.level) stack.pop();
      stack.push({ level: hd.level, label: hd.text, at: hd.from });
    }
    return stack.map(({ label, at }) => ({ label, at }));
  }
  const lineNo = d.lineAt(pos).number;
  if (kind.id === 'diff') {
    for (let n = lineNo; n >= 1 && n > lineNo - 20000; n--) {
      const t = d.line(n).text;
      const m = /^diff --git a\/.* b\/(.*)$/.exec(t) ?? /^\+\+\+ (?:b\/)?(.*?)(?:\t.*)?$/.exec(t);
      if (m) return [{ label: m[1], at: d.line(n).from }];
    }
    return [];
  }
  if (kind.id === 'settings' && kind.syntax !== 'yaml') {
    for (let n = lineNo; n >= 1 && n > lineNo - 20000; n--) {
      const m = INI_SECTION.exec(d.line(n).text);
      if (m) return [{ label: m[1].trim(), at: d.line(n).from }];
    }
    return [];
  }
  const pattern = kind.id === 'code' ? 'code' : kind.id === 'settings' ? 'yaml' : kind.id === 'json' ? 'json' : kind.id === 'xml' || kind.id === 'html' || kind.id === 'svg' ? 'xml' : null;
  if (!pattern) return [];
  // Walk up: each line less indented than the last one kept, and of the right shape, holds the place.
  const out: Crumb[] = [];
  let line = d.line(lineNo);
  let limit = line.text.trim() ? indentOf(line.text) : Infinity;
  for (let n = lineNo - 1; n >= 1 && n > lineNo - 4000 && limit > 0; n--) {
    line = d.line(n);
    const t = line.text;
    if (!t.trim()) continue;
    const ind = indentOf(t);
    if (ind >= limit) continue;
    let name: string | null = null;
    if (pattern === 'code') {
      const m = DEF.exec(t) ?? CONST_FN.exec(t) ?? JS_METHOD.exec(t);
      if (m && !/^(if|for|while|switch|catch|return|else|do|try)$/.test(m[2])) name = m[2];
    } else if (pattern === 'yaml') name = YAML_KEY.exec(t)?.[2]?.replace(/^["']|["']$/g, '') ?? null;
    else if (pattern === 'json') name = JSON_KEY.exec(t)?.[2] ?? null;
    else name = XML_OPEN.exec(t)?.[2] ?? null;
    if (name) out.unshift({ label: name, at: line.from });
    limit = ind;
  }
  return out;
}

/** The file's sections, for the bands on the map. */
function sectionsOf(doc: Doc): Section[] {
  const w = setup(doc);
  const text = doc.view.state.doc;
  if (w.sections.text === text) return w.sections.list;
  // In a big file, typing does not wait for this: the bands from a moment ago are drawn until a pause.
  if (w.sections.text && text.length > 200_000) {
    if (w.sectionsTimer) clearTimeout(w.sectionsTimer);
    w.sectionsTimer = setTimeout(() => {
      w.sectionsTimer = null;
      w.sections.text = null;
      schedule(doc);
    }, 900);
    return w.sections.list;
  }
  let list: Section[] = [];
  const kind = doc.kind;
  if (kind.id === 'markdown') {
    list = headingsOf(doc).map((hd) => ({ at: Math.min(hd.from, text.length), label: hd.text, level: hd.level }));
  } else if (text.length < 6_000_000 && (kind.id === 'code' || kind.id === 'settings' || kind.id === 'diff')) {
    let from = 0;
    for (const t of text.iterLines()) {
      if (list.length >= 2000) break;
      const line = { from };
      from += t.length + 1;
      if (!t || t[0] === ' ' || t[0] === '\t') continue;
      let label: string | null = null;
      if (kind.id === 'code') label = DEF.exec(t)?.[2] ?? CONST_FN.exec(t)?.[2] ?? null;
      else if (kind.id === 'diff') label = /^diff --git a\/.* b\/(.*)$/.exec(t)?.[1] ?? null;
      else if (kind.syntax === 'yaml') label = YAML_KEY.exec(t)?.[2] ?? null;
      else label = INI_SECTION.exec(t)?.[1]?.trim() ?? null;
      if (label) list.push({ at: line.from, label, level: 1 });
    }
  }
  // The bands are the top level that has at least two parts (one title over the whole file is not a section).
  const levels = [...new Set(list.map((s) => s.level))].sort((a, b) => a - b);
  let keep = levels[0] ?? 1;
  for (const l of levels) {
    keep = l;
    if (list.filter((s) => s.level <= l).length >= 2) break;
  }
  list = list.filter((s) => s.level <= keep).slice(0, 600);
  w.sections = { text, list };
  return list;
}

export interface OutlineItem {
  at: number;
  label: string;
  /** 1 = top level. */
  level: number;
}

const outlines = new WeakMap<Text, OutlineItem[]>();
/** The last outline read for each file; in a big file it serves while you type. */
const lastOutline = new WeakMap<Doc, { list: OutlineItem[]; due: boolean; timer: ReturnType<typeof setTimeout> | null }>();

/**
 * The outline of a file that is not Markdown: functions and classes in code, keys in YAML and
 * JSON, sections in INI and TOML, elements in XML, headings in a web page, files in a diff, the
 * hours of a log. Empty for plain text, tables and very large files.
 */
export function outlineOf(doc: Doc): OutlineItem[] {
  if (isLarge(doc)) return [];
  // A PDF's bookmarks, a book's chapters: the view knows them.
  if (isReader(doc)) return richViewOf(doc)?.outline?.() ?? [];
  const text = doc.view.state.doc;
  const cached = outlines.get(text);
  if (cached) return cached;
  // A big file is read again only after a pause in typing; until then the outline from a moment
  // ago is shown (its places a few letters off at most).
  const last = lastOutline.get(doc);
  if (last && !last.due && text.length > 1_000_000) {
    if (last.timer) clearTimeout(last.timer);
    last.timer = setTimeout(() => {
      last.timer = null;
      last.due = true;
      emit('way:outline', doc);
    }, 1200);
    return last.list;
  }
  const out = readOutline(doc, text);
  outlines.set(text, out);
  lastOutline.set(doc, { list: out, due: false, timer: null });
  return out;
}

function readOutline(doc: Doc, text: Text): OutlineItem[] {
  const out: OutlineItem[] = [];
  const kind = doc.kind;
  const MAX = 3000;
  if (text.length > 8_000_000) return out;
  const indentLevel = (t: string, unit: number) => Math.min(4, Math.floor(indentOf(t) / unit) + 1);
  if (kind.id === 'html') {
    const s = text.toString();
    const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
    for (let m = re.exec(s); m && out.length < MAX; m = re.exec(s)) {
      const label = m[2].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (label) out.push({ at: m.index, label: label.slice(0, 120), level: +m[1] });
    }
  } else if (kind.id === 'log') {
    let hour = '';
    let from = 0;
    const re = /^\[?(\d{4}[-/.]\d{2}[-/.]\d{2})?[T _]?(\d{1,2}):\d{2}/;
    for (const t of text.iterLines()) {
      const at = from;
      from += t.length + 1;
      const m = re.exec(t);
      if (!m) continue;
      const key = (m[1] ?? '') + ' ' + m[2].padStart(2, '0');
      if (key !== hour) {
        hour = key;
        out.push({ at, label: `${m[1] ? m[1] + ' ' : ''}${m[2].padStart(2, '0')}:00`, level: 1 });
        if (out.length >= MAX) break;
      }
    }
  } else if (['code', 'diff', 'settings', 'json', 'xml', 'svg'].includes(kind.id)) {
    let from = 0;
    for (const t of text.iterLines()) {
      if (out.length >= MAX) break;
      const line = { from };
      from += t.length + 1;
      if (!t.trim()) continue;
      let item: { label: string; level: number } | null = null;
      if (kind.id === 'code') {
        const m = DEF.exec(t) ?? CONST_FN.exec(t);
        if (m && indentOf(t) <= 12) item = { label: m[2], level: indentLevel(t, 4) };
      } else if (kind.id === 'diff') {
        const m = /^diff --git a\/.* b\/(.*)$/.exec(t);
        if (m) item = { label: m[1], level: 1 };
        else if (/^@@ /.test(t)) {
          const hunk = /^@@[^@]*@@\s*(.*)$/.exec(t)?.[1]?.trim();
          if (hunk) item = { label: hunk.slice(0, 80), level: 2 };
        }
      } else if (kind.id === 'settings' && kind.syntax === 'yaml') {
        const m = YAML_KEY.exec(t);
        if (m && indentOf(t) <= 4) item = { label: m[2].replace(/^["']|["']$/g, ''), level: indentLevel(t, 2) };
      } else if (kind.id === 'settings') {
        const m = INI_SECTION.exec(t);
        if (m) item = { label: m[1].trim(), level: 1 };
      } else if (kind.id === 'json') {
        const m = JSON_KEY.exec(t);
        if (m && indentOf(t) <= 6) item = { label: m[2], level: indentLevel(t, 2) };
      } else if (kind.id === 'xml' || kind.id === 'svg') {
        const m = XML_OPEN.exec(t);
        if (m && indentOf(t) <= 6) item = { label: m[2], level: indentLevel(t, 2) };
      }
      if (item) out.push({ at: line.from, ...item });
    }
  }
  return out;
}

/** The position at the top of the text view (a little below the edge). */
function topPos(doc: Doc, down = 8): number {
  const v = doc.view;
  const r = v.scrollDOM.getBoundingClientRect();
  return v.lineBlockAtHeight(r.top + down - v.documentTop).from;
}

function crumbsNow(doc: Doc): Crumb[] {
  if (richShown(doc)) return richViewOf(doc)?.where?.() ?? [];
  const top = topPos(doc);
  const d = doc.view.state.doc;
  const topLine = d.lineAt(top).number;
  // Parts whose own first line is still in sight need no reminder.
  return textCrumbs(doc, top).filter((c) => c.at === undefined || d.lineAt(Math.min(c.at, d.length)).number < topLine);
}

function paintChip(doc: Doc) {
  const w = ways.get(doc);
  if (!w) return;
  const crumbs = doc.host.classList.contains('active') ? crumbsNow(doc) : [];
  // (A view that draws its own bars, as the PDF viewer does, says how tall they are.)
  const own = richShown(doc) ? Number(richViewOf(doc)?.el.dataset.topBar) || 0 : 0;
  const vbShown = !!(richShown(doc) && richViewOf(doc)?.el.querySelector<HTMLElement>('.vb:not([hidden])'));
  const sig = crumbs.map((c) => c.label + '@' + (c.at ?? '')).join('|') + '#' + own + (vbShown ? '+vb' : '');
  if (sig === w.chipSig) return;
  w.chipSig = sig;
  clear(w.chip);
  w.chip.hidden = !crumbs.length;
  if (!crumbs.length) return;
  // Below the bar of a table, tree or log; at the very top of the text.
  // (Below the value bar too, when it is shown: the chip sat over its right end, on the facts of
  // the value in hand, found in the UI sweep of 4 Dec 2026.)
  const view = richShown(doc) ? richViewOf(doc)?.el : null;
  const bar = view?.querySelector<HTMLElement>('.tv-bar') ?? null;
  const vbar = view?.querySelector<HTMLElement>('.vb') ?? null;
  const under = (bar?.offsetHeight ?? 0) + (vbar && !vbar.hidden ? vbar.offsetHeight : 0);
  w.chip.style.top = (own ? own + 8 : under ? under + 8 : 8) + 'px';
  crumbs.slice(-5).forEach((c, i) => {
    if (i) w.chip.append(h('span', { class: 'way-sep', 'aria-hidden': 'true' }, '›'));
    const label = c.label.length > 48 ? c.label.slice(0, 46) + '…' : c.label;
    w.chip.append(
      c.at === undefined
        ? h('span', { class: 'way-part' }, label)
        : h('button', { class: 'way-part', title: `Go to “${c.label}”`, onclick: () => revealPlace(doc, c.at!) }, label),
    );
  });
}

// ---------------------------------------------------------------- the trail

function moved(doc: Doc) {
  const w = ways.get(doc);
  if (!w) return;
  if (w.timer) clearTimeout(w.timer);
  w.timer = setTimeout(() => recordStop(doc), STOP_MS);
}

/** Two places count as one when they are this close (lines, or rows of a very large file). */
function near(doc: Doc): (a: number, b: number) => boolean {
  if (isLarge(doc)) return (a, b) => Math.abs(a - b) < 12;
  if (isReader(doc)) {
    const v = richViewOf(doc);
    return v?.near ? (a, b) => v.near!(a, b) : (a, b) => a === b;
  }
  const d = doc.view.state.doc;
  const lineOf = (p: number) => d.lineAt(Math.max(0, Math.min(p, d.length))).number;
  const screen = Math.max(8, Math.floor(doc.view.scrollDOM.clientHeight / Math.max(12, doc.view.defaultLineHeight) / 2));
  return (a, b) => Math.abs(lineOf(a) - lineOf(b)) < screen;
}

/** Where the reader is looking: a third of the way down the text, or the row at the top of a view. */
function hereOf(doc: Doc): number | null {
  if (richShown(doc)) return richViewOf(doc)?.here?.() ?? null;
  return topPos(doc, Math.min(120, doc.view.scrollDOM.clientHeight / 4));
}

function placeAt(doc: Doc, at: number): Place {
  let label = '';
  let text = '';
  if (isLarge(doc)) {
    // The number the view shows beside the row.
    const info = largeOf(doc)?.info;
    label = doc.kind.large === 'table' ? `Row ${(info?.header ? at : at + 1).toLocaleString()}` : `Line ${(at + 1).toLocaleString()}`;
  } else if (isReader(doc)) {
    // A page and a spot on it, a point in a book: the view names it ("Page 120 · Binary search").
    label = richViewOf(doc)?.placeLabel?.(at) ?? '';
  } else {
    const d = doc.view.state.doc;
    const line = d.lineAt(Math.max(0, Math.min(at, d.length)));
    text = line.text.trim().slice(0, 140);
    const crumbs = richShown(doc) ? (richViewOf(doc)?.where?.() ?? []) : textCrumbs(doc, at);
    label = crumbs.map((c) => c.label).join(' › ') || `Line ${line.number.toLocaleString()}`;
  }
  return { at, label, text, t: Date.now() };
}

function recordStop(doc: Doc) {
  const w = ways.get(doc);
  if (!w || doc !== active() || !doc.host.classList.contains('active')) return;
  const at = hereOf(doc);
  if (at === null || at === undefined) return;
  const isNear = near(doc);
  const prev = addStop(doc, placeAt(doc, at), isNear);
  // Arriving where Back, a pin or "you are here" took you is not a new step: Forward stays.
  const arrived = w.revealedAt !== null && isNear(w.revealedAt, at);
  if (!arrived) w.revealedAt = null;
  if (prev && !arrived) trailHook?.(doc, prev.at);
}

/** Keep the place a rich view shows (its own scroll position is known even while hidden). */
function keepPlace(doc: Doc) {
  const at = richViewOf(doc)?.here?.();
  if (at === null || at === undefined) return;
  addStop(doc, placeAt(doc, at), near(doc));
}

/**
 * The reader is about to be taken somewhere else in the same file (a link inside a book or a PDF
 * was clicked): where they are now is a step for Back at once, without waiting for them to have
 * stopped there for a while.
 */
export function jumpingFrom(doc: Doc) {
  if (!ways.get(doc)) return;
  const at = hereOf(doc);
  if (at === null || at === undefined) return;
  addStop(doc, placeAt(doc, at), near(doc));
  trailHook?.(doc, at);
}

/** Before the window closes: the place in the view shown now is kept, and written to disk. */
export async function keepPlacesBeforeClose() {
  const d = active();
  if (d && richShown(d)) keepPlace(d);
  await savePlacesNow();
  // Views that remember more than a place (a PDF: its size and layout too) write it now.
  await Promise.all(docs.map((x) => Promise.resolve(richViewOf(x)?.keepView?.()).catch(() => {})));
}

/** Where the reader is now, for Back and Forward. */
export function placeNow(doc: Doc): number {
  return hereOf(doc) ?? doc.view.state.selection.main.head;
}

/** Go to a place: the rich view shows it (unfolding, scrolling), or the text scrolls to it. */
export function revealPlace(doc: Doc, at: number) {
  const w = setup(doc);
  w.revealedAt = at;
  moved(doc);
  if (richShown(doc)) {
    const v = richViewOf(doc);
    v?.reveal?.(at);
    v?.focus();
    return;
  }
  if (isLarge(doc)) return;
  const pos = Math.max(0, Math.min(at, doc.view.state.doc.length));
  doc.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }) });
  doc.view.focus();
}

// ---------------------------------------------------------------- pins and "Where was that?"

function pinHere() {
  const doc = active();
  if (!doc) return;
  setup(doc);
  let at: number | null;
  if (!richShown(doc) && !isLarge(doc)) {
    // The line with the cursor when it is in sight, else the place being read.
    const head = doc.view.state.selection.main.head;
    const { from, to } = doc.view.viewport;
    const block = doc.view.lineBlockAt(head);
    const r = doc.view.scrollDOM.getBoundingClientRect();
    const y = block.top + doc.view.documentTop;
    at = head >= from && head <= to && y >= r.top && y <= r.bottom ? doc.view.state.doc.lineAt(head).from : hereOf(doc);
  } else at = hereOf(doc);
  if (at === null || at === undefined) return toast('There is nothing here to pin yet.');
  const place = placeAt(doc, at);
  const sameLine = isLarge(doc) ? (a: number, b: number) => a === b : isReader(doc) ? near(doc) : (a: number, b: number) => doc.view.state.doc.lineAt(Math.min(a, doc.view.state.doc.length)).number === doc.view.state.doc.lineAt(Math.min(b, doc.view.state.doc.length)).number;
  const added = togglePin(doc, place, sameLine);
  toast(added ? `Pinned: ${place.label}. Ctrl+Alt+L lists your pins.` : 'Pin taken away.');
}

function ago(t: number): string {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function placesList() {
  const doc = active();
  if (!doc) return;
  const p = placesOf(doc);
  const line = (x: Place) => (x.text ? ` — ${x.text.length > 70 ? x.text.slice(0, 68) + '…' : x.text}` : '');
  const items = [
    ...p.pins.map((x) => ({ label: `${x.label}${line(x)}`, icon: 'pin', hint: 'pin', search: x.text, run: () => revealPlace(doc, x.at) })),
    ...[...p.trail].reverse().map((x) => ({ label: `${x.label}${line(x)}`, icon: 'footprints', hint: ago(x.t), search: x.text, run: () => revealPlace(doc, x.at) })),
  ];
  if (!items.length) {
    toast('No places yet. Lampnote keeps the places you stop at to read; Ctrl+F2 pins the place you are at.');
    return;
  }
  openPalette({ placeholder: 'Where was that? Your pins, then the places you stopped at in this file', items });
}

/** Take away every pin in this file. */
function clearPins() {
  const doc = active();
  if (!doc) return;
  const p = placesOf(doc);
  for (const x of [...p.pins]) removePin(doc, x);
  toast('The pins in this file were taken away.');
}

// ---------------------------------------------------------------- marker pens

const PEN_NAMES = ['yellow', 'green', 'blue', 'pink', 'violet', 'orange'];
const highlights: Highlight[] = [];
let penFrame = 0;
let observer: MutationObserver | null = null;

function initPens() {
  if (typeof Highlight === 'undefined' || !('highlights' in CSS)) return;
  for (let i = 0; i < 6; i++) {
    const hl = new Highlight();
    highlights.push(hl);
    CSS.highlights.set(`pen-${i}`, hl);
  }
  observer = new MutationObserver(() => schedulePens());
}

function schedulePens() {
  if (!penFrame) penFrame = requestAnimationFrame(paintPens);
}

/** Light up the pens' words in what is on screen (only the visible rows exist, so this is cheap). */
function paintPens() {
  penFrame = 0;
  for (const hl of highlights) hl.clear();
  // The colours are in the page only while a pen is in use (see highlightStyles.ts for why).
  highlightStyles('pens', pens.length ? PEN_STYLES : null);
  const doc = active();
  if (!doc || !pens.length || !highlights.length) return;
  const skip = '.way-here, .map-strip, .tv-bar, .split-close, .cm-gutters, .tv-head, .tv-num, .lv-n, input, textarea';
  const walker = document.createTreeWalker(doc.host, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const words = pens.map((p) => ({ w: p.word.toLowerCase(), hl: highlights[p.color] }));
  let count = 0;
  for (let n = walker.nextNode(); n && count < 5000; n = walker.nextNode()) {
    const t = (n.nodeValue ?? '').toLowerCase();
    if (!t.trim()) continue;
    for (const { w, hl } of words) {
      for (let i = t.indexOf(w); i !== -1 && count < 5000; i = t.indexOf(w, i + w.length)) {
        const r = new Range();
        r.setStart(n, i);
        r.setEnd(n, i + w.length);
        hl.add(r);
        count++;
      }
    }
  }
}

function watchPens() {
  if (!observer) return;
  observer.disconnect();
  const doc = active();
  if (doc && pens.length) observer.observe(doc.host, { childList: true, subtree: true, characterData: true });
  schedulePens();
}

async function penWord() {
  const doc = active();
  if (!doc) return;
  let word = '';
  if (!richShown(doc) && !isLarge(doc)) {
    const s = doc.view.state;
    const sel = s.selection.main;
    if (!sel.empty) word = s.sliceDoc(sel.from, sel.to);
    else {
      const range = s.wordAt(sel.head);
      if (range) word = s.sliceDoc(range.from, range.to);
    }
  } else word = (isReader(doc) ? richViewOf(doc)?.selectedText?.() : '') || window.getSelection()?.toString() || '';
  word = word.trim();
  if (!word || word.includes('\n') || word.length > 80) {
    const asked = await promptDialog('Marker pen', 'A word to light up wherever it appears in the file (and on the map beside it).', word.split('\n')[0].slice(0, 80), 'Light it up');
    if (asked === null) return;
    word = asked.trim();
  }
  if (!word) return;
  const pen = togglePen(word);
  toast(pen ? `“${word}” is lit up in ${PEN_NAMES[pen.color]}. Do the same again to take the pen away.` : `“${word}” is no longer lit up.`);
}

// ---------------------------------------------------------------- side by side

function splitKey(doc: Doc): string {
  return `${doc.kind.id}:${richShown(doc) ? doc.handle.mode : 'text'}`;
}

async function openSplit(doc: Doc) {
  const w = setup(doc);
  if (isLarge(doc)) {
    toast('A very large file is read one part at a time, so it is not shown twice. Pins and "Where was that?" (Ctrl+Alt+L) move between its parts.');
    return;
  }
  closeSplit(doc);
  const close = h('button', { class: 'icon-btn split-close', title: 'Close the second view (Ctrl+Alt+\\)', onclick: () => closeSplit(doc) }, icon('x', 14));
  const pane = h('div', { class: 'split-pane' }, close);
  doc.host.append(pane);
  doc.host.classList.add('split');
  const sp: Split = { pane, cm: null, rich: null, key: splitKey(doc) };
  w.split = sp;
  const at = hereOf(doc);
  if (richShown(doc)) {
    const v = await makeRichView(doc);
    if (w.split !== sp) {
      v.destroy();
      return;
    }
    sp.rich = v;
    pane.append(v.el);
    v.setReadOnly?.(doc.handle.mode === 'read');
    if (at !== null) requestAnimationFrame(() => v.reveal?.(at));
  } else {
    sp.cm = secondEditor(doc, pane);
    if (at !== null) sp.cm.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, sp.cm.state.doc.length), { y: 'start' }) });
  }
  schedule(doc);
}

function closeSplit(doc: Doc) {
  const w = ways.get(doc);
  if (!w?.split) return;
  w.split.cm?.destroy();
  w.split.rich?.destroy();
  w.split.pane.remove();
  w.split = null;
  doc.host.classList.remove('split');
  schedule(doc);
}

/** A plain text view of the same document: its typing goes into the document (and its undo). */
function secondEditor(doc: Doc, parent: HTMLElement): EditorView {
  const kind = doc.kind;
  const lang = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: doc.view.state.doc,
      extensions: [
        lineNumbers(),
        drawSelection(),
        kind.prose ? EditorView.lineWrapping : [],
        keymap.of([
          { key: 'Mod-z', run: () => undo(doc.view) },
          { key: 'Mod-y', run: () => redo(doc.view) },
          { key: 'Mod-Shift-z', run: () => redo(doc.view) },
          ...defaultKeymap,
        ]),
        syntaxHighlighting(codeHighlight),
        syntaxHighlighting(sourceHighlight),
        EditorState.readOnly.of(doc.handle.mode === 'read'),
        EditorView.editorAttributes.of({ class: `split-editor mode-source kind-${kind.id} ${kind.prose ? 'kind-prose' : 'kind-mono'}` }),
        lang.of([]),
      ],
    }),
    dispatchTransactions: (trs, v) => {
      v.update(trs);
      for (const tr of trs) {
        if (!tr.docChanged || tr.annotation(fromMain)) continue;
        doc.view.dispatch({ changes: tr.changes, annotations: [fromSplit.of(true), Transaction.userEvent.of(tr.annotation(Transaction.userEvent) ?? 'input')] });
      }
    },
  });
  if (kind.id === 'markdown') view.dispatch({ effects: lang.reconfigure(markdown({ base: markdownLanguage })) });
  else
    languageFor(kind, doc.path ?? doc.title).then((ext) => {
      if (!view.dom.isConnected) return;
      view.dispatch({ effects: lang.reconfigure(ext) });
    });
  return view;
}

function toggleSplit() {
  const doc = active();
  if (!doc) return;
  if (ways.get(doc)?.split) closeSplit(doc);
  else openSplit(doc);
}

// ---------------------------------------------------------------- start

export function initWayfinding() {
  loadPlaces();
  initPens();

  on('doc:mode', (doc: Doc) => {
    syncMap(doc);
    const w = ways.get(doc);
    // Side by side follows the view: a table beside a table, the text beside the text.
    if (w?.split && w.split.key !== splitKey(doc)) openSplit(doc);
    schedule(doc);
  });
  let lastActive: Doc | null = null;
  on('doc:active', (doc: Doc | null) => {
    // Leaving a table, a tree or a log: its place is kept, so it opens there next time.
    if (lastActive && lastActive !== doc && richShown(lastActive)) keepPlace(lastActive);
    lastActive = doc;
    if (!doc) return;
    syncMap(doc);
    watchPens();
    schedule(doc);
  });
  window.addEventListener('beforeunload', () => {
    const d = active();
    if (d && richShown(d)) keepPlace(d);
    flushPlaces();
  });
  on('doc:changed', (doc: Doc) => {
    ways.get(doc)?.split?.rich?.refresh();
  });
  on('doc:closed', (doc: Doc) => {
    const w = ways.get(doc);
    if (!w) return;
    closeSplit(doc);
    if (w.timer) clearTimeout(w.timer);
  });
  on('rich:where', (doc: Doc) => paintChip(doc));
  on('places:changed', (doc: Doc) => schedule(doc));
  on('pens:changed', () => {
    watchPens();
    const doc = active();
    if (doc) schedule(doc);
  });
  // A table, a tree or a log opens where you left it (the text already does).
  on('rich:ready', (doc: Doc) => {
    const w = setup(doc);
    schedule(doc);
    if (w.reopened) return;
    w.reopened = true;
    const last = placesOf(doc).trail[placesOf(doc).trail.length - 1];
    if (last)
      requestAnimationFrame(() => {
        const v = richViewOf(doc);
        if (v?.restore) v.restore(last.at);
        else v?.reveal?.(last.at);
      });
  });

  register(
    { id: 'places.pin', title: 'Pin this place (or take the pin away)', group: 'View', keys: 'Ctrl+F2', when: () => !!active(), run: pinHere },
    { id: 'places.list', title: 'Where was that? (pins and places you stopped at)', group: 'View', keys: 'Ctrl+Alt+L', when: () => !!active(), run: placesList },
    { id: 'pens.toggle', title: 'Marker pen: light up this word everywhere', group: 'View', keys: 'Ctrl+Alt+H', when: () => !!active(), run: penWord },
    { id: 'pens.clear', title: 'Put the marker pens away', group: 'View', when: () => pens.length > 0, run: clearPens },
    { id: 'places.clearPins', title: 'Take away the pins in this file', group: 'View', when: () => !!active() && placesOf(active()!).pins.length > 0, run: clearPins },
    { id: 'view.split', title: 'Side by side: this file twice', group: 'View', keys: 'Ctrl+Alt+\\', when: () => !!active(), run: toggleSplit },
  );
}
