// TRIAL (branch embedpdf-trial): a PDF shown and changed by EmbedPDF 3.5's whole viewer, one
// engine for everything, in place of PDF.js + EmbedPDF 2.15's PDFium. Chosen by the setting
// pdfEngine = 'embedpdf'. Lampnote's rule stays: a PDF is only ever changed by adding to its end
// (EmbedPDF 3.5 saves that way by default, and the shell checks it, backend pdfAppend).
//
// What this trial wires to Lampnote: the bytes doorway, saving (Ctrl+S) through pdfAppend, the
// tab's unsaved mark, the theme's colours on the viewer's bars and the space behind the pages,
// the page for the status bar, "you are here", the trail and pins (a place is a page). What it
// leaves to EmbedPDF: everything else, with its own toolbars.

import type { Doc } from '../../app/docs';
import { emit, on } from '../../app/bus';
import { backend } from '../../backend/api';
import { isDark } from '../../app/settings';
import { h } from '../../ui/dom';
import { confirmDialog, toast } from '../../ui/overlays';
import type { RichView } from '../host';

const PER_PAGE = 1000;

export function createEmbedPdfView(doc: Doc): RichView {
  const path = doc.path!;
  const host = h('div', { class: 'epdf-host' });
  const el = h('div', { class: 'tv pdf-view epdf-view' }, host);
  let element: any = null;
  let viewer: any = null;
  let docId: string | null = null;
  let pageCount = 0;
  let page = 0;
  let fileState = { size: 0, mtime: 0 };
  let changed = false;
  let destroyed = false;
  let pendingPage: number | null = null;
  const stops: (() => void)[] = [];
  const t0 = performance.now();
  (window as any).__epdfTrial = { opened: 0, firstPage: 0 };

  function themeOf() {
    const probe = h('span', { style: { position: 'absolute', visibility: 'hidden' } });
    (document.querySelector('.app') ?? document.body).append(probe);
    const read = (v: string) => {
      probe.style.color = `var(${v})`;
      return getComputedStyle(probe).color;
    };
    const t = { accent: read('--accent'), background: read('--bg'), surface: read('--bg'), 'surface-raised': read('--surface'), text: read('--text'), 'text-muted': read('--muted'), border: read('--border'), hover: read('--surface'), canvas: read('--surface') };
    probe.remove();
    const dark = isDark();
    return { preference: dark ? 'dark' : 'light', accent: t.accent, [dark ? 'dark' : 'light']: t } as any;
  }

  async function bytesOf(): Promise<Uint8Array> {
    const st = await backend().readerOpen(path);
    fileState = { size: st.size, mtime: st.mtime };
    const out = new Uint8Array(st.size);
    const piece = 64 * 1024 * 1024;
    for (let at = 0; at < st.size; at += piece) out.set(await backend().readBytes(path, at, Math.min(piece, st.size - at)), at);
    return out;
  }

  function setChanged(on: boolean) {
    if (changed === on) return;
    changed = on;
    doc.dirty = on;
    emit('docs:changed');
  }

  async function save(): Promise<boolean> {
    if (!viewer || !docId || !changed) return true;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await viewer.documents.download(docId));
    } catch (err) {
      toast('The PDF could not be made: ' + String((err as Error)?.message ?? err));
      return false;
    }
    try {
      const before = fileState;
      const r = await backend().pdfAppend(path, bytes, before);
      doc.mtime = r.mtime;
      fileState = { size: r.size, mtime: r.mtime };
      setChanged(false);
      // The viewer keeps the file as it opened it, with the changes beside it: the next save would
      // be built on the old file. So it opens the file as it is now, at the same page.
      await reopen();
      return true;
    } catch (err) {
      const m = String((err as Error)?.message ?? err);
      if (/ECHANGED|EREWRITE/.test(m)) {
        await confirmDialog('Not saved', `${doc.title} could not be saved by adding to its end (${m.slice(0, 80)}).`, 'OK');
      } else toast('The PDF could not be saved: ' + m);
      return false;
    }
  }

  async function reopen() {
    const at = page;
    pendingPage = at;
    element.src = new File([(await bytesOf()) as BlobPart], doc.title, { type: 'application/pdf' });
  }

  async function start() {
    const { default: EmbedPDF } = await import('@embedpdf/viewer');
    if (destroyed) return;
    const src = new File([(await bytesOf()) as BlobPart], doc.title, { type: 'application/pdf' });
    (window as any).__epdfTrial.bytesRead = Math.round(performance.now() - t0);
    element = EmbedPDF.init({
      target: host,
      src,
      theme: themeOf(),
      features: { measurement: true, redaction: true, snapshots: true },
      warnBeforeLeaving: false,
      plugins: {
        stage: { scrollChaining: false },
        // A PDF's own scripts never run in Lampnote (they are off by default; said here too).
        actions: { javascript: { enabled: false } },
      },
      commands: [{ id: 'lampnote:save', label: 'Save', icon: 'save', shortcut: 'Mod+S', run: () => void save() }],
      layout: (layout: any) => layout.replace('document:download', 'lampnote:save'),
      onReady: (v: any) => {
        viewer = v;
        stops.push(
          v.documents.onOpened(({ documentId }: any) => {
            docId = documentId;
            (window as any).__epdfTrial.opened = Math.round(performance.now() - t0);
            if (pendingPage !== null) {
              const p = pendingPage;
              pendingPage = null;
              setTimeout(() => v.get('stage').goToPage(p), 50);
            }
          }),
          v.documents.onUnsavedChangesChanged(({ hasUnsavedChanges }: any) => setChanged(!!hasUnsavedChanges)),
          v.watch(
            () => v.get('stage').getCurrentPageIndex(),
            (index: number) => {
              page = index;
              emit('rich:where', doc);
              host.dispatchEvent(new Event('scroll'));
            },
            { immediate: true },
          ),
          v.watch(
            () => v.get('stage').getState?.()?.pageCount ?? v.documents.get?.()?.pageCount ?? 0,
            (n: number) => {
              pageCount = n || pageCount;
              emit('rich:where', doc);
            },
            { immediate: true },
          ),
        );
      },
    });
  }

  const offs = [
    on('theme', () => element && (element.theme = themeOf())),
    on('reader:changed', (d: Doc) => {
      if (d !== doc || changed || !element) return;
      void reopen();
    }),
  ];
  void start();

  return {
    el,
    refresh() {},
    focus() {},
    here: () => page * PER_PAGE,
    reveal(at: number) {
      const p = Math.floor(at / PER_PAGE);
      if (viewer) viewer.get('stage').goToPage(p);
      else pendingPage = p;
    },
    where: () => [],
    placeLabel: (at: number) => `Page ${Math.floor(at / PER_PAGE) + 1}`,
    near: (a: number, b: number) => Math.abs(a - b) < PER_PAGE * 0.6,
    status: () => (viewer ? `Page ${page + 1}${pageCount ? ` of ${pageCount.toLocaleString()}` : ''} · EmbedPDF 3.5 (trial)` : 'Opening…'),
    save,
    destroy() {
      destroyed = true;
      offs.forEach((f) => f());
      stops.forEach((f) => typeof f === 'function' && f());
      element?.remove();
    },
  } as RichView;
}
