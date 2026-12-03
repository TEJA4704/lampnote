// A picture, to look at: fit to the window or at any size, turned, and the next or previous
// picture of the same folder in the same tab (as a picture viewer does). The picture is read as
// bytes and drawn from them; the file is never written.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { repointReader } from '../../app/docs';
import { backend } from '../../backend/api';
import { h, icon } from '../../ui/dom';
import { toast } from '../../ui/overlays';
import type { RichView } from '../host';

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon' };
const ext = (p: string) => p.slice(p.lastIndexOf('.') + 1).toLowerCase();

export function formatBytes(n: number): string {
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}

export function createPictureView(doc: Doc): RichView {
  let path = doc.path!;
  let zoom = 0; // 0: fit to the window
  let rotation = 0;
  let siblings: string[] | null = null;
  let url = '';
  let size = 0;
  let broken = false;
  // True from the moment another picture is asked for until it is drawn: the <img> still holds
  // the one before, and its size must not be shown under the new picture's name.
  let loading = false;
  let gen = 0;

  const img = h('img', { class: 'pic-img', alt: '', draggable: 'false' }) as HTMLImageElement;
  const frame = h('div', { class: 'pic-frame' }, img);
  const scroller = h('div', { class: 'pic-scroller', tabindex: '0', 'data-own-zoom': '', role: 'img' }, frame);
  const info = h('span', { class: 'tv-status' });
  const counter = h('span', { class: 'tv-status pic-count' });
  const button = (iconName: string | null, label: string, title: string, run: () => void) => h('button', { class: 'btn small', title, onclick: run }, iconName ? icon(iconName, 13) : null, label);
  const prevBtn = button('chevLeft', '', 'The picture before this one in the folder (Left arrow)', () => step(-1));
  const nextBtn = button('chevRight', '', 'The next picture in the folder (Right arrow)', () => step(1));
  const bar = h(
    'div',
    { class: 'tv-bar' },
    icon('image', 14),
    info,
    h('span', { class: 'grow' }),
    prevBtn,
    counter,
    nextBtn,
    h('span', { class: 'pic-gap' }),
    button(null, '−', 'Smaller (−, or Ctrl + wheel)', () => zoomBy(1 / 1.25)),
    button(null, 'Fit', 'Fit to the window (0)', () => setZoom(0)),
    button(null, '100%', 'Actual size (1)', () => setZoom(1)),
    button(null, '+', 'Larger (+, or Ctrl + wheel)', () => zoomBy(1.25)),
    button('refresh', '', 'Turn a quarter to the right (R)', () => turn()),
  );
  const el = h('div', { class: 'tv pic-view' }, bar, scroller);

  function layout() {
    if (broken || loading || !img.naturalWidth) return;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const side = rotation % 180 !== 0;
    const rw = side ? nh : nw;
    const rh = side ? nw : nh;
    const fit = Math.min(1, (scroller.clientWidth - 40) / rw, (scroller.clientHeight - 40) / rh);
    const scale = zoom || Math.max(0.01, fit);
    frame.style.width = Math.round(rw * scale) + 'px';
    frame.style.height = Math.round(rh * scale) + 'px';
    img.style.width = Math.round(nw * scale) + 'px';
    img.style.height = Math.round(nh * scale) + 'px';
    img.style.transform = `translate(-50%, -50%) rotate(${rotation}deg)`;
    // Small pictures blown up keep their pixels sharp.
    img.style.imageRendering = scale >= 3 ? 'pixelated' : 'auto';
    emit('rich:where', doc);
  }
  function setZoom(z: number) {
    zoom = z ? Math.max(0.02, Math.min(32, z)) : 0;
    layout();
  }
  function currentScale(): number {
    return img.naturalWidth ? (parseFloat(img.style.width) || img.naturalWidth) / img.naturalWidth : 1;
  }
  function zoomBy(f: number) {
    setZoom(currentScale() * f);
  }
  function turn() {
    rotation = (rotation + 90) % 360;
    layout();
  }

  async function load() {
    const my = ++gen;
    broken = false;
    loading = true;
    img.hidden = false;
    info.textContent = 'Reading…';
    emit('rich:where', doc);
    try {
      const st = await backend().readerOpen(path);
      size = st.size;
      if (!size) throw new Error('the file is empty (0 bytes)');
      const bytes = await backend().readBytes(path, 0, st.size);
      if (my !== gen) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[ext(path)] ?? 'application/octet-stream' }));
      img.src = url;
    } catch (err) {
      if (my !== gen) return;
      broken = true;
      loading = false;
      img.hidden = true;
      emit('rich:where', doc);
      info.textContent = 'This picture could not be read: ' + String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
    }
  }
  img.addEventListener('load', () => {
    loading = false;
    info.textContent = `${img.naturalWidth.toLocaleString()} × ${img.naturalHeight.toLocaleString()} · ${formatBytes(size)}`;
    layout();
  });
  img.addEventListener('error', () => {
    if (!img.getAttribute('src')) return;
    loading = false;
    broken = true;
    img.hidden = true;
    info.textContent = 'This picture cannot be drawn here (its file may be damaged, or in a form Lampnote does not draw). Windows Photos may show it.';
    emit('rich:where', doc);
  });

  async function step(by: number) {
    // The folder is read each time: pictures are added and deleted beside the one shown.
    siblings = await backend().readerSiblings(path).catch(() => siblings ?? [path]);
    if (!siblings.length) return;
    let i = siblings.findIndex((p) => p.toLowerCase() === path.toLowerCase());
    if (i < 0) {
      // The picture shown is no longer in its folder: go on from where it would stand.
      const after = siblings.findIndex((p) => p.toLowerCase() > path.toLowerCase());
      i = by > 0 ? (after < 0 ? siblings.length : after) - 1 : after < 0 ? siblings.length : after;
    }
    const next = siblings[(i + by + siblings.length) % siblings.length];
    if (!next || next === path) return paintCount();
    if (!(await repointReader(doc, next))) {
      // Already open in another tab: go there.
      import('../../app/docs').then(({ openFile }) => openFile(next));
      return;
    }
    path = next;
    rotation = 0;
    zoom = 0;
    await load();
    paintCount();
  }
  function paintCount() {
    const list = siblings;
    const i = list ? list.findIndex((p) => p.toLowerCase() === path.toLowerCase()) : -1;
    counter.textContent = list && list.length > 1 && i >= 0 ? `${i + 1} of ${list.length}` : '';
    prevBtn.hidden = nextBtn.hidden = !list || list.length < 2;
  }

  scroller.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    },
    { passive: false },
  );
  scroller.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    let handled = true;
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'Backspace') step(-1);
    else if (e.key === '+' || e.key === '=') zoomBy(1.25);
    else if (e.key === '-') zoomBy(1 / 1.25);
    else if (e.key === '0') setZoom(0);
    else if (e.key === '1') setZoom(1);
    else if (e.key.toLowerCase() === 'r') turn();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
  scroller.addEventListener('dblclick', () => setZoom(zoom ? 0 : 1));
  const ro = new ResizeObserver(() => zoom || layout());
  ro.observe(scroller);
  const offChanged = on('reader:changed', (d: Doc) => d === doc && load());
  // Renamed in Lampnote: the picture is read from its new name, and its place among the
  // pictures of its folder is looked up again.
  const offRenamed = on('path:renamed', () => {
    if (!doc.path || doc.path === path) return;
    path = doc.path;
    siblings = null;
    void backend().readerSiblings(path).then((list) => {
      siblings = list;
      paintCount();
    }).catch(() => {});
  });

  load().then(() => backend().readerSiblings(path).then((s) => {
    siblings = s;
    paintCount();
  }).catch(() => {}));

  return {
    el,
    refresh() {},
    focus() {
      requestAnimationFrame(() => scroller.focus());
    },
    find() {
      toast('A picture has no text to search.');
      return true;
    },
    destroy() {
      ro.disconnect();
      offChanged();
      offRenamed();
      if (url) URL.revokeObjectURL(url);
    },
    here: () => 0,
    near: () => true,
    placeLabel: () => doc.title,
    status() {
      if (broken || loading || !img.naturalWidth) return '';
      return `${img.naturalWidth.toLocaleString()} × ${img.naturalHeight.toLocaleString()} · ${zoom ? Math.round(zoom * 100) + '%' : `fit (${Math.round(currentScale() * 100)}%)`}${rotation ? ` · turned ${rotation}°` : ''}`;
    },
  } as RichView;
}
