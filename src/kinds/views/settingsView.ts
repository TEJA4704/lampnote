// The settings sheet, for YAML, TOML, INI, .properties, .env and their relatives.
//
// Each section is a card; each setting is a row with its name, its value and the comment
// written above it. On/off values are switches. Values whose names say they are secret
// (password, token, key…) are shown as dots until asked. A change rewrites the value's
// characters only: comments, blank lines and the order of everything else stay as they are,
// which most programs that save settings do not manage.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { clear, h, icon } from '../../ui/dom';
import { toast } from '../../ui/overlays';
import type { RichView } from '../host';
import { mapStrip, type MapBand } from './mapStrip';
import { wayMarks } from '../places';
import { SECRET } from '../secrets';

type Syntax = 'yaml' | 'toml' | 'ini' | 'properties' | 'env';

interface Setting {
  /** Shown name: the key, with the path inside its section for nested YAML. */
  path: string[];
  key: string;
  /** The value as written (quotes included) and where. */
  raw: string;
  from: number;
  to: number;
  /** The value as meant (quotes taken off). */
  value: string;
  quote: '' | '"' | "'";
  note: string;
  line: number;
  /** A multi-line value (YAML block, TOML multi-line string or array): shown, edited in Source. */
  multi: boolean;
}

interface Section {
  name: string;
  note: string;
  line: number;
  settings: Setting[];
}

const BOOL = /^(true|false|yes|no|on|off)$/i;

function unquote(raw: string): { value: string; quote: '' | '"' | "'" } {
  const t = raw.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t.endsWith(t[0])) {
    const q = t[0] as '"' | "'";
    const body = t.slice(1, -1);
    return { value: q === '"' ? body.replace(/\\(["\\nrt])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c as 'n'] ?? c) : body.replace(/''/g, "'"), quote: q };
  }
  return { value: t, quote: '' };
}

/** Where an unquoted value ends: before a comment that follows it. */
function valueEnd(line: string, from: number, syntax: Syntax): number {
  const rest = line.slice(from);
  const q = rest.trimStart()[0];
  if (q === '"' || q === "'") {
    const start = from + rest.indexOf(q);
    let i = start + 1;
    while (i < line.length && line[i] !== q) i += line[i] === '\\' && q === '"' ? 2 : 1;
    return Math.min(line.length, i + 1);
  }
  const hash = syntax === 'ini' || syntax === 'properties' ? -1 : rest.search(/\s#/);
  const end = hash >= 0 ? from + hash : line.length;
  let e = end;
  while (e > from && /\s/.test(line[e - 1])) e--;
  return e;
}

export function parseSettings(text: string, syntax: Syntax): Section[] {
  const lines = text.split('\n');
  const sections: Section[] = [{ name: '', note: '', line: 0, settings: [] }];
  let pending: string[] = [];
  let offset = 0;
  const yamlStack: { indent: number; key: string }[] = [];
  let skipUntil = -1;
  lines.forEach((full, n) => {
    const line = full.replace(/\r$/, '');
    const at = offset;
    offset += full.length + 1;
    if (n <= skipUntil) return;
    const trimmed = line.trim();
    if (!trimmed) {
      pending = [];
      return;
    }
    const comment = syntax === 'ini' ? /^[;#]\s?(.*)$/.exec(trimmed) : syntax === 'properties' ? /^[#!]\s?(.*)$/.exec(trimmed) : /^#\s?(.*)$/.exec(trimmed);
    if (comment) {
      pending.push(comment[1]);
      return;
    }
    // Sections.
    if (syntax !== 'yaml' && syntax !== 'env') {
      const sec = /^\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(trimmed);
      if (sec) {
        sections.push({ name: sec[1], note: pending.join(' '), line: n, settings: [] });
        pending = [];
        return;
      }
    }
    if (syntax === 'yaml') {
      if (trimmed === '---' || trimmed === '...') return;
      const indent = line.length - line.trimStart().length;
      while (yamlStack.length && yamlStack[yamlStack.length - 1].indent >= indent) yamlStack.pop();
      const m = /^(\s*)(-\s+)?([^:#\s][^:#]*?|"[^"]*"|'[^']*'):(\s+|$)(.*)$/.exec(line);
      const item = /^(\s*)-\s+(.*)$/.exec(line);
      if (m) {
        const key = unquote(m[3]).value;
        const rest = m[5];
        const vFrom = line.length - rest.length;
        const parentPath = yamlStack.map((s) => s.key);
        if (!rest || rest.startsWith('#')) {
          // A mapping that holds more: a new level (and, at the top, a new section).
          if (indent === 0 && !m[2]) {
            sections.push({ name: key, note: pending.join(' '), line: n, settings: [] });
            yamlStack.length = 0;
          }
          yamlStack.push({ indent: m[2] ? indent + m[2].length : indent, key });
          pending = [];
          return;
        }
        const block = /^[|>][-+]?\d*\s*(#.*)?$/.test(rest);
        let to = at + valueEnd(line, vFrom, syntax);
        let raw = line.slice(vFrom, to - at);
        if (block) {
          // A block of text: the indented lines that follow.
          let k = n + 1;
          while (k < lines.length && (!lines[k].trim() || lines[k].length - lines[k].trimStart().length > indent)) k++;
          skipUntil = k - 1;
          raw = lines.slice(n + 1, k).map((l) => l.slice(indent + 2)).join('\n').replace(/\s+$/, '');
          to = at + line.length;
        }
        const { value, quote } = block ? { value: raw, quote: '' as const } : unquote(raw);
        const sec = sections[sections.length - 1];
        const path = sec.name && parentPath[0] === sec.name ? parentPath.slice(1) : parentPath;
        sec.settings.push({ path, key, raw, from: at + vFrom, to, value, quote, note: pending.join(' '), line: n, multi: block });
        pending = [];
        return;
      }
      if (item) {
        const sec = sections[sections.length - 1];
        const vFrom = line.length - item[2].length;
        const to = at + valueEnd(line, vFrom, syntax);
        const raw = line.slice(vFrom, to - at);
        const parentPath = yamlStack.map((s) => s.key);
        const path = sec.name && parentPath[0] === sec.name ? parentPath.slice(1) : parentPath;
        const index = sec.settings.filter((s) => s.path.join('.') === path.join('.') && s.key.startsWith('•')).length;
        sec.settings.push({ path, key: '• ' + (index + 1), raw, from: at + vFrom, to, ...unquote(raw), note: pending.join(' '), line: n, multi: false });
        pending = [];
      }
      return;
    }
    // key = value (toml, ini, env), key: value or key=value (properties).
    const re = syntax === 'properties' ? /^(\s*)([^=:\s]+)\s*[=:]\s*(.*)$/ : syntax === 'env' ? /^(\s*)(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s?(.*)$/ : /^(\s*)([^=]+?)\s*=\s*(.*)$/;
    const m = re.exec(line);
    if (!m) return;
    const vFrom = line.length - m[3].length;
    let to = at + valueEnd(line, vFrom, syntax);
    let raw = line.slice(vFrom, to - at);
    let multi = false;
    // TOML: multi-line strings and arrays that go on over several lines.
    if (syntax === 'toml' && (raw.startsWith('"""') || raw.startsWith("'''") || (raw.startsWith('[') && !raw.trimEnd().endsWith(']')))) {
      const close = raw.startsWith('[') ? ']' : raw.slice(0, 3);
      let k = n;
      let end = -1;
      let pos = at + vFrom + (raw.startsWith('[') ? 1 : 3);
      const all = lines.join('\n');
      end = all.indexOf(close, pos - 0 + 0);
      while (end >= 0 && close === ']' && all.slice(pos, end).split('[').length > all.slice(pos, end).split(']').length) end = all.indexOf(']', end + 1);
      if (end >= 0) {
        to = end + close.length;
        raw = all.slice(at + vFrom, to);
        multi = raw.includes('\n');
        k = all.slice(0, to).split('\n').length - 1;
        skipUntil = k;
      }
      void pos;
    }
    const key = unquote(m[2]).value;
    const { value, quote } = multi ? { value: raw, quote: '' as const } : unquote(raw);
    sections[sections.length - 1].settings.push({ path: [], key, raw, from: at + vFrom, to, value, quote, note: pending.join(' '), line: n, multi });
    pending = [];
  });
  return sections.filter((s) => s.settings.length || s.name);
}

/** The text to write for a new value, in the style the old one was written. */
function writeValue(s: Setting, next: string, syntax: Syntax): string {
  if (s.quote === '"') return '"' + next.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
  if (s.quote === "'") return syntax === 'yaml' ? "'" + next.replace(/'/g, "''") + "'" : "'" + next + "'";
  if (syntax === 'toml') {
    // TOML: numbers, true/false, dates and arrays stay bare; text gets quotes.
    if (/^[-+]?(\d[\d_]*(\.\d+)?([eE][-+]?\d+)?|0x[\da-fA-F_]+|inf|nan)$/.test(next) || /^(true|false)$/.test(next) || /^\d{4}-\d{2}-\d{2}/.test(next) || /^\[.*\]$/.test(next)) return next;
    return JSON.stringify(next);
  }
  if (syntax === 'yaml') {
    // A value YAML would read as something else than the text typed is written in quotes:
    // one that starts with a special character, holds ": " or " #", is empty, or reads as
    // yes/no/null where the old value was text.
    const special = /^[\s&*!|>'"%@`#,[\]{}?-]|: | #|\s$|^$/.test(next);
    const readsAsOther = /^(true|false|yes|no|on|off|null|~)$/i.test(next) && !BOOL.test(s.value);
    if (special || readsAsOther) return JSON.stringify(next);
  }
  if (syntax === 'env' && /[\s#"'$]/.test(next)) return JSON.stringify(next);
  return next;
}

function flip(value: string): string {
  const pairs: Record<string, string> = { true: 'false', false: 'true', yes: 'no', no: 'yes', on: 'off', off: 'on' };
  const lower = value.toLowerCase();
  const out = pairs[lower] ?? value;
  // Keep the way it was written: True, TRUE, true.
  if (value === value.toUpperCase()) return out.toUpperCase();
  if (value[0] === value[0].toUpperCase()) return out[0].toUpperCase() + out.slice(1);
  return out;
}

export function createSettingsView(doc: Doc): RichView {
  const syntax = (doc.kind.syntax ?? 'ini') as Syntax;
  let sections: Section[] = [];
  let text = '';
  let query = '';
  let readOnly = false;
  const revealed = new Set<string>();
  let activeKey = '';

  const filterInput = h('input', { class: 'tv-filter', type: 'search', placeholder: 'Show only settings with…', spellcheck: 'false', 'aria-label': 'Filter settings' }) as HTMLInputElement;
  const statusText = h('span', { class: 'tv-status' });
  const bar = h('div', { class: 'tv-bar' }, h('div', { class: 'tv-find' }, icon('filter', 14), filterInput), h('span', { class: 'grow' }), statusText);
  const sheet = h('div', { class: 'sheet', tabindex: '0' });
  const scroller = h('div', { class: 'sheet-scroller' }, sheet);
  const map = mapStrip({ onSeek: (f) => (scroller.scrollTop = f * (scroller.scrollHeight - scroller.clientHeight)), label: (f) => sectionAt(f) });
  const body = h('div', { class: 'tv-body' }, scroller, map.el);
  const el = h('div', { class: 'tv sheet-view' }, bar, body);

  function sectionAt(f: number): string {
    const y = f * scroller.scrollHeight;
    let name = '';
    for (const card of sheet.querySelectorAll<HTMLElement>('.sheet-card')) if (card.offsetTop <= y) name = card.dataset.name ?? '';
    return name || 'Top';
  }

  function render() {
    text = doc.view.state.doc.toString();
    sections = parseSettings(text, syntax);
    clear(sheet);
    const q = query.toLowerCase();
    let count = 0;
    for (const s of sections) {
      const rows = s.settings.filter((x) => !q || x.key.toLowerCase().includes(q) || x.value.toLowerCase().includes(q) || x.path.join('.').toLowerCase().includes(q) || x.note.toLowerCase().includes(q));
      if (q && !rows.length) continue;
      count += rows.length;
      const card = h('section', { class: 'sheet-card', 'data-name': s.name || 'Top' }, s.name ? h('h3', { class: 'sheet-title' }, s.name) : null, s.note ? h('p', { class: 'sheet-note' }, s.note) : null);
      let lastPath = '';
      for (const set of rows) {
        const p = set.path.join(' › ');
        if (p && p !== lastPath) card.append(h('div', { class: 'sheet-sub' }, p));
        lastPath = p;
        card.append(row(set));
      }
      sheet.append(card);
    }
    if (!count) sheet.append(h('p', { class: 'side-empty' }, q ? 'No setting matches.' : 'No settings were found in this file. The Source view shows it as it is.'));
    const named = sections.filter((s) => s.name).length || 1;
    const total = sections.reduce((n, s) => n + s.settings.length, 0);
    statusText.textContent = `${total} setting${total === 1 ? '' : 's'} in ${named} section${named === 1 ? '' : 's'}`;
    paintMap();
  }

  let lastWhere = '';
  function paintMap() {
    requestAnimationFrame(() => {
      const total = Math.max(1, scroller.scrollHeight);
      const bands: MapBand[] = [...sheet.querySelectorAll<HTMLElement>('.sheet-card')].map((c, i) => ({ from: c.offsetTop / total, to: (c.offsetTop + c.offsetHeight) / total, tone: i, label: c.dataset.name }));
      map.update(scroller.scrollTop / total, scroller.clientHeight / total, wayMarks(doc, wayFraction, `${total}:${query}:${text.length}`), bands);
      const w = topRow()?.dataset.id ?? '';
      if (w !== lastWhere) {
        lastWhere = w;
        emit('rich:where', doc);
      }
    });
  }
  scroller.addEventListener('scroll', paintMap);
  // Pins, the trail and marker pens show on the map.
  const offWay = [on('places:changed', (d: Doc) => d === doc && paintMap()), on('pens:changed', paintMap)];
  new ResizeObserver(paintMap).observe(scroller);

  function row(set: Setting): HTMLElement {
    const id = `${set.line}:${set.key}`;
    const secret = SECRET.test(set.key) && !!set.value && !revealed.has(id);
    const valueEl = h('span', { class: 'sheet-val' + (BOOL.test(set.value) ? ' bool' : /^-?\d/.test(set.value) ? ' num' : '') + (set.multi ? ' multi' : '') + (!set.value ? ' empty' : '') });
    if (BOOL.test(set.value) && !set.multi) {
      const on = /^(true|yes|on)$/i.test(set.value);
      const sw = h('button', { class: 'sheet-switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(on), title: `${set.value}: click to change`, onclick: () => setValue(set, flip(set.value)) }, h('span', null));
      valueEl.append(sw, h('span', { class: 'muted' }, set.value));
    } else if (secret) {
      valueEl.append(h('span', { class: 'sheet-secret' }, '•'.repeat(Math.min(12, Math.max(6, set.value.length)))), h('button', { class: 'icon-btn', title: 'Show the value', onclick: () => { revealed.add(id); render(); } }, icon('eye', 14)));
    } else valueEl.append(set.value || '(empty)');
    const r = h(
      'div',
      {
        class: 'sheet-row' + (activeKey === id ? ' here' : ''),
        'data-id': id,
        'data-from': String(set.from),
        'data-path': set.path.join(' › '),
        title: set.multi ? 'Several lines: change it in the Source view' : 'Double-click to change',
      },
      h('div', { class: 'sheet-key' }, h('span', null, set.key), set.note ? h('span', { class: 'sheet-keynote' }, set.note) : null),
      valueEl,
    );
    r.addEventListener('click', () => {
      activeKey = id;
      sheet.querySelectorAll('.sheet-row.here').forEach((x) => x.classList.remove('here'));
      r.classList.add('here');
      emit('rich:where', doc);
    });
    r.addEventListener('dblclick', () => editRow(set, r, secret));
    return r;
  }

  function setValue(set: Setting, next: string) {
    if (readOnly) return toast('This is the reading view. Switch to the sheet to change settings.');
    if (set.multi) return toast('This value spans several lines. Change it in the Source view.');
    doc.view.dispatch({ changes: { from: set.from, to: set.to, insert: writeValue(set, next, syntax) }, userEvent: 'input.settings' });
  }

  function editRow(set: Setting, r: HTMLElement, secret: boolean) {
    if (readOnly || set.multi || BOOL.test(set.value)) return;
    if (secret) {
      revealed.add(`${set.line}:${set.key}`);
    }
    const input = h('input', { class: 'sheet-edit', spellcheck: 'false', value: set.value }) as HTMLInputElement;
    const v = r.querySelector('.sheet-val')!;
    v.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save && input.value !== set.value) setValue(set, input.value);
      else render();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  }

  filterInput.addEventListener('input', () => {
    query = filterInput.value.trim();
    render();
  });
  filterInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      filterInput.value = query = '';
      render();
    }
  });

  render();
  return {
    el,
    refresh() {
      if (doc.view.state.doc.toString() !== text) render();
    },
    setReadOnly(ro) {
      readOnly = ro;
    },
    focus() {
      requestAnimationFrame(() => sheet.focus());
    },
    find() {
      filterInput.focus();
      filterInput.select();
      return true;
    },
    destroy() {
      offWay.forEach((f) => f());
    },
    // The section (and the nesting inside it) of the setting at the top, once its title has scrolled away.
    where() {
      const r = topRow();
      if (!r) return [];
      const card = r.closest<HTMLElement>('.sheet-card');
      if (!card || card.getBoundingClientRect().top >= scroller.getBoundingClientRect().top - 4) return [];
      const first = card.querySelector<HTMLElement>('.sheet-row');
      const out: { label: string; at?: number }[] = [{ label: card.dataset.name ?? '', at: first ? Number(first.dataset.from) : undefined }];
      if (r.dataset.path) out.push({ label: r.dataset.path });
      return out.filter((c) => c.label);
    },
    here() {
      const r = topRow();
      return r ? Number(r.dataset.from) : null;
    },
    reveal(pos: number) {
      let r = rowFor(pos);
      if (!r && query) {
        query = '';
        filterInput.value = '';
        render();
        r = rowFor(pos);
      }
      if (!r) return;
      scroller.scrollTop += r.getBoundingClientRect().top - scroller.getBoundingClientRect().top - Math.min(scroller.clientHeight / 3, 90);
      sheet.querySelectorAll('.sheet-row.here').forEach((x) => x.classList.remove('here'));
      r.classList.add('here');
      activeKey = r.dataset.id ?? '';
    },
  } as RichView;

  /** The first setting at least partly in sight. */
  function topRow(): HTMLElement | null {
    const y = scroller.getBoundingClientRect().top + 2;
    for (const r of sheet.querySelectorAll<HTMLElement>('.sheet-row')) if (r.getBoundingClientRect().bottom > y) return r;
    return null;
  }
  /** The setting holding a place in the text: the last one starting at or before it. */
  function rowFor(pos: number): HTMLElement | null {
    let found: HTMLElement | null = null;
    for (const r of sheet.querySelectorAll<HTMLElement>('.sheet-row')) {
      if (Number(r.dataset.from) <= pos) found = r;
      else break;
    }
    return found ?? sheet.querySelector<HTMLElement>('.sheet-row');
  }
  function wayFraction(pos: number): number | null {
    const r = rowFor(pos);
    if (!r) return null;
    const y = r.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
    return Math.max(0, y) / Math.max(1, scroller.scrollHeight);
  }
}
