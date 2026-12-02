// Asking for a PDF's password. Typed into a password box, used once to open the file, never
// kept anywhere: not in settings, not in the private store, not in the session.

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
      h('p', { style: { margin: '10px 0 0', color: 'var(--muted)', fontSize: '12.5px' } }, 'Lampnote uses it to open the file now and does not keep it.'),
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
