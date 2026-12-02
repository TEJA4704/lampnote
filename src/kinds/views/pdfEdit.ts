// Changing a PDF: marks (highlights, text, drawing, pictures, a signature), filled-in forms, the
// page tools, blacking out, passwords. PDF.js's own editor makes the marks; PDFium (in a worker,
// src/kinds/pdfium) does the rest.
//
// The rule that keeps the promise "never changes what you did not touch": a PDF is only ever
// changed by ADDING to its end. PDF.js and PDFium both write a change as an update after the last
// byte, and the shell refuses any save that does not start with every byte of the file as it is
// (backend pdfAppend). Earlier saves stay inside the file, so "Earlier saves" can always go back.
// Blacking out and passwords cannot work that way (the text under a black box must be gone from
// every revision), so they always make a NEW file and never touch the one open.

import * as pdfjs from 'pdfjs-dist';
import type { Doc } from '../../app/docs';
import { emit } from '../../app/bus';
import { backend } from '../../backend/api';
import { basename, dirname, norm } from '../../core/path';
import { h, icon } from '../../ui/dom';
import { confirmDialog, openMenu, openPalette, promptDialog, toast } from '../../ui/overlays';
import { askNewPassword, askSignature } from './readerDialogs';
import { runPdfJob, type PdfBox, type PdfStep } from '../pdfium/tools';
import { parsePages } from './pdfView';

const T = pdfjs.AnnotationEditorType;
const P = pdfjs.AnnotationEditorParamsType;

/** The highlight colours PDF.js offers, and the pen colours for text and drawing. */
export const HIGHLIGHT_COLORS = 'yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F';
const MARKER = [
  ['#FFFF98', 'Yellow'],
  ['#53FFBC', 'Green'],
  ['#80EBFF', 'Blue'],
  ['#FFCBE6', 'Pink'],
  ['#FF4F5F', 'Red'],
];
const PEN = [
  ['#000000', 'Black'],
  ['#1D4ED8', 'Blue'],
  ['#B91C1C', 'Red'],
  ['#15803D', 'Green'],
  ['#7E22CE', 'Purple'],
];

type Tool = 'select' | 'highlight' | 'text' | 'draw' | 'picture' | 'signature' | 'blackout';

export interface PdfEditHost {
  doc: Doc;
  container: HTMLElement;
  viewer: any;
  eventBus: any;
  pdf(): pdfjs.PDFDocumentProxy | null;
  pageCount(): number;
  /** 1-based. */
  current(): number;
  password(): string | undefined;
  /** Size and time of the file as read for the document on screen. */
  file(): { size: number; mtime: number };
  setFile(f: { size: number; mtime: number }): void;
  /** Read the file again (after a change was written), at the same place. */
  reopen(): Promise<void>;
}

export interface PdfEditing {
  toggle: HTMLElement;
  row: HTMLElement;
  /** A document was opened (or opened again): hook its "something changed" signals. */
  attach(pdf: pdfjs.PDFDocumentProxy): void;
  dirty(): boolean;
  save(): Promise<boolean>;
  undo(): void;
  redo(): void;
  destroy(): void;
}

// ---- earlier saves (sizes the file had before each change; the file's own first bytes) ----
interface Earlier {
  size: number;
  at: number;
  what: string;
}
async function earlierOf(path: string): Promise<Earlier[]> {
  const all = (await backend().storeGet<Record<string, Earlier[]>>('pdfSaves').catch(() => null)) ?? {};
  const list = all[norm(path).toLowerCase()];
  return Array.isArray(list) ? list.filter((e) => e && typeof e.size === 'number') : [];
}
async function setEarlier(path: string, list: Earlier[]) {
  const all = (await backend().storeGet<Record<string, Earlier[]>>('pdfSaves').catch(() => null)) ?? {};
  const key = norm(path).toLowerCase();
  if (list.length) all[key] = list.slice(-50);
  else delete all[key];
  const keys = Object.keys(all);
  if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((k) => delete all[k]);
  await backend().storeSet('pdfSaves', all).catch(() => {});
}

function plainError(err: unknown): string {
  return String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
}

export function pdfEditing(host: PdfEditHost): PdfEditing {
  const { doc, container, viewer, eventBus } = host;
  let ui: any = null; // PDF.js's AnnotationEditorUIManager, handed over by the viewer
  let editing = false;
  let tool: Tool = 'select';
  let changed = false;
  let busy = false;
  const color: Record<string, string> = { highlight: MARKER[0][0], text: PEN[0][0], draw: PEN[0][0] };
  const size: Record<string, number> = { highlight: 12, text: 14, draw: 2 };

  eventBus.on('annotationeditoruimanager', ({ uiManager }: any) => {
    ui = uiManager;
  });

  // ---- the row of tools ----
  const toolBtn = (t: Tool, iconName: string, label: string, tip: string) =>
    h('button', { class: 'btn small pdf-tool', 'data-tool': t, title: tip, 'aria-pressed': 'false', onclick: () => pick(t) }, icon(iconName, 13), label);
  const tools = [
    toolBtn('select', 'pointer', '', 'Select and move marks (Esc)'),
    toolBtn('highlight', 'highlighter', 'Highlight', 'Highlight: select words, or drag anywhere'),
    toolBtn('text', 'type', 'Text', 'Text: click where it goes, then type'),
    toolBtn('draw', 'brush', 'Draw', 'Draw with the mouse or a pen'),
    toolBtn('picture', 'image', 'Picture', 'A picture from a file, placed on the page'),
    toolBtn('signature', 'signature', 'Sign', 'Draw or type a signature, placed on the page'),
    toolBtn('blackout', 'blackout', 'Black out', 'Black out words or areas for good (in a new PDF)'),
  ];
  const swatches = h('span', { class: 'pdf-swatches' });
  const sizeSel = h('select', { class: 'pdf-size', title: 'Size', 'aria-label': 'Size' }) as HTMLSelectElement;
  sizeSel.addEventListener('change', () => {
    const v = Number(sizeSel.value);
    if (tool === 'highlight') setParam(P.HIGHLIGHT_THICKNESS, (size.highlight = v));
    if (tool === 'text') setParam(P.FREETEXT_SIZE, (size.text = v));
    if (tool === 'draw') setParam(P.INK_THICKNESS, (size.draw = v));
  });
  const blackInfo = h('span', { class: 'tv-status pdf-black-info' });
  const blackBar = h(
    'span',
    { class: 'pdf-black-bar', hidden: true },
    blackInfo,
    h('button', { class: 'btn small', title: 'Black out the words selected on the page', onclick: () => boxesFromSelection() }, 'Selected words'),
    h('button', { class: 'btn small', title: 'Take all the boxes away', onclick: () => setBoxes([]) }, 'Clear'),
    h('button', { class: 'btn small primary', title: 'Make a new PDF with these parts blacked out for good', onclick: () => applyBlackout() }, 'Black out in a new PDF…'),
  );
  const undoBtn = h('button', { class: 'btn small', title: 'Undo (Ctrl+Z)', disabled: true, onclick: () => api.undo() }, icon('undo', 13));
  const redoBtn = h('button', { class: 'btn small', title: 'Redo (Ctrl+Y)', disabled: true, onclick: () => api.redo() }, icon('redo', 13));
  const saveBtn = h('button', { class: 'btn small pdf-save', title: 'Save the marks into the PDF (Ctrl+S). The PDF as it was stays inside it.', disabled: true, onclick: () => void api.save() }, icon('save', 13), 'Save');
  const row = h(
    'div',
    { class: 'tv-bar pdf-tools', hidden: true, role: 'toolbar', 'aria-label': 'Change the PDF' },
    ...tools,
    h('span', { class: 'pdf-sep' }),
    swatches,
    sizeSel,
    blackBar,
    h('span', { class: 'grow' }),
    undoBtn,
    redoBtn,
    h('button', { class: 'btn small', title: 'Turn, remove, move, add or copy pages', onclick: (e: MouseEvent) => pagesMenu(e) }, icon('pages', 13), 'Pages', icon('chevDown', 12)),
    h('button', { class: 'btn small', title: 'Password, a clean copy, earlier saves', onclick: (e: MouseEvent) => moreMenu(e) }, icon('lock', 13), 'More', icon('chevDown', 12)),
    saveBtn,
  );
  const toggle = h('button', { class: 'btn small pdf-edit-toggle', title: 'Mark, fill in, sign and change this PDF', 'aria-pressed': 'false', onclick: () => setEditing(!editing) }, icon('pencil', 13), 'Edit');

  function setEditing(on: boolean) {
    editing = on;
    row.hidden = !on;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.classList.toggle('on', on);
    if (!on) pick('select');
    else paintTools();
  }

  function setParam(type: number, value: unknown) {
    eventBus.dispatch('switchannotationeditorparams', { source: null, type, value });
  }
  function setMode(mode: number) {
    try {
      if (viewer.annotationEditorMode !== mode) viewer.annotationEditorMode = { mode };
    } catch {
      /* not ready yet: applied when the document is shown */
    }
  }

  async function pick(t: Tool, again = false) {
    // A second click on the tool in hand puts it down (back to Select). (`again`: the same tool
    // taken up again after the PDF was read anew, not a click.)
    if (!again && t === tool && t !== 'select') t = 'select';
    if (t === 'signature') {
      const file = await askSignature();
      if (!file) return;
      setMode(T.STAMP);
      const layer = ui?.currentLayer ?? ui?.getLayer?.(host.current() - 1);
      if (!layer) return toast('Scroll to the page the signature goes on, then try again.');
      await layer.pasteEditor({ mode: T.STAMP }, { bitmapFile: file });
      tool = 'select';
      paintTools();
      return toast('Drag the signature where it goes; its corners change its size.');
    }
    tool = t;
    container.classList.toggle('pdf-blacking', t === 'blackout');
    if (t === 'select' || t === 'blackout') setMode(T.NONE);
    if (t === 'highlight') {
      setMode(T.HIGHLIGHT);
      setParam(P.HIGHLIGHT_COLOR, color.highlight);
      setParam(P.HIGHLIGHT_THICKNESS, size.highlight);
    }
    if (t === 'text') {
      setMode(T.FREETEXT);
      setParam(P.FREETEXT_COLOR, color.text);
      setParam(P.FREETEXT_SIZE, size.text);
    }
    if (t === 'draw') {
      setMode(T.INK);
      setParam(P.INK_COLOR, color.draw);
      setParam(P.INK_THICKNESS, size.draw);
    }
    if (t === 'picture') {
      setMode(T.STAMP);
      // PDF.js asks Windows for the picture (its own file box), and places it in the middle of the page.
      setTimeout(() => setParam(P.CREATE, null), 0);
    }
    if (t === 'blackout') {
      // Words selected before the tool was picked become boxes at once.
      const s = getSelection();
      if (s && !s.isCollapsed && s.anchorNode && container.contains(s.anchorNode)) boxesFromSelection();
      paintBoxes();
    }
    paintTools();
  }

  function paintTools() {
    for (const b of tools) {
      const on = b.dataset.tool === tool;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const kind = tool === 'highlight' || tool === 'text' || tool === 'draw' ? tool : null;
    swatches.replaceChildren(
      ...(kind
        ? (kind === 'highlight' ? MARKER : PEN).map(([c, name]) =>
            h('button', {
              class: 'pdf-swatch' + (color[kind] === c ? ' on' : ''),
              title: name,
              'aria-label': name,
              style: { background: c },
              onclick: () => {
                color[kind] = c;
                setParam(kind === 'highlight' ? P.HIGHLIGHT_COLOR : kind === 'text' ? P.FREETEXT_COLOR : P.INK_COLOR, c);
                paintTools();
              },
            }),
          )
        : []),
    );
    swatches.hidden = !kind;
    sizeSel.hidden = !kind;
    if (kind) {
      const choices: [number, string][] =
        kind === 'text' ? [[10, 'Small'], [14, 'Medium'], [20, 'Large'], [28, 'Very large']] : kind === 'draw' ? [[1, 'Thin'], [2, 'Medium'], [4, 'Thick'], [8, 'Very thick']] : [[8, 'Thin'], [12, 'Medium'], [20, 'Thick']];
      sizeSel.replaceChildren(...choices.map(([v, l]) => h('option', { value: String(v), selected: size[kind] === v }, l)));
    }
    blackBar.hidden = tool !== 'blackout';
    blackInfo.textContent = boxes.length ? `${boxes.length} part${boxes.length === 1 ? '' : 's'} to black out` : 'Drag over what is to go, or select words';
  }

  function setChanged(on: boolean) {
    if (changed === on) return;
    changed = on;
    doc.dirty = on;
    saveBtn.disabled = !on;
    saveBtn.classList.toggle('primary', on);
    emit('docs:changed');
  }
  eventBus.on('editingstateschanged', ({ details }: any) => {
    if ('hasSomethingToUndo' in details) undoBtn.disabled = !details.hasSomethingToUndo;
    if ('hasSomethingToRedo' in details) redoBtn.disabled = !details.hasSomethingToRedo;
  });

  // ---- writing ----
  async function readWhole(): Promise<ArrayBuffer> {
    const { size: n } = host.file();
    const out = new Uint8Array(n);
    const piece = 64 * 1024 * 1024;
    for (let at = 0; at < n; at += piece) out.set(await backend().readBytes(doc.path!, at, Math.min(piece, n - at)), at);
    return out.buffer;
  }

  /** Add a change to the end of the file; on success the PDF is read again at the same place. */
  async function append(bytes: Uint8Array, what: string): Promise<boolean> {
    const before = host.file();
    try {
      const r = await backend().pdfAppend(doc.path!, bytes, before);
      doc.mtime = r.mtime;
      host.setFile(r);
      if (r.size > before.size) {
        const list = await earlierOf(doc.path!);
        list.push({ size: before.size, at: Date.now(), what });
        await setEarlier(doc.path!, list);
      }
      setChanged(false);
      await host.reopen();
      return true;
    } catch (err) {
      const m = plainError(err);
      if (/ECHANGED|EREWRITE/.test(m)) {
        const yes = await confirmDialog(
          'The PDF changed on disk',
          `${doc.title} was changed by another program after Lampnote read it, so this cannot be added to it without losing that change.\n\nSave a new PDF instead: the file as Lampnote read it, with ${what.toLowerCase()}?`,
          'Save as a new PDF…',
        );
        if (!yes || !(await saveNew(bytes, 'with my marks'))) return false;
        // The marks are in the new PDF; this tab shows the file as it is now on disk.
        (host.pdf()?.annotationStorage as any)?.resetModified?.();
        setChanged(false);
        await host.reopen();
        return true;
      }
      if (/EPERM|EACCES|read-only/i.test(m)) toast(`${doc.title} is read-only, so nothing was written. Save as a new PDF from More.`);
      else toast('The PDF could not be saved: ' + m);
      return false;
    }
  }

  /** A PDF made from this one, as a new file; opened in a tab of its own. */
  async function saveNew(bytes: Uint8Array, tag: string): Promise<boolean> {
    const base = doc.title.replace(/\.pdf$/i, '');
    const target = await backend().pickSave(`${dirname(doc.path!)}/${base} (${tag}).pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!target) return false;
    try {
      await backend().pdfWriteNew(target, bytes, doc.path!);
    } catch (err) {
      const m = plainError(err);
      toast(/ESAME/.test(m) ? 'The new PDF needs a name of its own: it cannot take the place of the one open.' : 'The new PDF could not be written: ' + m);
      return false;
    }
    const { openFile } = await import('../../app/docs');
    await openFile(target);
    toast(`${basename(target)} is ready. ${doc.title} is unchanged.`);
    return true;
  }

  /** Marks not yet saved go in first (the page tools work on the file as it is on disk). */
  async function marksFirst(): Promise<boolean> {
    if (!changed) return true;
    const yes = await confirmDialog('Save your marks first?', `This works on ${doc.title} as it is saved. Your marks and filled-in fields are not saved yet: they go in first.`, 'Save them and go on');
    return yes && (await api.save());
  }

  async function job(steps: PdfStep[], save: 'append' | 'whole', what: string, extract?: number[]): Promise<Uint8Array | null> {
    if (busy) {
      toast('One moment: the last change is still being made.');
      return null;
    }
    busy = true;
    const note = setTimeout(() => toast('Working on the PDF…'), 400);
    try {
      const r = await runPdfJob({ bytes: await readWhole(), password: host.password(), steps, save, extract });
      return r.bytes;
    } catch (err) {
      toast(`${what} could not be done: ${plainError(err).replace(/^PASSWORD: /, '')}`);
      return null;
    } finally {
      clearTimeout(note);
      busy = false;
    }
  }

  async function change(steps: PdfStep[], what: string) {
    if (!(await marksFirst())) return;
    const bytes = await job(steps, 'append', what);
    if (bytes && (await append(bytes, what))) toast(`${what}: saved. More → Earlier saves can go back.`);
  }

  // ---- the page tools ----
  async function askPages(title: string, verb: string): Promise<number[] | null> {
    const n = host.current();
    const asked = await promptDialog(title, `Which pages ${verb}? For example "${n}", "2-5" or "3, 7, 10-12". This PDF has ${host.pageCount().toLocaleString()} pages.`, String(n), 'Go on');
    if (asked === null) return null;
    const pages = parsePages(asked, host.pageCount());
    if (!pages.length) {
      toast('No pages were named.');
      return null;
    }
    return pages.map((p) => p - 1);
  }
  const list = (pages: number[]) => (pages.length === 1 ? `page ${pages[0] + 1}` : `pages ${pages.map((p) => p + 1).join(', ')}`);

  function pagesMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const n = host.current() - 1;
    openMenu(r.left, r.bottom + 2, [
      { label: `Turn page ${n + 1} to the right`, run: () => change([{ do: 'turn', pages: [n], quarter: 1 }], `Page ${n + 1} turned`) },
      { label: `Turn page ${n + 1} to the left`, run: () => change([{ do: 'turn', pages: [n], quarter: 3 }], `Page ${n + 1} turned`) },
      {
        label: 'Turn pages…',
        run: async () => {
          const pages = await askPages('Turn pages', 'are turned a quarter to the right');
          if (pages) await change([{ do: 'turn', pages, quarter: 1 }], `Turned ${list(pages)}`);
        },
      },
      'sep',
      {
        label: 'Remove pages…',
        run: async () => {
          const pages = await askPages('Remove pages', 'go');
          if (!pages) return;
          if (pages.length >= host.pageCount()) return toast('A PDF must keep at least one page.');
          if (await confirmDialog('Remove pages', `Remove ${list(pages)} from ${doc.title}? More → Earlier saves can bring them back.`, 'Remove')) await change([{ do: 'remove', pages }], `Removed ${list(pages)}`);
        },
      },
      {
        label: 'Move pages…',
        run: async () => {
          const pages = await askPages('Move pages', 'move');
          if (!pages) return;
          const before = await promptDialog('Move pages', `Put ${list(pages)} before which page? (A number from 1 to ${host.pageCount()}, or "end".)`, '1', 'Move');
          if (before === null) return;
          const left = host.pageCount() - pages.length;
          const target = /^end$/i.test(before.trim()) ? host.pageCount() : Math.max(1, Math.min(host.pageCount(), parseInt(before, 10) || 1));
          // Where they land among the pages that stay: the pages before the target that are not moving.
          const to = Math.min(left, Array.from({ length: target - 1 }, (_, i) => i).filter((i) => !pages.includes(i)).length);
          await change([{ do: 'move', pages, to }], `Moved ${list(pages)}`);
        },
      },
      {
        label: 'Add pages from another PDF…',
        run: async () => {
          const other = await backend().pickPdf('Choose the PDF whose pages are added');
          if (!other) return;
          const after = await promptDialog('Add pages', `Its pages go after which page of ${doc.title}? (0 puts them first; "end" or ${host.pageCount()} puts them last.)`, 'end', 'Add');
          if (after === null) return;
          const at = /^end$/i.test(after.trim()) ? host.pageCount() : Math.max(0, Math.min(host.pageCount(), parseInt(after, 10) || 0));
          try {
            const st = await backend().readerOpen(other);
            const from = new Uint8Array(st.size);
            const piece = 64 * 1024 * 1024;
            for (let k = 0; k < st.size; k += piece) from.set(await backend().readBytes(other, k, Math.min(piece, st.size - k)), k);
            await change([{ do: 'insert', from: from.buffer, at }], `Added the pages of ${basename(other)}`);
          } catch (err) {
            toast(`${basename(other)} could not be read: ${plainError(err)}`);
          }
        },
      },
      'sep',
      {
        label: 'Copy pages into a new PDF…',
        run: async () => {
          if (!(await marksFirst())) return;
          const pages = await askPages('Copy pages into a new PDF', 'go into the new PDF');
          if (!pages) return;
          const bytes = await job([], 'whole', 'Copying the pages', pages);
          if (bytes) await saveNew(bytes, pages.length === 1 ? `page ${pages[0] + 1}` : `pages ${pages[0] + 1}-${pages[pages.length - 1] + 1}`);
        },
      },
    ] as any);
  }

  function moreMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.bottom + 2, [
      {
        label: 'Protect a copy with a password…',
        run: async () => {
          if (!(await marksFirst())) return;
          const pw = await askNewPassword(doc.title);
          if (!pw) return;
          const bytes = await job([{ do: 'protect', password: pw }], 'whole', 'Protecting with a password');
          if (bytes) await saveNew(bytes, 'protected');
        },
      },
      {
        label: 'A copy without the password…',
        run: async () => {
          if (!host.password()) return toast(`${doc.title} has no password to take off.`);
          if (!(await marksFirst())) return;
          const bytes = await job([{ do: 'unprotect' }], 'whole', 'Taking the password off');
          if (bytes) await saveNew(bytes, 'no password');
        },
      },
      {
        label: 'Save a clean copy…',
        run: async () => {
          if (!(await marksFirst())) return;
          const ok = await confirmDialog('A clean copy', `A new PDF with ${doc.title} as it is now, written afresh: earlier saves (and anything hidden in them) are left out, and it is often smaller. ${doc.title} stays as it is.`, 'Make the copy');
          if (!ok) return;
          const bytes = await job([{ do: 'clean' }], 'whole', 'Making a clean copy');
          if (bytes) await saveNew(bytes, 'clean copy');
        },
      },
      'sep',
      { label: 'Earlier saves…', run: () => earlierSaves() },
    ] as any);
  }

  async function earlierSaves() {
    const now = host.file();
    const list = (await earlierOf(doc.path!)).filter((e) => e.size < now.size).reverse();
    if (!list.length) return toast(`No earlier saves of ${doc.title} made in Lampnote.`);
    openPalette({
      placeholder: 'Go back to the PDF as it was before…',
      keepOrder: true,
      items: list.map((e) => ({
        label: `Before: ${e.what}`,
        hint: `${new Date(e.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${(e.size / 1048576).toFixed(1)} MB`,
        run: () => goBack(e),
      })),
    });
  }
  async function goBack(e: Earlier) {
    if (changed && !(await confirmDialog('Unsaved marks', 'Your marks that are not saved yet will be left out. Go back anyway?', 'Go back'))) return;
    const ok = await confirmDialog('Go back to an earlier save', `${doc.title} goes back to how it was before: ${e.what}. Everything saved after that is taken out of it. A copy of the PDF as it is now is kept in Lampnote's data folder.`, 'Go back');
    if (!ok) return;
    try {
      const r = await backend().pdfGoBack(doc.path!, e.size, host.file());
      doc.mtime = r.mtime;
      host.setFile(r);
      await setEarlier(doc.path!, (await earlierOf(doc.path!)).filter((x) => x.size < e.size));
      setChanged(false);
      await host.reopen();
      toast(`Back to before: ${e.what}.`);
    } catch (err) {
      toast('It could not go back: ' + plainError(err));
    }
  }

  // ---- blacking out ----
  // Boxes are kept in the PDF's own units (points, top-left corner of the page), so they stay on
  // the right words at any zoom.
  let boxes: PdfBox[] = [];
  function setBoxes(next: PdfBox[]) {
    boxes = next;
    paintBoxes();
    paintTools();
  }
  function pageViewOf(i: number): any {
    return viewer.getPageView(i);
  }
  // PDFium counts a box in points from the top-left corner of the page AS SHOWN: turned by the
  // page's own turn (/Rotate), at 100%. PDF.js's viewport of the page at scale 1 is exactly that.
  // (The viewer's own turning, for reading only, is not part of it.) Checked on turned pages in
  // scripts/probes/p28-pdf-edit.mjs.
  function toPdfBox(i: number, x0: number, y0: number, x1: number, y1: number): PdfBox | null {
    const pv = pageViewOf(i);
    if (!pv?.viewport || !pv.pdfPage) return null;
    const plain = pv.pdfPage.getViewport({ scale: 1 });
    const corner = (x: number, y: number) => {
      const [ux, uy] = pv.viewport.convertToPdfPoint(x, y);
      return plain.convertToViewportPoint(ux, uy) as number[];
    };
    const a = corner(x0, y0);
    const b = corner(x1, y1);
    const w = Math.abs(b[0] - a[0]);
    const hgt = Math.abs(b[1] - a[1]);
    return w > 1 && hgt > 1 ? { page: i, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w, h: hgt } : null;
  }
  function fromPdfBox(b: PdfBox): { left: number; top: number; width: number; height: number } | null {
    const pv = pageViewOf(b.page);
    if (!pv?.viewport || !pv.pdfPage) return null;
    const plain = pv.pdfPage.getViewport({ scale: 1 });
    const corner = (x: number, y: number) => {
      const [ux, uy] = plain.convertToPdfPoint(x, y);
      return pv.viewport.convertToViewportPoint(ux, uy) as number[];
    };
    const [x0, y0] = corner(b.x, b.y);
    const [x1, y1] = corner(b.x + b.w, b.y + b.h);
    return { left: Math.min(x0, x1), top: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
  }
  function layerOf(i: number): HTMLElement | null {
    const div: HTMLElement | undefined = pageViewOf(i)?.div;
    if (!div) return null;
    let layer = div.querySelector(':scope > .pdf-black-layer') as HTMLElement | null;
    if (!layer) {
      layer = h('div', { class: 'pdf-black-layer' });
      const wrap = div.querySelector('.canvasWrapper') as HTMLElement | null;
      if (wrap) {
        layer.style.left = wrap.offsetLeft + 'px';
        layer.style.top = wrap.offsetTop + 'px';
      }
      div.append(layer);
    }
    return layer;
  }
  function paintBoxes() {
    container.querySelectorAll('.pdf-black-layer').forEach((l) => l.replaceChildren());
    if (tool !== 'blackout' && !boxes.length) return;
    boxes.forEach((b, k) => {
      const r = fromPdfBox(b);
      const layer = layerOf(b.page);
      if (!r || !layer) return;
      layer.append(
        h('div', {
          class: 'pdf-black-box',
          title: 'To be blacked out. Click to take it away.',
          style: { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' },
          onpointerdown: (e: PointerEvent) => {
            e.stopPropagation();
            setBoxes(boxes.filter((_, j) => j !== k));
          },
        }),
      );
    });
  }
  eventBus.on('pagerendered', () => boxes.length && paintBoxes());
  eventBus.on('scalechanging', () => boxes.length && requestAnimationFrame(paintBoxes));

  function pageAt(target: EventTarget | null): { i: number; wrap: HTMLElement } | null {
    const page = (target as HTMLElement | null)?.closest?.('.page') as HTMLElement | null;
    const wrap = page?.querySelector('.canvasWrapper') as HTMLElement | null;
    const n = Number(page?.dataset.pageNumber);
    return page && wrap && n ? { i: n - 1, wrap } : null;
  }
  let dragging: { i: number; wrap: HTMLElement; x: number; y: number; ghost: HTMLElement } | null = null;
  const onDown = (e: PointerEvent) => {
    if (tool !== 'blackout' || e.button !== 0) return;
    const at = pageAt(e.target);
    if (!at) return;
    e.preventDefault();
    const r = at.wrap.getBoundingClientRect();
    const ghost = h('div', { class: 'pdf-black-box ghost' });
    layerOf(at.i)?.append(ghost);
    dragging = { ...at, x: e.clientX - r.left, y: e.clientY - r.top, ghost };
    container.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const r = dragging.wrap.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    const y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    Object.assign(dragging.ghost.style, { left: Math.min(x, dragging.x) + 'px', top: Math.min(y, dragging.y) + 'px', width: Math.abs(x - dragging.x) + 'px', height: Math.abs(y - dragging.y) + 'px' });
  };
  const onUp = (e: PointerEvent) => {
    if (!dragging) return;
    const d = dragging;
    dragging = null;
    d.ghost.remove();
    const r = d.wrap.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    const y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    const b = toPdfBox(d.i, d.x, d.y, x, y);
    if (b) setBoxes([...boxes, b]);
  };
  container.addEventListener('pointerdown', onDown, true);
  container.addEventListener('pointermove', onMove);
  container.addEventListener('pointerup', onUp);
  // PDF.js keeps a drawing open until the tool is left; until then it is not counted as a change,
  // and closing the tab would not ask. Each stroke is put in at once instead (and undone singly).
  const onStrokeEnd = () => {
    if (tool === 'draw') setTimeout(() => ui?.unselectAll?.(), 0);
  };
  container.addEventListener('pointerup', onStrokeEnd);

  function boxesFromSelection(): boolean {
    const s = getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) {
      toast('Select the words on the page first.');
      return false;
    }
    const added: PdfBox[] = [];
    for (let k = 0; k < s.rangeCount; k++) {
      for (const rect of Array.from(s.getRangeAt(k).getClientRects())) {
        if (rect.width < 1 || rect.height < 1) continue;
        const el = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const at = pageAt(el);
        if (!at) continue;
        const w = at.wrap.getBoundingClientRect();
        // A little larger than the letters, so nothing of them is left at the edges.
        const b = toPdfBox(at.i, rect.left - w.left - 1, rect.top - w.top - 1, rect.right - w.left + 1, rect.bottom - w.top + 1);
        if (b) added.push(b);
      }
    }
    if (!added.length) {
      toast('The selected words are not on a page of this PDF.');
      return false;
    }
    s.removeAllRanges();
    if (!editing) setEditing(true);
    if (tool !== 'blackout') void pick('blackout');
    setBoxes([...boxes, ...added]);
    return true;
  }

  async function applyBlackout() {
    if (!boxes.length) return toast('Drag over what is to be blacked out first, or select words and press "Selected words".');
    if (!(await marksFirst())) return;
    const pages = [...new Set(boxes.map((b) => b.page + 1))];
    const ok = await confirmDialog(
      'Black out in a new PDF',
      `A new PDF is made with ${boxes.length} part${boxes.length === 1 ? '' : 's'} on ${pages.length === 1 ? `page ${pages[0]}` : `${pages.length} pages`} blacked out for good: the words, pictures and drawing under the boxes are taken out of it, not only covered. ${doc.title} itself stays as it is.`,
      'Make the new PDF',
    );
    if (!ok) return;
    const bytes = await job([{ do: 'blackout', boxes }], 'whole', 'Blacking out');
    if (bytes && (await saveNew(bytes, 'blacked out'))) setBoxes([]);
  }

  // ---- the API ----
  const api: PdfEditing = {
    toggle,
    row,
    attach(pdf) {
      const storage = pdf.annotationStorage as any;
      storage.onSetModified = () => setChanged(true);
      storage.onResetModified = () => setChanged(false);
      undoBtn.disabled = true;
      redoBtn.disabled = true;
      // Opened again (after a save): the tool in hand stays in hand.
      if (editing && tool !== 'select' && tool !== 'picture') {
        const t = tool;
        setTimeout(() => void pick(t, true), 0);
      }
      paintBoxes();
    },
    dirty: () => changed,
    async save() {
      const pdf = host.pdf();
      if (!pdf || !changed) return true;
      try {
        // Whatever is being typed into a text mark goes in first.
        ui?.endCurrentEditing?.();
      } catch {
        /* nothing open */
      }
      // PDF.js counts the marks as saved as soon as it has made the bytes; they are saved only
      // when the file is written. Until then the tab keeps saying so (a failed write leaves them
      // unsaved, and closing still asks).
      const storage = pdf.annotationStorage as any;
      const onReset = storage.onResetModified;
      storage.onResetModified = null;
      let bytes: Uint8Array;
      try {
        bytes = await pdf.saveDocument();
      } catch (err) {
        toast('The marks could not be written: ' + plainError(err));
        return false;
      } finally {
        storage.onResetModified = onReset;
      }
      const ok = await append(bytes, 'Marks and filled-in fields');
      // Not written: the next change counts again, and so do these.
      if (!ok && host.pdf() === pdf) setChanged(true);
      return ok;
    },
    undo() {
      eventBus.dispatch('editingaction', { source: null, name: 'undo' });
    },
    redo() {
      eventBus.dispatch('editingaction', { source: null, name: 'redo' });
    },
    destroy() {
      container.removeEventListener('pointerdown', onDown, true);
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerup', onUp);
      container.removeEventListener('pointerup', onStrokeEnd);
    },
  };
  // The words selected, blacked out straight from the right-click on the page is not offered:
  // the Black out tool and its "Selected words" button do it in two clicks, in plain sight.
  return api;
}
