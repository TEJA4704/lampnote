// The value bar: one line above a table, a tree, a sheet of settings or a log that shows all of
// what is in hand, however long, and where it is. A table cell cut short in its column, a JSON
// value at the end of a long path, a log line wider than the window: each is whole here.
//
// It is to these views what the formula bar is to a spreadsheet. A CSV has no formulas, so the
// second thing it can show is the value "as written": exactly the characters the file has, with
// its quotes and escapes, and with marks for the characters nobody sees (a space at the end, a
// tab, a no-break space). Those are what make two cells that look the same differ.
//
// A value is changed here the same way as in the view: Enter stores it, Esc leaves it. The view
// gives the bar the way to store (it knows which cell or key was in hand when typing began).

import { emit, on } from '../../app/bus';
import { settings } from '../../app/settings';
import { h, icon } from '../../ui/dom';

export interface BarValue {
  /** Where this is: "Row 152 · city", "$.orders[12].name", "server › port", "Line 4,120 · 09:14:02". */
  where: string;
  /** The whole value. */
  value: string;
  /** The same as the file has it written (quotes, escapes). Leave out when it is the same. */
  raw?: string;
  /** Stores a new value. Leave out for a value that is only shown. */
  commit?: (value: string) => void;
  /** Why it cannot be changed here (shown when the person tries). */
  hint?: string;
  /** For a value of several lines: opens the view's own larger box. */
  open?: () => void;
  /** The short facts at the right, when they are not to be worked out from the value (a hidden secret, a summary). */
  facts?: string;
}

export interface ValueBar {
  el: HTMLElement;
  /** Show this (null: nothing is in hand). Ignored while the person is typing in the bar. */
  show(v: BarValue | null): void;
  typing(): boolean;
  destroy(): void;
}

/** Whether "as written" is on. One choice for all bars, kept while the app is open. */
let asWritten = false;

const INVISIBLE = /^\s|\s$|\t| {2,}|[ ​-‍⁠﻿\r\n]/;

/** Short facts about a value: what kind of thing it reads as, and how long it is. */
function factsOf(v: string): string {
  if (v === '') return 'empty';
  const t = v.trim();
  const lines = v.split('\n').length;
  const size = `${v.length.toLocaleString()} character${v.length === 1 ? '' : 's'}`;
  if (lines > 1) return `${lines.toLocaleString()} lines · ${size}`;
  if (/^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?([eE][-+]?\d+)?%?$/.test(t)) return v.length > 12 ? `number · ${size}` : 'number';
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(t)) return 'date';
  if (/^(true|false|yes|no|on|off)$/i.test(t)) return 'yes or no';
  if (/^(null|~)$/i.test(t)) return 'nothing (null)';
  return `text · ${size}`;
}

/** The value with a mark in place of each character nobody sees. */
function marked(text: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  const mark = (glyph: string, title: string) => out.push(h('span', { class: 'vb-mark', title }, glyph));
  const lead = text.length - text.trimStart().length;
  const trail = text.trimEnd().length;
  let plain = '';
  const flush = () => {
    if (plain) out.push(plain);
    plain = '';
  };
  for (let i = 0; i < text.length && i < 4000; i++) {
    const ch = text[i];
    const edge = i < lead || i >= trail;
    let m: [string, string] | null = null;
    if (ch === '\t') m = ['→', 'a tab'];
    else if (ch === '\n') m = ['⏎', 'a line break'];
    else if (ch === '\r') m = ['␍', 'a carriage return'];
    else if (ch === ' ') m = ['⍽', 'a no-break space'];
    else if (/[​-‍⁠﻿]/.test(ch)) m = ['∅', 'a character of no width'];
    else if (ch === ' ' && (edge || text[i + 1] === ' ' || text[i - 1] === ' ')) m = ['·', edge ? 'a space at the edge' : 'one of several spaces'];
    if (m) {
      flush();
      mark(m[0], m[1]);
    } else plain += ch;
  }
  flush();
  if (text.length > 4000) out.push('…');
  return out;
}

export function valueBar(opts: { back(): void; jump?: { hint: string; go(text: string): void } }): ValueBar {
  let now: BarValue | null = null;
  let waiting: BarValue | null | undefined; // shown after the typing ends
  let started: BarValue | null = null; // what was in hand when typing began
  let startText = '';

  const whereEl = h('button', { class: 'vb-where', title: opts.jump ? 'Where this is. Click to go to another.' : 'Where this is. Click to copy it.' }) as HTMLButtonElement;
  const jumpEl = h('input', { class: 'vb-jump', spellcheck: 'false', hidden: true, 'aria-label': opts.jump?.hint ?? 'Go to' }) as HTMLInputElement;
  const valueEl = h('input', { class: 'vb-value', spellcheck: 'false', 'aria-label': 'The value in hand' }) as HTMLInputElement;
  const rawEl = h('span', { class: 'vb-raw', hidden: true });
  const factsEl = h('span', { class: 'vb-facts' });
  const rawBtn = h('button', { class: 'vb-toggle', title: 'Show it as the file has it written: its quotes and escapes, and a mark for every character nobody sees', 'aria-pressed': 'false' }, icon('eye', 13), 'as written') as HTMLButtonElement;
  const el = h('div', { class: 'vb', role: 'group', 'aria-label': 'Value bar' }, whereEl, jumpEl, valueEl, rawEl, rawBtn, factsEl);

  const oneLine = (v: string) => v.replace(/\r?\n|\r/g, ' ⏎ ');
  const several = (v: BarValue) => /[\r\n]/.test(v.value);

  function paint() {
    const v = now;
    el.classList.toggle('none', !v);
    whereEl.textContent = v?.where ?? '';
    whereEl.hidden = !v;
    const written = v ? (v.raw ?? v.value) : '';
    const canMark = !!v && ((v.raw !== undefined && v.raw !== v.value) || INVISIBLE.test(v.value));
    rawBtn.hidden = !canMark;
    const showRaw = canMark && asWritten;
    rawBtn.setAttribute('aria-pressed', String(showRaw));
    rawBtn.classList.toggle('on', showRaw);
    valueEl.hidden = showRaw;
    rawEl.hidden = !showRaw;
    if (showRaw) rawEl.replaceChildren(...marked(written));
    valueEl.value = v ? oneLine(v.value) : '';
    valueEl.readOnly = !v?.commit || several(v);
    valueEl.placeholder = v ? (v.value === '' ? '(empty)' : '') : '';
    valueEl.title = !v ? '' : several(v) ? 'Several lines. Enter opens it in a larger box.' : v.commit ? 'Type here to change it. Enter stores it, Esc leaves it as it was.' : (v.hint ?? '');
    factsEl.textContent = v ? (v.facts ?? factsOf(v.value)) : '';
  }

  function show(v: BarValue | null) {
    if (document.activeElement === valueEl && started) {
      waiting = v;
      return;
    }
    now = v;
    paint();
  }

  // ---- changing the value ----
  valueEl.addEventListener('focus', () => {
    started = now;
    startText = valueEl.value; // what the box shows: leaving without typing is never a change
  });
  const finish = (save: boolean) => {
    const was = started;
    started = null;
    const v = valueEl.value;
    if (save && was?.commit && !valueEl.readOnly && v !== startText && v !== was.value) was.commit(v);
    if (waiting !== undefined) {
      now = waiting;
      waiting = undefined;
    }
    paint();
  };
  valueEl.addEventListener('blur', () => started && finish(true));
  valueEl.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = started ?? now;
      if (v && several(v) && v.open) {
        started = null;
        opts.back();
        v.open();
        return;
      }
      if (v && !v.commit && v.hint) emit('toast', v.hint);
      finish(true);
      opts.back();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
      opts.back();
    }
  });
  valueEl.addEventListener('beforeinput', (e) => {
    // A value that is only shown says why, once, when the person tries to type in it.
    if (valueEl.readOnly && now && !several(now) && now.hint && (e as InputEvent).inputType?.startsWith('insert')) emit('toast', now.hint);
  });

  // ---- as written ----
  rawBtn.addEventListener('click', () => {
    asWritten = !asWritten;
    emit('valuebar:written');
  });
  const offWritten = on('valuebar:written', paint);

  // ---- where: go to another place, or copy this one ----
  whereEl.addEventListener('click', () => {
    if (!now) return;
    if (!opts.jump) {
      navigator.clipboard?.writeText(now.where).then(() => emit('toast', 'Copied: ' + now!.where));
      return;
    }
    whereEl.hidden = true;
    jumpEl.hidden = false;
    jumpEl.placeholder = opts.jump.hint;
    jumpEl.value = '';
    jumpEl.focus();
  });
  const endJump = (go: boolean) => {
    if (jumpEl.hidden) return;
    const text = jumpEl.value.trim();
    jumpEl.hidden = true;
    whereEl.hidden = !now;
    if (go && text) opts.jump?.go(text);
  };
  jumpEl.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      endJump(true);
      opts.back();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      endJump(false);
      opts.back();
    }
  });
  jumpEl.addEventListener('blur', () => endJump(false));

  // ---- shown or not (View → Value bar) ----
  const apply = () => (el.hidden = !settings.valueBar);
  apply();
  const offSetting = on('settings', (key: string) => key === 'valueBar' && apply());

  paint();
  return {
    el,
    show,
    typing: () => document.activeElement === valueEl || document.activeElement === jumpEl,
    destroy() {
      offWritten();
      offSetting();
    },
  };
}
