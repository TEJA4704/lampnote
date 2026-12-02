// Asking for a PDF's password. Typed into a password box and kept only in memory while the PDF
// is open (the page tools need it to read the file again); never in settings, the private store,
// the session or anywhere on disk.

import { h } from '../../ui/dom';
import { openModal } from '../../ui/overlays';

export function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      m.close();
      resolve(v);
    };
    const m = openModal('Password', { onClose: () => finish(null) } as any);
    const input = h('input', { class: 'field', type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Password' }) as HTMLInputElement;
    m.body.append(
      h('p', { style: { margin: '0 0 10px' } }, wrong ? `That password did not open ${name}. Try again.` : `${name} is protected with a password.`),
      input,
      h('p', { style: { margin: '10px 0 0', color: 'var(--muted)', fontSize: '12.5px' } }, 'Lampnote keeps it in memory only while this PDF is open, and never writes it anywhere.'),
    );
    m.foot.append(h('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => finish(input.value) }, 'Open'));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(input.value);
      if (e.key === 'Escape') finish(null);
    });
    setTimeout(() => input.focus(), 30);
  });
}

/** A new password for a copy of a PDF, typed twice. */
export function askNewPassword(name: string): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      m.close();
      resolve(v);
    };
    const m = openModal('Protect with a password', { onClose: () => finish(null) } as any);
    const field = (label: string) => h('input', { class: 'field', type: 'password', autocomplete: 'new-password', spellcheck: 'false', 'aria-label': label, placeholder: label }) as HTMLInputElement;
    const one = field('Password');
    const two = field('The same password again');
    const note = h('p', { class: 'pdf-pass-note', style: { margin: '8px 0 0', minHeight: '18px', color: 'var(--danger, #c0392b)', fontSize: '12.5px' } });
    m.body.append(
      h('p', { style: { margin: '0 0 10px' } }, `A copy of ${name} is made that asks for this password before it opens. ${name} itself stays as it is.`),
      one,
      h('div', { style: { height: '8px' } }),
      two,
      note,
      h('p', { style: { margin: '6px 0 0', color: 'var(--muted)', fontSize: '12.5px' } }, 'Lampnote does not keep the password. If it is forgotten, the copy cannot be opened again.'),
    );
    const ok = () => {
      if (one.value.length < 4) return void (note.textContent = 'Use at least four characters.');
      if (one.value !== two.value) return void (note.textContent = 'The two passwords are not the same.');
      finish(one.value);
    };
    m.foot.append(h('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'Make the copy'));
    for (const input of [one, two])
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') ok();
        if (e.key === 'Escape') finish(null);
      });
    setTimeout(() => one.focus(), 30);
  });
}

/**
 * A signature drawn with the mouse or a pen, or typed: handed back as a PNG with its empty edges
 * cut off. Nothing is kept after the dialog closes.
 */
export function askSignature(): Promise<File | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: File | null) => {
      if (done) return;
      done = true;
      m.close();
      resolve(v);
    };
    const m = openModal('Signature', { onClose: () => finish(null), wide: true } as any);
    const W = 560;
    const H = 200;
    const canvas = h('canvas', { class: 'sig-pad', width: W * 2, height: H * 2, style: { width: W + 'px', height: H + 'px' }, 'aria-label': 'Draw your signature here' }) as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(2, 2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1f2a44';
    ctx.lineWidth = 2.4;
    let drawn = false;
    let last: { x: number; y: number } | null = null;
    const at = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      last = at(e);
      ctx.beginPath();
      ctx.arc(last.x, last.y, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = '#1f2a44';
      ctx.fill();
      drawn = true;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!last) return;
      const p = at(e);
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      last = p;
    });
    const up = () => (last = null);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    const typed = h('input', { class: 'field', type: 'text', placeholder: 'Or type your name', 'aria-label': 'Type your name', spellcheck: 'false' }) as HTMLInputElement;
    const clear = () => {
      ctx.clearRect(0, 0, W, H);
      drawn = false;
    };
    typed.addEventListener('input', () => {
      clear();
      if (!typed.value.trim()) return;
      ctx.fillStyle = '#1f2a44';
      ctx.font = 'italic 52px "Literata Variable", Georgia, serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(typed.value.trim(), 16, H / 2, W - 32);
      drawn = true;
    });
    typed.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') finish(null);
    });
    const place = () => {
      if (!drawn) return;
      // Cut away the empty edges, so the picture is only as large as the signature.
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let x0 = canvas.width, y0 = canvas.height, x1 = 0, y1 = 0;
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++)
          if (img.data[(y * canvas.width + x) * 4 + 3] > 8) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
      if (x1 <= x0 || y1 <= y0) return;
      const pad = 8;
      const out = document.createElement('canvas');
      out.width = x1 - x0 + pad * 2;
      out.height = y1 - y0 + pad * 2;
      out.getContext('2d')!.putImageData(ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1), pad, pad);
      out.toBlob((b) => finish(b ? new File([b], 'signature.png', { type: 'image/png' }) : null), 'image/png');
    };
    m.body.append(
      h('p', { style: { margin: '0 0 10px' } }, 'Draw your signature in the box, or type your name. It is placed on the page as a picture you can move and size.'),
      canvas,
      h('div', { style: { height: '10px' } }),
      typed,
      h('p', { style: { margin: '8px 0 0', color: 'var(--muted)', fontSize: '12.5px' } }, 'Lampnote does not keep it after this. A drawn signature is not a digital (certificate) signature.'),
    );
    m.foot.append(
      h('button', { class: 'btn', onclick: () => (clear(), (typed.value = '')) }, 'Clear'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: place }, 'Place it on the page'),
    );
  });
}
