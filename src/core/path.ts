// Small path helpers. Inside the app every path uses forward slashes.

export function norm(p: string): string {
  let s = p.replace(/\\/g, '/');
  const parts: string[] = [];
  const lead = s.startsWith('/') ? '/' : '';
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' && parts.length && parts[parts.length - 1] !== '..' && !/^[A-Za-z]:$/.test(parts[parts.length - 1])) parts.pop();
    else parts.push(seg);
  }
  return lead + parts.join('/');
}

export function dirname(p: string): string {
  const s = norm(p);
  const i = s.lastIndexOf('/');
  if (i < 0) return '';
  if (i === 0) return '/';
  return s.slice(0, i);
}

export function basename(p: string, ext?: string): string {
  const s = norm(p);
  let b = s.slice(s.lastIndexOf('/') + 1);
  if (ext && b.toLowerCase().endsWith(ext.toLowerCase())) b = b.slice(0, -ext.length);
  return b;
}

export function extname(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i).toLowerCase() : '';
}

export function stem(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(0, i) : b;
}

export function join(...parts: string[]): string {
  return norm(parts.filter(Boolean).join('/'));
}

export function isAbsolute(p: string): boolean {
  return /^([A-Za-z]:[\\/]|\/)/.test(p);
}

/** Path of `to` as seen from the folder `fromDir`. */
export function relative(fromDir: string, to: string): string {
  const a = norm(fromDir).split('/').filter(Boolean);
  const b = norm(to).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  const up = a.slice(i).map(() => '..');
  return [...up, ...b.slice(i)].join('/') || '.';
}

export function isMarkdown(p: string): boolean {
  return /\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(p);
}

export function isImage(p: string): boolean {
  return /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico)$/i.test(p);
}

export function isRemote(url: string): boolean {
  return /^(https?:)?\/\//i.test(url);
}

/** Decode a link target written in Markdown (percent-escapes, angle brackets). */
export function decodeTarget(t: string): string {
  let s = t.trim();
  if (s.startsWith('<') && s.endsWith('>')) s = s.slice(1, -1);
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** Encode a file path for use as a Markdown link target. */
export function encodeTarget(p: string): string {
  return /[\s()<>]/.test(p) ? encodeURI(p).replace(/\(/g, '%28').replace(/\)/g, '%29') : p;
}

/**
 * A file or folder was renamed: move every record that is keyed by a path
 * under it. Returns true when something moved.
 */
export function rekeyPaths<T>(map: Record<string, T>, from: string, to: string): boolean {
  const a = norm(from);
  const al = a.toLowerCase();
  const b = norm(to);
  let moved = false;
  for (const key of Object.keys(map)) {
    const kl = norm(key).toLowerCase();
    if (kl === al || kl.startsWith(al + '/')) {
      map[b + norm(key).slice(a.length)] = map[key];
      delete map[key];
      moved = true;
    }
  }
  return moved;
}

export function slugify(text: string): string {
  // GitHub-style heading anchors.
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}
