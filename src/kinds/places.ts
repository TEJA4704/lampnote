// The places Lampnote keeps for you in a file, so you are never lost in it:
//
// - the trail: where you stopped to read (a couple of seconds or more), newest last;
// - pins: places you marked yourself (Ctrl+F2);
// - marker pens: words you gave a colour, lit up wherever they appear.
//
// A place is a position in the file's text. In a very large file (opened in parts) it is a row
// number instead. Places are kept with Lampnote's private notes, never written into the file.

import type { Doc } from '../app/docs';
import { backend } from '../backend/api';
import { debounce, emit } from '../app/bus';
import { norm } from '../core/path';
import type { MapMark } from './views/mapStrip';
import { isLarge } from './large';
import { isReader } from './kinds';

export interface Place {
  /** Position in the text, or the row in a very large file. */
  at: number;
  /** Where it is, in words ("Orders › item 42", "Installing"). */
  label: string;
  /** A line of the text there, so it can be recognised and found again if the file changed. */
  text: string;
  /** When: for the trail, the last time you were there. */
  t: number;
}

interface DocPlaces {
  trail: Place[];
  pins: Place[];
  version: number;
}

const TRAIL_MAX = 40;
const PINS_MAX = 200;

const byDoc = new WeakMap<Doc, DocPlaces>();
let stored: Record<string, { trail: Place[]; pins: Place[]; t: number }> = {};
let loaded = false;

export async function loadPlaces() {
  if (loaded) return;
  loaded = true;
  const raw = (await backend().storeGet<typeof stored>('places').catch(() => null)) ?? {};
  for (const [k, v] of Object.entries(raw)) {
    if (!v || !Array.isArray(v.trail) || !Array.isArray(v.pins)) continue;
    const ok = (p: Place) => p && Number.isFinite(p.at) && typeof p.label === 'string' && typeof p.text === 'string';
    stored[k] = { trail: v.trail.filter(ok).slice(-TRAIL_MAX), pins: v.pins.filter(ok).slice(0, PINS_MAX), t: v.t || 0 };
  }
}

function write(): Promise<void> {
  const keys = Object.keys(stored);
  if (keys.length > 300) keys.sort((a, b) => stored[a].t - stored[b].t).slice(0, keys.length - 300).forEach((k) => delete stored[k]);
  return backend().storeSet('places', stored).catch(() => {});
}
const persist = debounce(() => void write(), 800);

/** Write what is waiting now (the window is closing). */
export function flushPlaces() {
  persist.flush();
}

/** Write the places now and wait until they are on disk (before the window closes). */
export async function savePlacesNow() {
  persist.cancel();
  await write();
}

/** The places of an open document (read from the private store the first time). */
export function placesOf(doc: Doc): DocPlaces {
  let p = byDoc.get(doc);
  if (!p) {
    p = { trail: [], pins: [], version: 0 };
    byDoc.set(doc, p);
    const saved = doc.path ? stored[norm(doc.path)] : undefined;
    if (saved) {
      p.trail = saved.trail.map((x) => ({ ...x, at: reanchor(doc, x) }));
      p.pins = saved.pins.map((x) => ({ ...x, at: reanchor(doc, x) }));
    }
  }
  return p;
}

/** The file changed since a place was kept: find its line again, nearest to where it was. */
function reanchor(doc: Doc, p: Place): number {
  if (isLarge(doc) || isReader(doc)) return p.at;
  const d = doc.view.state.doc;
  const at = Math.max(0, Math.min(p.at, d.length));
  const want = p.text.trim();
  if (!want) return at;
  const line = d.lineAt(at);
  if (line.text.trim() === want) return line.from;
  if (d.length > 8_000_000) return at;
  const text = d.toString();
  let best = -1;
  for (let i = text.indexOf(want); i !== -1; i = text.indexOf(want, i + 1)) {
    if (best < 0 || Math.abs(i - at) < Math.abs(best - at)) best = i;
    if (i > at && best >= 0) break;
  }
  return best >= 0 ? d.lineAt(best).from : at;
}

export function changed(doc: Doc) {
  const p = placesOf(doc);
  p.version++;
  if (doc.path) {
    stored[norm(doc.path)] = { trail: p.trail.slice(-TRAIL_MAX), pins: p.pins.slice(0, PINS_MAX), t: Date.now() };
    persist();
  }
  emit('places:changed', doc);
}

/** The text was edited: places move with it. */
export function mapPlaces(doc: Doc, map: (pos: number) => number) {
  const p = byDoc.get(doc);
  if (!p) return;
  for (const x of p.trail) x.at = map(x.at);
  for (const x of p.pins) x.at = map(x.at);
  p.version++;
}

/** A stop on the trail. Places close to the last one only refresh it. */
export function addStop(doc: Doc, place: Place, near: (a: number, b: number) => boolean): Place | null {
  const p = placesOf(doc);
  const last = p.trail[p.trail.length - 1];
  if (last && near(last.at, place.at)) {
    last.t = place.t;
    return null;
  }
  // Coming back to an older stop moves it to the end, rather than adding it twice.
  const again = p.trail.findIndex((x) => near(x.at, place.at));
  if (again >= 0) p.trail.splice(again, 1);
  p.trail.push(place);
  if (p.trail.length > TRAIL_MAX) p.trail.shift();
  changed(doc);
  return last ?? null;
}

/** Pin the place, or unpin it when a pin is already there. Returns true when a pin was added. */
export function togglePin(doc: Doc, place: Place, near: (a: number, b: number) => boolean): boolean {
  const p = placesOf(doc);
  const i = p.pins.findIndex((x) => near(x.at, place.at));
  if (i >= 0) {
    p.pins.splice(i, 1);
    changed(doc);
    return false;
  }
  p.pins.push(place);
  p.pins.sort((a, b) => a.at - b.at);
  changed(doc);
  return true;
}

export function removePin(doc: Doc, pin: Place) {
  const p = placesOf(doc);
  const i = p.pins.indexOf(pin);
  if (i >= 0) p.pins.splice(i, 1);
  changed(doc);
}

// ---------------------------------------------------------------- marker pens

export interface Pen {
  word: string;
  /** 0 to 5: the pen's colour. */
  color: number;
}
export const PEN_COLORS = 6;
export const pens: Pen[] = [];
export let pensVersion = 0;

export function togglePen(word: string): Pen | null {
  const w = word.trim();
  if (!w) return null;
  const i = pens.findIndex((p) => p.word.toLowerCase() === w.toLowerCase());
  if (i >= 0) {
    pens.splice(i, 1);
    pensVersion++;
    emit('pens:changed');
    return null;
  }
  const used = new Set(pens.map((p) => p.color));
  let color = 0;
  while (used.has(color) && color < PEN_COLORS - 1) color++;
  if (pens.length >= PEN_COLORS) pens.shift();
  const pen = { word: w, color };
  pens.push(pen);
  pensVersion++;
  emit('pens:changed');
  return pen;
}

export function clearPens() {
  if (!pens.length) return;
  pens.length = 0;
  pensVersion++;
  emit('pens:changed');
}

export function penColor(i: number): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--pen-${i}`).trim() || '#d9a400';
}

/** Where a pen's word appears in the text (up to a limit), as text positions. */
export function penHits(text: string, word: string, limit = 3000): number[] {
  const out: number[] = [];
  const hay = text.toLowerCase();
  const needle = word.toLowerCase();
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i !== -1 && out.length < limit; i = hay.indexOf(needle, i + needle.length)) out.push(i);
  return out;
}

// ---------------------------------------------------------------- marks for a view's map

const markCache = new WeakMap<Doc, { key: string; text: unknown; marks: MapMark[] }>();

/**
 * Pins, trail and marker-pen marks for a view's scroll map. `fraction` turns a place into a
 * height on the map (0 to 1), or null when the place is not shown. `key` changes when the
 * view's own layout changes (rows filtered, sorted…).
 */
export function wayMarks(doc: Doc, fraction: (place: number) => number | null, key: string): MapMark[] {
  const p = placesOf(doc);
  const text = doc.view.state.doc;
  const full = `${key}|${p.version}|${pensVersion}|${text.length}`;
  const cached = markCache.get(doc);
  if (cached && cached.key === full && cached.text === text) return cached.marks;
  const marks: MapMark[] = [];
  for (const x of p.trail) {
    const f = fraction(x.at);
    if (f !== null) marks.push({ at: f, kind: 'trail' });
  }
  for (const x of p.pins) {
    const f = fraction(x.at);
    if (f !== null) marks.push({ at: f, kind: 'pin' });
  }
  if (pens.length && !isLarge(doc) && !isReader(doc) && text.length < 20_000_000) {
    const s = text.toString();
    for (const pen of pens) {
      const color = penColor(pen.color);
      let lastF = -1;
      for (const at of penHits(s, pen.word)) {
        const f = fraction(at);
        // Marks closer than a pixel or so add nothing.
        if (f === null || f - lastF < 0.0015) continue;
        lastF = f;
        marks.push({ at: f, kind: 'pen', color });
      }
    }
  }
  markCache.set(doc, { key: full, text, marks });
  return marks;
}
