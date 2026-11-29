// Folder-wide edits that understand links: renaming a file or a heading
// updates every link that points at it. A preview is always shown first.
// Files are changed by replacing only the link text, so everything else in
// them stays byte-for-byte the same.

import { backend } from '../backend/api';
import { emit } from '../app/bus';
import { register } from '../app/commands';
import { active, findDoc, retarget, type Doc } from '../app/docs';
import { index, removeIndexed, resolveLink, updateIndexed, type FileEntry } from '../app/index';
import { splitEol } from '../core/fidelity';
import { basename, dirname, encodeTarget, extname, isMarkdown, join, norm, relative, slugify, stem } from '../core/path';
import type { LinkRef } from '../core/scan';
import { scanOf } from '../editor/context';
import { h } from '../ui/dom';
import { openModal, promptDialog, toast } from '../ui/overlays';

interface Edit {
  path: string;
  from: number; // offsets in the "\n"-normalised text
  to: number;
  insert: string;
  line: number;
  before: string;
}

/** Offsets from the scanner are in normalised text; map them onto text that may use CRLF. */
function applyToRaw(raw: string, edits: Edit[]): string {
  const { text, eol } = splitEol(raw);
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  if (eol.dominant === '\n' && !eol.exceptions.length) return out;
  // Restore the file's line endings. Edits never add or remove lines, so line numbers still match.
  const lines = out.split('\n');
  const special = new Map(eol.exceptions.map((x) => [x.line, x.eol]));
  let res = '';
  lines.forEach((l, i) => {
    res += l;
    if (i < lines.length - 1) res += special.get(i) ?? eol.dominant;
  });
  return res;
}

async function applyEdits(edits: Edit[]): Promise<number> {
  const byFile = new Map<string, Edit[]>();
  for (const e of edits) byFile.set(e.path, [...(byFile.get(e.path) ?? []), e]);
  for (const [path, list] of byFile) {
    const doc = findDoc(path);
    if (doc) {
      doc.view.dispatch({ changes: list.map((e) => ({ from: e.from, to: e.to, insert: e.insert })), userEvent: 'input.refactor' });
      continue;
    }
    const file = await backend().readText(path);
    const next = applyToRaw(file.text, list);
    await backend().writeText(path, next, { bom: file.bom, encoding: file.encoding });
    updateIndexed(path, next);
  }
  return byFile.size;
}

function preview(title: string, intro: string, edits: Edit[], okLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(title, { onClose: () => !done && resolve(false) });
    m.body.append(h('p', { style: { marginTop: '0' } }, intro));
    if (!edits.length) m.body.append(h('p', { style: { color: 'var(--muted)' } }, 'No links need to change.'));
    const byFile = new Map<string, Edit[]>();
    for (const e of edits) byFile.set(e.path, [...(byFile.get(e.path) ?? []), e]);
    for (const [path, list] of byFile) {
      m.body.append(h('div', { class: 'group-title' }, basename(path), h('span', { class: 'count' }, `${list.length} link${list.length === 1 ? '' : 's'}`)));
      for (const e of list.slice(0, 6)) {
        m.body.append(
          h('div', { style: { fontFamily: 'var(--font-mono)', fontSize: '12px', padding: '2px 6px', color: 'var(--muted)' } }, `line ${e.line + 1}:  ${e.before}  →  ${e.insert}`),
        );
      }
      if (list.length > 6) m.body.append(h('div', { style: { color: 'var(--faint)', padding: '2px 6px' } }, `…and ${list.length - 6} more`));
    }
    const finish = (v: boolean) => {
      done = true;
      m.close();
      resolve(v);
    };
    m.foot.append(h('button', { class: 'btn', onclick: () => finish(false) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => finish(true) }, okLabel));
  });
}

function currentEntry(f: FileEntry): { text: string; links: LinkRef[] } {
  const doc = findDoc(f.path);
  if (doc) return { text: doc.view.state.doc.toString(), links: scanOf(doc.view.state).links };
  return { text: f.text.replace(/\r\n?/g, '\n'), links: f.scan.links };
}

/** Rebuild one link so that it points at `newTarget` (path relative to the linking file). */
function rewriteLink(text: string, l: LinkRef, newTarget: string, newAnchor: string | null): string {
  const raw = text.slice(l.from, l.to);
  const anchor = newAnchor === null ? l.anchor : newAnchor;
  if (raw.startsWith('[[') || raw.startsWith('![[')) {
    const bang = raw.startsWith('!') ? '!' : '';
    const m = /^!?\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]$/.exec(raw);
    const alias = m?.[3];
    return `${bang}[[${newTarget}${anchor ? '#' + anchor : ''}${alias ? '|' + alias : ''}]]`;
  }
  if (/^<img/i.test(raw)) return raw.replace(/(src=["'])[^"']+(["'])/i, `$1${newTarget}$2`);
  const m = /^(!?\[(?:[^\[\]\\]|\\.|\[[^\[\]]*\])*\]\(\s*)(<[^>]*>|[^\s)]+)([\s\S]*\))$/.exec(raw);
  if (!m) return raw;
  const target = encodeTarget(newTarget) + (anchor ? '#' + anchor : '');
  return m[1] + (m[2].startsWith('<') ? `<${newTarget}${anchor ? '#' + anchor : ''}>` : target) + m[3];
}

export async function renamePath(from: string, to: string): Promise<boolean> {
  const a = norm(from);
  const b = norm(to);
  if (a === b) return false;
  if (await backend().exists(b)) {
    toast('Something with that name already exists.');
    return false;
  }
  const isDir = !extname(a) && [...index.files.keys(), ...index.assets].some((p) => p.startsWith(a + '/'));
  const moved = (p: string) => (p === a ? b : isDir && p.startsWith(a + '/') ? b + p.slice(a.length) : null);
  const edits: Edit[] = [];

  for (const f of index.files.values()) {
    const { text, links } = currentEntry(f);
    const selfNew = moved(f.path) ?? f.path;
    for (const l of links) {
      const r = resolveLink(f.path, l);
      if (r.kind !== 'file' && r.kind !== 'asset') continue;
      const targetNew = moved(r.path) ?? r.path;
      const selfMoved = selfNew !== f.path;
      const targetMoved = targetNew !== r.path;
      if (!targetMoved && !selfMoved) continue;
      const raw = text.slice(l.from, l.to);
      let next: string;
      if (l.kind === 'wiki' || raw.startsWith('![[')) {
        if (!targetMoved || stem(targetNew) === stem(r.path)) continue; // wiki links follow the name, not the folder
        next = rewriteLink(text, l, stem(targetNew), null);
      } else {
        if (isDir && selfMoved && targetMoved) continue; // both moved together: the relative link still works
        let rel = relative(dirname(selfNew), targetNew);
        if (!rel.startsWith('.') && l.target.startsWith('./')) rel = './' + rel;
        next = rewriteLink(text, l, rel, null);
      }
      if (next !== raw) edits.push({ path: f.path, from: l.from, to: l.to, insert: next, line: l.line, before: raw });
    }
  }

  const ok = await preview(
    `Rename to "${basename(b)}"`,
    edits.length ? 'These links point at what you are renaming. They will be updated so nothing breaks:' : 'Nothing links to this, so only the name changes.',
    edits,
    'Rename',
  );
  if (!ok) return false;
  await applyEdits(edits);
  for (const d of [...new Set(edits.map((e) => e.path))]) {
    const doc = findDoc(d);
    if (doc?.dirty && doc.path) await (await import('../app/docs')).saveDoc(doc, true);
  }
  await backend().mkdir(dirname(b));
  await backend().rename(a, b);
  // Re-key the index and any open documents.
  const movedFiles: [string, string][] = [];
  for (const f of [...index.files.values()]) {
    const n = moved(f.path);
    if (n) {
      movedFiles.push([f.path, n]);
      removeIndexed(f.path);
      updateIndexed(n, f.text);
    }
  }
  retarget(a, b);
  // A single file that is not part of the open folder is not in the index, but it still moved.
  if (!movedFiles.length && !isDir) movedFiles.push([a, b]);
  // Everything Lampnote keeps about a document follows it to the new name:
  // earlier versions, private notes, the reading record and cursor places.
  for (const [from, to] of movedFiles) await backend().historyMove(from, to).catch(() => {});
  emit('path:renamed', a, b);
  emit('fs:tree');
  toast(edits.length ? `Renamed. ${edits.length} link${edits.length === 1 ? '' : 's'} updated.` : 'Renamed.');
  return true;
}

export async function renameHeading(doc: Doc, headingIndex: number) {
  const heads = scanOf(doc.view.state).headings;
  const hd = heads[headingIndex];
  if (!hd) return;
  const name = await promptDialog('Rename heading', 'New heading text. Links to this heading are updated too.', hd.text, 'Rename');
  if (!name || name.trim() === hd.text) return;
  const text = doc.view.state.doc.toString();
  const line = doc.view.state.doc.lineAt(hd.from);
  const m = /^(\s{0,3}#{1,6}\s+)(.*?)(\s+#+\s*)?$/.exec(line.text);
  const edits: Edit[] = [];
  const newSlug = slugify(name.trim());
  if (m) {
    edits.push({ path: doc.path ?? '', from: line.from + m[1].length, to: line.from + m[1].length + m[2].length, insert: name.trim(), line: hd.line, before: m[2] });
  } else {
    edits.push({ path: doc.path ?? '', from: line.from, to: line.to, insert: name.trim(), line: hd.line, before: line.text });
  }
  const matches = (l: LinkRef) => {
    const a = decodeURIComponent(l.anchor).toLowerCase();
    return a === hd.slug || a === hd.text.toLowerCase();
  };
  // Links inside this document.
  for (const l of scanOf(doc.view.state).links) {
    if (!l.anchor || !matches(l)) continue;
    const r = doc.path ? resolveLink(doc.path, l) : { kind: l.target ? 'missing' : 'self' };
    if (r.kind !== 'self' && !(r.kind === 'file' && doc.path && norm((r as any).path) === norm(doc.path))) continue;
    const raw = text.slice(l.from, l.to);
    const next = raw.startsWith('[[') ? rewriteLink(text, l, l.target, name.trim()) : raw.replace('#' + l.anchor, '#' + newSlug);
    if (next !== raw) edits.push({ path: doc.path ?? '', from: l.from, to: l.to, insert: next, line: l.line, before: raw });
  }
  // Links from other documents.
  if (doc.path) {
    for (const f of index.files.values()) {
      if (norm(f.path) === norm(doc.path)) continue;
      const cur = currentEntry(f);
      for (const l of cur.links) {
        if (!l.anchor || !matches(l)) continue;
        const r = resolveLink(f.path, l);
        if (r.kind !== 'file' || norm(r.path) !== norm(doc.path)) continue;
        const raw = cur.text.slice(l.from, l.to);
        const next = raw.startsWith('[[') ? rewriteLink(cur.text, l, l.target, name.trim()) : raw.replace('#' + l.anchor, '#' + newSlug);
        if (next !== raw) edits.push({ path: f.path, from: l.from, to: l.to, insert: next, line: l.line, before: raw });
      }
    }
  }
  const linkEdits = edits.slice(1);
  if (linkEdits.length && !(await preview('Rename heading', `The heading becomes "${name.trim()}". These links point at it and will follow:`, linkEdits, 'Rename'))) return;
  const own = edits.filter((e) => e.path === (doc.path ?? ''));
  doc.view.dispatch({ changes: own.map((e) => ({ from: e.from, to: e.to, insert: e.insert })), userEvent: 'input.refactor' });
  await applyEdits(edits.filter((e) => e.path !== (doc.path ?? '')));
  toast(linkEdits.length ? `Heading renamed. ${linkEdits.length} link${linkEdits.length === 1 ? '' : 's'} updated.` : 'Heading renamed.');
}

export function registerRefactor() {
  register(
    {
      id: 'file.rename',
      title: 'Rename this file (updates links)',
      group: 'File',
      run: async (path?: string) => {
        const p = path ?? active()?.path;
        if (!p) return;
        const name = await promptDialog('Rename', 'New name', basename(p), 'Next');
        if (!name || name === basename(p)) return;
        const clean = name.replace(/[\\/:*?"<>|]/g, '-');
        await renamePath(p, join(dirname(p), isMarkdown(p) && !extname(clean) ? clean + extname(p) : clean));
      },
      when: () => true,
    },
    {
      id: 'refactor.heading',
      title: 'Rename the heading at the cursor (updates links)',
      group: 'Edit',
      run: (i?: number) => {
        const d = active();
        if (!d) return;
        let idx = i;
        if (idx === undefined) {
          const pos = d.view.state.selection.main.head;
          idx = -1;
          scanOf(d.view.state).headings.forEach((hd, k) => {
            if (hd.from <= pos) idx = k;
          });
        }
        if (idx === undefined || idx < 0) return toast('Put the cursor in or under a heading first.');
        renameHeading(d, idx);
      },
      when: () => !!active(),
    },
  );
}
