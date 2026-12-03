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
