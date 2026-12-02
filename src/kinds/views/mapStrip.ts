// The map strip: a scroll bar that is also a small map of the whole file.
//
// It shows where you are (the window), the file's sections as soft bands of colour, and marks
// for what matters (unsaved changes, errors in a log, pins, places you stopped to read, search
// hits). Click anywhere to go there; drag the window; hover to see what is there.

import { h } from '../../ui/dom';

export interface MapMark {
  /** Where, as a fraction of the whole (0 = top, 1 = bottom). */
  at: number;
  kind: 'edit' | 'deleted' | 'new' | 'error' | 'warn' | 'pin' | 'trail' | 'hit' | 'pen';
  /** For marker pens: the pen's colour. */
  color?: string;
}

export interface MapBand {
  from: number;
  to: number;
  /** A colour index; the strip picks the theme's soft colour for it. */
  tone: number;
  label?: string;
}

export function mapStrip(opts: { onSeek(fraction: number): void; label(fraction: number): string }) {
  const canvas = h('canvas', { class: 'map-canvas', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const thumb = h('div', { class: 'map-thumb' });
  const tip = h('div', { class: 'map-tip', hidden: true });
  const el = h('div', { class: 'map-strip', role: 'scrollbar', 'aria-orientation': 'vertical', title: '' }, canvas, thumb, tip);
  let pos = 0;
  let size = 1;
  let marks: MapMark[] = [];
  let bands: MapBand[] = [];
  let lastSig = '';

  const css = (name: string, fallback: string) => getComputedStyle(el).getPropertyValue(name).trim() || fallback;

  function paint() {
    const rect = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const hgt = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== hgt) {
      canvas.width = w;
      canvas.height = hgt;
    }
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, w, hgt);
    // Sections as soft bands.
    for (const b of bands) {
      g.fillStyle = css(`--map-tone-${b.tone % 6}`, 'rgba(120,120,120,.12)');
      const y0 = Math.floor(b.from * hgt);
      const y1 = Math.max(y0 + 1, Math.ceil(b.to * hgt));
      g.fillRect(0, y0, w, y1 - y0);
    }
    // Marks: short lines across the strip.
    const colours: Record<string, string> = {
      edit: css('--accent', '#c55'),
      new: css('--accent', '#c55'),
      deleted: css('--danger', '#c33'),
      error: css('--danger', '#c33'),
      warn: css('--warn', '#c90'),
      pin: css('--pin', '#2a7'),
      trail: css('--faint', '#999'),
      hit: css('--hit', '#d9a400'),
      pen: '#888',
    };
    for (const m of marks) {
      g.fillStyle = m.color ?? colours[m.kind] ?? '#888';
      const y = Math.min(hgt - 2 * dpr, Math.max(0, Math.round(m.at * hgt)));
      if (m.kind === 'trail') {
        g.beginPath();
        g.arc(w / 2, y + dpr, 1.6 * dpr, 0, Math.PI * 2);
        g.fill();
      } else if (m.kind === 'pin') g.fillRect(0, y, w, 3 * dpr);
      else g.fillRect(m.kind === 'pen' || m.kind === 'hit' ? w * 0.55 : w * 0.2, y, m.kind === 'pen' || m.kind === 'hit' ? w * 0.45 : w * 0.8, 2 * dpr);
    }
    const th = Math.max(22, size * rect.height);
    thumb.style.height = th + 'px';
    thumb.style.transform = `translateY(${Math.max(0, Math.min(rect.height - th, pos * rect.height))}px)`;
    thumb.hidden = size >= 1;
  }

  function update(p: number, s: number, m: MapMark[], b: MapBand[] = bands) {
    pos = p;
    size = s;
    const sig = m.length + ':' + (m[0]?.at ?? '') + ':' + (m[m.length - 1]?.at ?? '') + ':' + b.length;
    if (sig !== lastSig || m !== marks) {
      marks = m;
      bands = b;
      lastSig = sig;
    }
    paint();
  }

  // Seeking: click puts the window's middle there; dragging the window moves it.
  const fractionAt = (y: number) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (y - r.top) / Math.max(1, r.height)));
  };
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const onThumb = e.target === thumb;
    const r = el.getBoundingClientRect();
    const grab = onThumb ? e.clientY - thumb.getBoundingClientRect().top : (size * r.height) / 2;
    const go = (y: number) => {
      const usable = Math.max(1, r.height - Math.max(22, size * r.height));
      const f = Math.max(0, Math.min(1, (y - r.top - grab) / usable));
      opts.onSeek(f);
    };
    go(e.clientY);
    const moveFn = (ev: MouseEvent) => go(ev.clientY);
    const up = () => {
      window.removeEventListener('mousemove', moveFn);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', moveFn);
    window.addEventListener('mouseup', up);
  });
  el.addEventListener('mousemove', (e) => {
    const f = fractionAt(e.clientY);
    const band = bands.find((b) => f >= b.from && f < b.to);
    tip.textContent = opts.label(f) + (band?.label ? ` · ${band.label}` : '');
    tip.hidden = false;
    tip.style.top = `${e.clientY - el.getBoundingClientRect().top - 12}px`;
  });
  el.addEventListener('mouseleave', () => (tip.hidden = true));
  new ResizeObserver(() => paint()).observe(el);

  return { el, update, repaint: paint };
}
