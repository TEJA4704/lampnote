// Floating UI: the command palette, dialogs, menus and toasts.

import { append, clear, h, icon, iconButton } from './dom';
import { fuzzyScore } from '../app/commands';

let host: HTMLElement;
let toastHost: HTMLElement;

export function initOverlays(root: HTMLElement) {
  host = root;
  toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
  document.body.appendChild(toastHost);
}

// ---------- toast ----------

/** `ms` 0 keeps the message until it is answered or closed with its × (used for the offer to restore unsaved text). */
export function toast(message: string, action?: { label: string; run(): void }, ms = 4200) {
  const el = h('div', { class: 'toast' + (ms === 0 ? ' sticky' : '') }, h('span', null, message));
  if (action) {
    el.append(
      h(
        'button',
        {
          onclick: () => {
            el.remove();
            action.run();
          },
        },
        action.label,
      ),
    );
  }
  if (ms === 0) {
    el.append(h('button', { class: 'toast-close', title: 'Hide this message', 'aria-label': 'Hide this message', onclick: () => el.remove() }, '×'));
    toastHost.appendChild(el);
    return;
  }
  toastHost.appendChild(el);
  // Longer messages get more time to be read: about a second for every 14 letters.
  const time = Math.max(action ? Math.max(ms, 7000) : ms, Math.min(15000, message.length * 70));
  setTimeout(() => el.remove(), time);
}

// ---------- palette ----------

export interface PaletteItem {
  label: string;
  /** Shown before the label in a quieter colour ("AI", "Edit"…), and searched. */
  group?: string;
  hint?: string;
  icon?: string;
  /** Extra text that is searched but not shown. */
  search?: string;
  run(): void;
}

export interface PaletteOptions {
  placeholder: string;
  items: PaletteItem[] | ((query: string) => PaletteItem[] | Promise<PaletteItem[]>);
  /** Offered when nothing matches (for example "create this file"). */
  fallback?: (query: string) => PaletteItem | null;
  initial?: string;
  keepOrder?: boolean;
}

let closeCurrent: (() => void) | null = null;

export function closeOverlay() {
  closeCurrent?.();
}

export function overlayOpen(): boolean {
  return !!closeCurrent;
}

function mount(overlay: HTMLElement, onClose?: () => void): () => void {
  closeCurrent?.();
  // What had the keyboard, looked for inside a view that keeps its parts in a shadow root (a PDF):
  // the element that holds such a root can not take the keyboard itself, so giving it back there
  // would leave the keys with nothing, and the first key after Esc would be lost.
  let prev = document.activeElement as HTMLElement | null;
  while (prev?.shadowRoot?.activeElement) prev = prev.shadowRoot.activeElement as HTMLElement;
  host.appendChild(overlay);
  // While a box or a palette is open the keyboard stays in it: Tab goes round its own buttons
  // and fields, never out to the window behind it (where a key would act on something the
  // person can not see is in front).
  const keepInside = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || closeCurrent !== close) return;
    const items = ([...overlay.querySelectorAll('button, [href], input, select, textarea, [tabindex]')] as HTMLElement[]).filter(
      (x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.offsetParent !== null,
    );
    if (!items.length) return e.preventDefault();
    const at = document.activeElement as HTMLElement | null;
    const inside = !!at && overlay.contains(at);
    if (e.shiftKey ? !inside || at === items[0] : !inside || at === items[items.length - 1]) {
      e.preventDefault();
      (e.shiftKey ? items[items.length - 1] : items[0]).focus();
    }
  };
  document.addEventListener('keydown', keepInside, true);
  const close = () => {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    document.removeEventListener('keydown', keepInside, true);
    overlay.remove();
    onClose?.();
    prev?.focus?.();
  };
  closeCurrent = close;
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });
  return close;
}

function highlight(text: string, marks: number[]): (Node | string)[] {
  if (!marks.length) return [text];
  const set = new Set(marks);
  const out: (Node | string)[] = [];
  let buf = '';
  let inMark = false;
  for (let i = 0; i < text.length; i++) {
    const m = set.has(i);
    if (m !== inMark) {
      if (buf) out.push(inMark ? h('b', null, buf) : buf);
      buf = '';
      inMark = m;
    }
    buf += text[i];
  }
  if (buf) out.push(inMark ? h('b', null, buf) : buf);
  return out;
}

export function openPalette(opts: PaletteOptions) {
  const input = h('input', { type: 'text', placeholder: opts.placeholder, spellcheck: false, 'aria-label': opts.placeholder, value: opts.initial ?? '' });
  const list = h('div', { class: 'palette-list', role: 'listbox' });
  const box = h('div', { class: 'palette', role: 'dialog', 'aria-modal': 'true' }, input, list);
  const overlay = h('div', { class: 'overlay' }, box);
  const close = mount(overlay);
  let shown: { item: PaletteItem; marks: number[] }[] = [];
  let sel = 0;
  let token = 0;

  const render = () => {
    clear(list);
    if (!shown.length) {
      list.append(h('div', { class: 'palette-empty' }, 'Nothing found'));
      return;
    }
    // The names stay in one column: when some rows have an icon (the commands used last, with a
    // clock) or a group, the others keep the room for them (found in a screenshot, 5 Dec 2026).
    const anyIcon = shown.some((s) => s.item.icon);
    const anyGroup = shown.some((s) => s.item.group);
    shown.forEach((s, i) => {
      const row = h(
        'div',
        {
          class: 'palette-item' + (i === sel ? ' sel' : ''),
          role: 'option',
          'aria-selected': String(i === sel),
          onmousemove: () => {
            if (sel !== i) {
              sel = i;
              render();
            }
          },
          onclick: () => choose(i),
        },
        s.item.icon ? icon(s.item.icon, 15) : anyIcon ? h('span', { class: 'palette-icon-room', 'aria-hidden': 'true' }) : null,
        s.item.group || anyGroup ? h('span', { class: 'palette-group' }, s.item.group ?? '') : null,
        h('span', { class: 'label' }, highlight(s.item.label, s.marks)),
        s.item.hint ? h('span', { class: 'hint' }, s.item.hint) : null,
      );
      list.append(row);
    });
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };

  const choose = (i: number) => {
    const s = shown[i];
    if (!s) return;
    close();
    s.item.run();
  };

  const update = async () => {
    const q = input.value.trim();
    const mine = ++token;
    const source = typeof opts.items === 'function' ? await opts.items(q) : opts.items;
    if (mine !== token) return;
    if (typeof opts.items === 'function' || opts.keepOrder) {
      shown = source.slice(0, 200).map((item) => ({ item, marks: fuzzyScore(q, item.label)?.marks ?? [] }));
    } else {
      const scored: { item: PaletteItem; marks: number[]; score: number }[] = [];
      for (const item of source) {
        const a = fuzzyScore(q, item.label);
        const b = item.search || item.hint || item.group ? fuzzyScore(q, (item.group ?? '') + ' ' + (item.search ?? '') + ' ' + (item.hint ?? '')) : null;
        if (a) scored.push({ item, marks: a.marks, score: a.score + 50 });
        else if (b) scored.push({ item, marks: [], score: b.score });
      }
      if (q) scored.sort((x, y) => y.score - x.score);
      shown = scored.slice(0, 200);
    }
    if (!shown.length && opts.fallback) {
      const f = opts.fallback(q);
      if (f) shown = [{ item: f, marks: [] }];
    }
    sel = 0;
    render();
  };

  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      sel = Math.min(shown.length - 1, sel + 1);
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      sel = Math.max(0, sel - 1);
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(sel);
    }
  });
  update();
  input.focus();
  input.select();
}

// ---------- modal ----------

export interface ModalHandle {
  close(): void;
  body: HTMLElement;
  foot: HTMLElement;
  box: HTMLElement;
}

export function openModal(title: string, opts: { wide?: boolean; onClose?: () => void } = {}): ModalHandle {
  const body = h('div', { class: 'modal-body' });
  const foot = h('div', { class: 'modal-foot' });
  let close = () => {};
  const head = h('div', { class: 'modal-head' }, h('span', null, title), h('span', { class: 'grow' }), iconButton('x', 'Close', () => close()));
  const box = h('div', { class: 'modal' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, head, body, foot);
  const overlay = h('div', { class: 'overlay center' }, box);
  close = mount(overlay, opts.onClose);
  setTimeout(() => (box.querySelector('input, textarea, select, button.primary') as HTMLElement | null)?.focus(), 0);
  return { close, body, foot, box };
}

export function confirmDialog(title: string, message: string, okLabel = 'OK', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(title, { onClose: () => !done && resolve(false) });
    append(m.body, [h('p', { style: { margin: '0', whiteSpace: 'pre-wrap' } }, message)]);
    const finish = (v: boolean) => {
      done = true;
      m.close();
      resolve(v);
    };
    const ok = h('button', { class: 'btn primary', style: danger ? { background: 'var(--danger)', borderColor: 'var(--danger)' } : null, onclick: () => finish(true) }, okLabel);
    m.foot.append(h('button', { class: 'btn', onclick: () => finish(false) }, 'Cancel'), ok);
    setTimeout(() => ok.focus(), 0);
  });
}

export function promptDialog(title: string, label: string, value = '', okLabel = 'OK', multiline = false): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(title, { onClose: () => !done && resolve(null) });
    const input = multiline
      ? h('textarea', { class: 'field', rows: 5, value, 'aria-label': label })
      : h('input', { class: 'field', type: 'text', value, 'aria-label': label });
    const finish = (v: string | null) => {
      done = true;
      m.close();
      resolve(v);
    };
    input.addEventListener('keydown', (ev: Event) => {
      const e = ev as KeyboardEvent;
      if (e.key === 'Enter' && (!multiline || e.ctrlKey)) {
        e.preventDefault();
        finish(input.value);
      }
    });
    m.body.append(h('div', { style: { marginBottom: '8px', color: 'var(--muted)' } }, label), input);
    m.foot.append(h('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => finish(input.value) }, okLabel));
    setTimeout(() => {
      input.focus();
      if (!multiline) {
        const dot = value.lastIndexOf('.');
        (input as HTMLInputElement).setSelectionRange(0, dot > 0 ? dot : value.length);
      }
    }, 0);
  });
}

// ---------- menu ----------

export type MenuItem = { label: string; icon?: string; hint?: string; run(): void } | 'sep';

export function openMenu(x: number, y: number, items: MenuItem[]) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  // Pressing on the list must not take the keyboard away from the document: Cut, Copy and Paste act on whatever has it.
  const menu = h('div', { class: 'menu', role: 'menu', onmousedown: (e: MouseEvent) => e.preventDefault() });
  const close = () => {
    menu.remove();
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('keydown', onKey, true);
  };
  const onDown = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  for (const it of items) {
    if (it === 'sep') {
      menu.append(h('div', { class: 'menu-sep' }));
      continue;
    }
    menu.append(
      h(
        'div',
        {
          class: 'menu-item',
          role: 'menuitem',
          onclick: () => {
            close();
            it.run();
          },
        },
        it.icon ? icon(it.icon, 15) : null,
        h('span', null, it.label),
        it.hint ? h('span', { class: 'hint' }, it.hint) : null,
      ),
    );
  }
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(6, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(6, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  setTimeout(() => {
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
  }, 0);
}
