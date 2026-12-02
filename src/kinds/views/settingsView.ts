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
import { valueBar } from './valueBar';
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
  /** Double-quoted, with escapes that are shown and written back as they are. */
  rawEsc?: boolean;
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

/**
 * Whether a backslash inside double quotes starts an escape (\n, \", \\). True for YAML, TOML and
 * .env files. Not for INI and .properties files: there a backslash is a backslash, and Windows
 * paths ("C:\temp\new") are common.
 */
const escapes = (syntax: Syntax) => syntax === 'yaml' || syntax === 'toml' || syntax === 'env';

function unquote(raw: string, syntax: Syntax): { value: string; quote: '' | '"' | "'"; rawEsc?: boolean } {
  const t = raw.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t.endsWith(t[0])) {
    const q = t[0] as '"' | "'";
    const body = t.slice(1, -1);
    if (q === '"') {
      if (!escapes(syntax)) return { value: body, quote: q };
      // Escapes beyond the plain ones (\u00e9, \x41, \e…) are shown and written back exactly as
      // they are: turning some of them and not others could not be undone when writing.
      if (/\\[^"\\nrt]/.test(body)) return { value: body, quote: q, rawEsc: true };
      return { value: body.replace(/\\(["\\nrt])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c as 'n'] ?? c), quote: q };
    }
    // Only YAML writes a quote inside single quotes by doubling it.
    return { value: syntax === 'yaml' ? body.replace(/''/g, "'") : body, quote: q };
  }
  return { value: t, quote: '' };
}

/** Where a value ends: at its closing quote, or before a comment that follows it. */
function valueEnd(line: string, from: number, syntax: Syntax): number {
  const rest = line.slice(from);
  const q = rest.trimStart()[0];
  if (q === '"' || q === "'") {
    const start = from + rest.indexOf(q);
    let i = start + 1;
    for (; i < line.length; i++) {
      const c = line[i];
      if (q === '"' && c === '\\' && escapes(syntax)) i++;
      else if (c === q) {
        // YAML: '' inside single quotes is one quote, not the end.
        if (q === "'" && syntax === 'yaml' && line[i + 1] === "'") i++;
        else break;
      }
    }
    // Words after the closing quote ("C:\x.exe" --flag): the value is the whole line, quotes and
    // all, not only its quoted start.
    const after = line.slice(i + 1);
    const commentOnly = !after.trim() || (syntax === 'ini' ? /^\s*[;#]/.test(after) : syntax === 'properties' ? false : /^\s+#/.test(after));
    if (i < line.length && commentOnly) return i + 1;
    if (i >= line.length) return line.length;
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
        const key = unquote(m[3], syntax).value;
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
        const { value, quote, rawEsc } = block ? { value: raw, quote: '' as const, rawEsc: false } : unquote(raw, syntax);
        const sec = sections[sections.length - 1];
        const path = sec.name && parentPath[0] === sec.name ? parentPath.slice(1) : parentPath;
        sec.settings.push({ path, key, raw, from: at + vFrom, to, value, quote, rawEsc, note: pending.join(' '), line: n, multi: block });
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
        sec.settings.push({ path, key: '• ' + (index + 1), raw, from: at + vFrom, to, ...unquote(raw, syntax), note: pending.join(' '), line: n, multi: false });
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
    const key = unquote(m[2], syntax).value;
    const { value, quote, rawEsc } = multi ? { value: raw, quote: '' as const, rawEsc: false } : unquote(raw, syntax);
    sections[sections.length - 1].settings.push({ path: [], key, raw, from: at + vFrom, to, value, quote, rawEsc, note: pending.join(' '), line: n, multi });
    pending = [];
  });
  return sections.filter((s) => s.settings.length || s.name);
}

/** The text to write for a new value, in the style the old one was written. */
function writeValue(s: Setting, next: string, syntax: Syntax): string {
  const escaped = () => '"' + next.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
  if (s.quote === '"' && s.rawEsc) return '"' + next.replace(/\\?"/g, (m) => (m.length === 2 ? m : '\\"')) + '"';
  if (s.quote === '"') return escapes(syntax) ? escaped() : '"' + next + '"';
  if (s.quote === "'") {
    if (syntax === 'yaml') return "'" + next.replace(/'/g, "''") + "'";
    // TOML and .env: single quotes cannot hold a single quote, so such a value moves to double quotes.
    if (next.includes("'") && escapes(syntax)) return escaped();
    return "'" + next + "'";
  }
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
  const byId = new Map<string, Setting>();
  let activeKey = '';

  const filterInput = h('input', { class: 'tv-filter', type: 'search', placeholder: 'Show only settings with…', spellcheck: 'false', 'aria-label': 'Filter settings' }) as HTMLInputElement;
  const statusText = h('span', { class: 'tv-status' });
  const bar = h('div', { class: 'tv-bar' }, h('div', { class: 'tv-find' }, icon('filter', 14), filterInput), h('span', { class: 'grow' }), statusText);
  const sheet = h('div', { class: 'sheet', tabindex: '0' });
  const scroller = h('div', { class: 'sheet-scroller' }, sheet);
  const map = mapStrip({ onSeek: (f) => (scroller.scrollTop = f * (scroller.scrollHeight - scroller.clientHeight)), label: (f) => sectionAt(f) });
  const body = h('div', { class: 'tv-body' }, scroller, map.el);
  const vbar = valueBar({ back: () => sheet.focus({ preventScroll: true }) });
  const el = h('div', { class: 'tv sheet-view' }, bar, vbar.el, body);

  // ---- the value bar: the whole value of the setting in hand, and where it is ----
  function paintBar() {
    const set = byId.get(activeKey);
    if (!set) return vbar.show(null);
    const id = activeKey;
    const sec = sections.find((s) => s.settings.includes(set));
    const where = [sec?.name, ...set.path, set.key].filter(Boolean).join(' › ');
    const hidden = SECRET.test(set.key) && !!set.value && !revealed.has(id);
    if (hidden) return vbar.show({ where, value: '•'.repeat(8), facts: 'a secret, hidden', hint: 'A secret, hidden until asked for. The eye beside it in the sheet shows it.' });
    const onOff = BOOL.test(set.value) && !set.multi;
    const canEdit = !readOnly && !set.multi && !onOff;
    vbar.show({
      where,
      value: set.value,
      raw: set.raw,
      // Looked up again when it is stored: the place of the value moves when another one above it changes.
      commit: canEdit ? (v) => setValue(byId.get(id) ?? set, v) : undefined,
      hint: readOnly ? 'This is the reading view. Switch to the sheet to change it.' : onOff ? 'An on/off setting: its switch in the sheet changes it (or the space bar).' : 'This value spans several lines. Change it in the Source view.',
    });
  }

  function sectionAt(f: number): string {
    const y = f * scroller.scrollHeight;
    let name = '';
    for (const card of sheet.querySelectorAll<HTMLElement>('.sheet-card')) if (card.offsetTop <= y) name = card.dataset.name ?? '';
    return name || 'Top';
  }

  function render() {
    text = doc.view.state.doc.toString();
    sections = parseSettings(text, syntax);
    // A click on a switch (or on "show the value") draws the sheet again; the button that held the
    // keyboard is gone then, and the keyboard would be nowhere.
    const a = document.activeElement;
    const hadKeyboard = !!a && sheet.contains(a) && a.tagName !== 'INPUT';
    byId.clear();
    for (const s of sections) for (const x of s.settings) byId.set(`${x.line}:${x.key}`, x);
    const q = query.toLowerCase();
    const groups = sections
      .map((s) => ({ s, rows: s.settings.filter((x) => !q || x.key.toLowerCase().includes(q) || x.value.toLowerCase().includes(q) || x.path.join('.').toLowerCase().includes(q) || x.note.toLowerCase().includes(q)) }))
      .filter((g) => !q || g.rows.length);
    const shownNow = groups.flatMap((g) => g.rows);
    const sigOf = (x: Setting) => `${x.raw}\u0001${x.multi}\u0001${x.note}\u0001${x.path.join('\u0002')}\u0001${revealed.has(`${x.line}:${x.key}`)}`;
    // The shape of the sheet: its sections and which settings each shows. When a change leaves
    // the shape as it was (one value typed over), only the rows that differ are drawn again.
    // Drawing the whole sheet again for every change stopped a file of 40,000 settings for three seconds.
    const shape = q + '\u0003' + groups.map((g) => `${g.s.name}\u0001${g.s.note}\u0001${g.rows.map((x) => `${x.line}:${x.key}`).join('\u0002')}`).join('\u0003');
    if (shape === drawnShape && rowEls.length === shownNow.length) {
      for (let i = 0; i < shownNow.length; i++) {
        const set = shownNow[i];
        const sig = sigOf(set);
        if (sig !== rowSigs[i]) {
          const fresh = row(set);
          rowEls[i].replaceWith(fresh);
          rowEls[i] = fresh;
          rowSigs[i] = sig;
        } else if (rowFrom[i] !== set.from) rowEls[i].dataset.from = String(set.from);
        rowFrom[i] = set.from;
      }
    } else {
      clear(sheet);
      rowEls = [];
      rowSigs = [];
      rowFrom = [];
      cardEls = [];
      for (const { s, rows } of groups) {
        const card = h('section', { class: 'sheet-card', 'data-name': s.name || 'Top' }, s.name ? h('h3', { class: 'sheet-title' }, s.name) : null, s.note ? h('p', { class: 'sheet-note' }, s.note) : null);
        let lastPath = '';
        for (const set of rows) {
          const p = set.path.join(' › ');
          if (p && p !== lastPath) card.append(h('div', { class: 'sheet-sub' }, p));
          lastPath = p;
          const el = row(set);
          card.append(el);
          rowEls.push(el);
          rowSigs.push(sigOf(set));
          rowFrom.push(set.from);
        }
        sheet.append(card);
        cardEls.push(card);
      }
      if (!shownNow.length) sheet.append(h('p', { class: 'side-empty' }, q ? 'No setting matches.' : 'No settings were found in this file. The Source view shows it as it is.'));
      drawnShape = shape;
    }
    const named = sections.filter((s) => s.name).length || 1;
    const total = sections.reduce((n, s) => n + s.settings.length, 0);
    statusText.textContent = `${total} setting${total === 1 ? '' : 's'} in ${named} section${named === 1 ? '' : 's'}`;
    if (hadKeyboard) sheet.focus({ preventScroll: true });
    paintMap();
    paintBar();
  }
  // What is drawn now: the rows in order, what each was drawn from, and where each starts in the text.
  let drawnShape = '\u0000';
  let rowEls: HTMLElement[] = [];
  let rowSigs: string[] = [];
  let rowFrom: number[] = [];
  let cardEls: HTMLElement[] = [];

  let lastWhere = '';
  function paintMap() {
    requestAnimationFrame(() => {
      const total = Math.max(1, scroller.scrollHeight);
      const bands: MapBand[] = cardEls.map((c, i) => ({ from: c.offsetTop / total, to: (c.offsetTop + c.offsetHeight) / total, tone: i, label: c.dataset.name }));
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
    // A row outlives the reading of the text it was drawn from (rows that did not change are
    // kept), so what it acts on is looked up when it is used: the place of its value moves when
    // another value above it grows or shrinks.
    const now = () => byId.get(id) ?? set;
    const secret = SECRET.test(set.key) && !!set.value && !revealed.has(id);
    const valueEl = h('span', { class: 'sheet-val' + (BOOL.test(set.value) ? ' bool' : /^-?\d/.test(set.value) ? ' num' : '') + (set.multi ? ' multi' : '') + (!set.value ? ' empty' : '') });
    if (BOOL.test(set.value) && !set.multi) {
      const on = /^(true|yes|on)$/i.test(set.value);
      const sw = h('button', { class: 'sheet-switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(on), title: `${set.value}: click to change`, onclick: () => setValue(now(), flip(now().value)) }, h('span', null));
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
      paintBar();
      emit('rich:where', doc);
    });
    r.addEventListener('dblclick', () => editRow(now(), r, secret));
    return r;
  }

  function setValue(set: Setting, next: string) {
    if (readOnly) return toast('This is the reading view. Switch to the sheet to change settings.');
    if (set.multi) return toast('This value spans several lines. Change it in the Source view.');
    doc.view.dispatch({ changes: { from: set.from, to: set.to, insert: writeValue(set, next, syntax) }, userEvent: 'input.settings' });
  }

  function editRow(set: Setting, r: HTMLElement, secret: boolean) {
    if (readOnly || set.multi || BOOL.test(set.value)) return;
    // A one-line box drops line breaks: such a value would change by being looked at.
    if (/[\r\n]/.test(set.value)) return toast('This value holds a line break. Change it in the Source view.');
    if (secret) {
      revealed.add(`${set.line}:${set.key}`);
    }
    const input = h('input', { class: 'sheet-edit', spellcheck: 'false', value: set.value }) as HTMLInputElement;
    const v = r.querySelector('.sheet-val')!;
    v.replaceChildren(input);
    input.focus();
    input.select();
    // What the box shows for the old value: leaving without typing is never a change.
    const shown = input.value;
    let done = false;
    const finish = (save: boolean, byKey = false) => {
      if (done) return;
      done = true;
      // The row is marked as needing to be drawn again (it holds the box now).
      const i = rowEls.indexOf(r);
      if (i >= 0) rowSigs[i] = '';
      if (save && input.value !== shown && input.value !== set.value) setValue(set, input.value);
      // Nothing drew it again (nothing was changed, or the text came out the same): draw it now.
      if (i < 0 || rowEls[i] === r) render();
      // The keyboard goes back to the sheet when the box was left with a key (not when another box was clicked).
      if (byKey) sheet.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true, true);
      if (e.key === 'Escape') finish(false, true);
    });
    input.addEventListener('blur', () => finish(true));
  }

  // ---- the keyboard: up and down the settings, Enter to change one, the space bar for a switch ----
  function selectRow(r: HTMLElement | undefined) {
    if (!r) return;
    activeKey = r.dataset.id ?? '';
    sheet.querySelectorAll('.sheet-row.here').forEach((x) => x.classList.remove('here'));
    r.classList.add('here');
    paintBar();
    r.scrollIntoView({ block: 'nearest' });
    emit('rich:where', doc);
  }
  sheet.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea')) return;
    const rows = rowEls;
    const i = rows.findIndex((r) => r.dataset.id === activeKey);
    const here = rows[i];
    const set = here ? byId.get(here.dataset.id ?? '') : undefined;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const page = Math.max(1, Math.floor(scroller.clientHeight / 44) - 1);
    let handled = true;
    if (e.key === 'ArrowDown') selectRow(rows[Math.min(rows.length - 1, i + 1)]);
    else if (e.key === 'ArrowUp') selectRow(rows[Math.max(0, i - 1)]);
    else if (e.key === 'PageDown') selectRow(rows[Math.min(rows.length - 1, Math.max(0, i) + page)]);
    else if (e.key === 'PageUp') selectRow(rows[Math.max(0, i - page)]);
    else if (e.key === 'Home') selectRow(rows[0]);
    else if (e.key === 'End') selectRow(rows[rows.length - 1]);
    else if ((e.key === 'Enter' || e.key === 'F2' || e.key === ' ') && target.closest('button')) handled = false; // the button's own press
    else if ((e.key === 'Enter' || e.key === 'F2') && set && here) BOOL.test(set.value) && !set.multi ? setValue(set, flip(set.value)) : editRow(set, here, SECRET.test(set.key) && !revealed.has(here.dataset.id ?? ''));
    else if (e.key === ' ' && set && BOOL.test(set.value) && !set.multi) setValue(set, flip(set.value));
    else if (mod && key === 'f') {
      filterInput.focus();
      filterInput.select();
    } else if (mod && key === 'z' && !e.shiftKey) import('@codemirror/commands').then((m) => m.undo(doc.view));
    else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) import('@codemirror/commands').then((m) => m.redo(doc.view));
    else if (mod && key === 'c' && set) navigator.clipboard.writeText(set.value).then(() => toast(SECRET.test(set.key) ? 'Value copied (it is a secret: mind where you paste it).' : 'Value copied.'));
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  filterInput.addEventListener('input', () => {
    query = filterInput.value.trim();
    render();
  });
  filterInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      filterInput.value = query = '';
      render();
      sheet.focus({ preventScroll: true });
    }
    if (e.key === 'ArrowDown' || e.key === 'Enter') sheet.focus({ preventScroll: true });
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
      vbar.destroy();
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
      paintBar();
    },
  } as RichView;

  /** The first setting at least partly in sight. */
  function topRow(): HTMLElement | null {
    // The rows are in order down the sheet: found by halving, not by asking each of thousands.
    const y = scroller.getBoundingClientRect().top + 2;
    let lo = 0;
    let hi = rowEls.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rowEls[mid].getBoundingClientRect().bottom > y) {
        found = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    return found < 0 ? null : rowEls[found];
  }
  /** The setting holding a place in the text: the last one starting at or before it. */
  function rowFor(pos: number): HTMLElement | null {
    let lo = 0;
    let hi = rowFrom.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rowFrom[mid] <= pos) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return rowEls[found < 0 ? 0 : found] ?? null;
  }
  function wayFraction(pos: number): number | null {
    const r = rowFor(pos);
    if (!r) return null;
    const y = r.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
    return Math.max(0, y) / Math.max(1, scroller.scrollHeight);
  }
}
