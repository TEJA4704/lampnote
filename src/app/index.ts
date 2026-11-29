// The folder index: one in-memory picture of every Markdown file in the open
// folder. It powers quick open, search, backlinks, link checks, tags, safe
// renames and the note graph. It is built in the background, a batch at a time.

import { backend } from '../backend/api';
import { emit } from './bus';
import { scan, type LinkRef, type ScanResult } from '../core/scan';
import { basename, decodeTarget, dirname, isAbsolute, isImage, isMarkdown, isRemote, join, norm, stem } from '../core/path';

export interface FileEntry {
  path: string;
  name: string; // file name without extension
  mtime: number;
  text: string;
  scan: ScanResult;
}

export const index = {
  root: null as string | null,
  files: new Map<string, FileEntry>(),
  assets: new Set<string>(),
  ready: false,
  building: false,
};

const key = (p: string) => norm(p).toLowerCase();
const byKey = new Map<string, string>();
const assetKeys = new Map<string, string>();

function put(path: string, text: string, mtime: number) {
  const p = norm(path);
  index.files.set(p, { path: p, name: stem(p), mtime, text, scan: scan(text.replace(/\r\n?/g, '\n')) });
  byKey.set(key(p), p);
}

export async function buildIndex(root: string | null) {
  index.root = root;
  index.files.clear();
  index.assets.clear();
  byKey.clear();
  assetKeys.clear();
  index.ready = false;
  if (!root) {
    emit('index:updated');
    return;
  }
  index.building = true;
  try {
    const { md, assets } = await backend().listFiles(root);
    for (const a of assets) {
      index.assets.add(norm(a.path));
      assetKeys.set(key(a.path), norm(a.path));
    }
    const list = md.filter((f) => f.size < 2_000_000).slice(0, 6000);
    for (let i = 0; i < list.length; i += 60) {
      if (index.root !== root) return;
      const batch = list.slice(i, i + 60);
      const texts = await backend().readTexts(batch.map((f) => f.path));
      const mtimes = new Map(batch.map((f) => [norm(f.path), f.mtime]));
      for (const t of texts) put(t.path, t.text, mtimes.get(norm(t.path)) ?? 0);
      if (i % 240 === 0) emit('index:updated');
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    index.building = false;
    index.ready = true;
    emit('index:updated');
  }
}

export function updateIndexed(path: string, text: string) {
  if (!index.root || !inRoot(path) || !isMarkdown(path)) return;
  put(path, text, Date.now());
  emit('index:updated');
}

export function removeIndexed(path: string) {
  const p = norm(path);
  let changed = false;
  for (const f of [...index.files.keys()]) {
    if (f === p || f.startsWith(p + '/')) {
      index.files.delete(f);
      byKey.delete(key(f));
      changed = true;
    }
  }
  for (const a of [...index.assets]) {
    if (a === p || a.startsWith(p + '/')) {
      index.assets.delete(a);
      assetKeys.delete(key(a));
      changed = true;
    }
  }
  if (changed) emit('index:updated');
}

export function addAsset(path: string) {
  if (!index.root || !inRoot(path)) return;
  index.assets.add(norm(path));
  assetKeys.set(key(path), norm(path));
}

export function inRoot(path: string): boolean {
  return !!index.root && (key(path) === key(index.root) || key(path).startsWith(key(index.root) + '/'));
}

/** Find the file a [[wiki link]] points at. */
export function resolveWiki(name: string, fromPath?: string | null): string | null {
  const wanted = name.replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase().trim();
  if (!wanted) return null;
  let best: string | null = null;
  let bestScore = -1;
  for (const f of index.files.values()) {
    const full = f.path.replace(/\.[^./]+$/, '').toLowerCase();
    if (!(full === wanted || full.endsWith('/' + wanted))) continue;
    let score = 1;
    if (fromPath && dirname(f.path).toLowerCase() === dirname(fromPath).toLowerCase()) score += 2;
    score -= f.path.split('/').length * 0.01;
    if (score > bestScore) {
      best = f.path;
      bestScore = score;
    }
  }
  return best;
}

export type Resolved =
  | { kind: 'file'; path: string }
  | { kind: 'asset'; path: string }
  | { kind: 'external' }
  | { kind: 'self' }
  | { kind: 'missing'; path: string };

/** Work out where a link written in `fromPath` leads. */
export function resolveLink(fromPath: string, link: LinkRef): Resolved {
  if (link.kind === 'wiki' || (link.kind === 'image' && !/[/.]/.test(link.target) && link.target && resolveWiki(link.target, fromPath))) {
    if (!link.target) return { kind: 'self' };
    const p = resolveWiki(link.target, fromPath);
    return p ? { kind: 'file', path: p } : { kind: 'missing', path: link.target };
  }
  const t = link.target;
  if (!t) return { kind: 'self' };
  if (isRemote(t) || /^(mailto:|tel:|data:|ref:)/i.test(t) || (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[a-z]:[\\/]/i.test(t))) return { kind: 'external' };
  const clean = decodeTarget(t.split('?')[0]);
  const abs = isAbsolute(clean) ? norm(clean) : join(dirname(fromPath), clean);
  const k = key(abs);
  if (byKey.has(k)) return { kind: 'file', path: byKey.get(k)! };
  if (assetKeys.has(k)) return { kind: 'asset', path: assetKeys.get(k)! };
  if (!/\.[a-z0-9]+$/i.test(abs) && byKey.has(k + '.md')) return { kind: 'file', path: byKey.get(k + '.md')! };
  return { kind: 'missing', path: abs };
}

export interface Backlink {
  from: string;
  line: number;
  context: string;
  link: LinkRef;
}

function contextOf(entry: FileEntry, line: number): string {
  const lines = entry.text.replace(/\r\n?/g, '\n').split('\n');
  let a = line;
  let b = line;
  while (a > 0 && lines[a - 1].trim() && line - a < 2) a--;
  while (b < lines.length - 1 && lines[b + 1].trim() && b - line < 2) b++;
  return lines.slice(a, b + 1).join(' ').trim().slice(0, 320);
}

export function backlinksTo(path: string): Backlink[] {
  const target = key(path);
  const out: Backlink[] = [];
  for (const f of index.files.values()) {
    if (key(f.path) === target) continue;
    for (const l of f.scan.links) {
      const r = resolveLink(f.path, l);
      if ((r.kind === 'file' || r.kind === 'asset') && key(r.path) === target) {
        out.push({ from: f.path, line: l.line, context: contextOf(f, l.line), link: l });
      }
    }
  }
  return out;
}

export function outgoingFrom(path: string): { link: LinkRef; resolved: Resolved }[] {
  const f = index.files.get(norm(path));
  if (!f) return [];
  return f.scan.links.map((link) => ({ link, resolved: resolveLink(f.path, link) }));
}

export function brokenLinks(onlyPath?: string): { from: string; link: LinkRef; reason: string }[] {
  const out: { from: string; link: LinkRef; reason: string }[] = [];
  for (const f of index.files.values()) {
    if (onlyPath && key(f.path) !== key(onlyPath)) continue;
    for (const l of f.scan.links) {
      const r = resolveLink(f.path, l);
      if (r.kind === 'missing') out.push({ from: f.path, link: l, reason: 'File not found' });
      else if (l.anchor && (r.kind === 'file' || r.kind === 'self')) {
        const targetFile = r.kind === 'self' ? f : index.files.get(r.path);
        const anchor = decodeTarget(l.anchor).toLowerCase();
        if (targetFile && !targetFile.scan.headings.some((h) => h.slug === anchor || h.text.toLowerCase() === anchor)) {
          out.push({ from: f.path, link: l, reason: `No heading "${l.anchor}"` });
        }
      }
    }
  }
  return out;
}

export function unusedAssets(): string[] {
  const used = new Set<string>();
  for (const f of index.files.values()) {
    for (const l of f.scan.links) {
      const r = resolveLink(f.path, l);
      if (r.kind === 'asset') used.add(key(r.path));
    }
  }
  return [...index.assets].filter((a) => isImage(a) && !used.has(key(a))).sort();
}

export function allTags(): Map<string, { path: string; line: number }[]> {
  const map = new Map<string, { path: string; line: number }[]>();
  for (const f of index.files.values()) {
    for (const t of f.scan.tags) {
      const list = map.get(t.tag) ?? [];
      list.push({ path: f.path, line: t.line });
      map.set(t.tag, list);
    }
  }
  return new Map([...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])));
}

export interface SearchHit {
  path: string;
  line: number;
  col: number;
  length: number;
  text: string;
}

export function searchFolder(query: string, opts: { regex?: boolean; caseSensitive?: boolean; word?: boolean } = {}, limit = 400): SearchHit[] {
  const hits: SearchHit[] = [];
  if (!query) return hits;
  let re: RegExp;
  try {
    const src = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(opts.word ? `\\b(?:${src})\\b` : src, opts.caseSensitive ? 'g' : 'gi');
  } catch {
    return hits;
  }
  for (const f of index.files.values()) {
    const lines = f.text.split(/\r\n?|\n/);
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(lines[i]))) {
        if (!m[0]) {
          re.lastIndex++;
          continue;
        }
        hits.push({ path: f.path, line: i, col: m.index, length: m[0].length, text: lines[i] });
        if (hits.length >= limit) return hits;
        if (!re.global) break;
      }
    }
  }
  return hits;
}

export function allTasks(): { path: string; line: number; text: string; done: boolean }[] {
  const out: { path: string; line: number; text: string; done: boolean }[] = [];
  for (const f of index.files.values()) for (const t of f.scan.tasks) out.push({ path: f.path, ...t });
  return out;
}

export function graphAround(path: string | null): { nodes: { id: string; label: string; me: boolean }[]; links: { source: string; target: string }[] } {
  const nodes = new Map<string, { id: string; label: string; me: boolean }>();
  const links: { source: string; target: string }[] = [];
  const add = (p: string, me = false) => {
    if (!nodes.has(p)) nodes.set(p, { id: p, label: stem(p), me });
  };
  const edges = new Set<string>();
  const link = (a: string, b: string) => {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (a === b || edges.has(k)) return;
    edges.add(k);
    links.push({ source: a, target: b });
  };
  const visit = (p: string) => {
    const f = index.files.get(p);
    if (!f) return;
    for (const l of f.scan.links) {
      const r = resolveLink(f.path, l);
      if (r.kind === 'file') {
        add(r.path);
        link(f.path, r.path);
      }
    }
  };
  if (path && index.files.has(norm(path))) {
    const me = norm(path);
    add(me, true);
    visit(me);
    for (const b of backlinksTo(me)) {
      add(b.from);
      link(b.from, me);
    }
    for (const n of [...nodes.keys()]) if (n !== me) visit(n);
  } else {
    for (const f of [...index.files.values()].slice(0, 400)) {
      add(f.path);
      visit(f.path);
    }
  }
  return { nodes: [...nodes.values()].slice(0, 300), links: links.filter((l) => nodes.has(l.source) && nodes.has(l.target)) };
}

export { basename };
