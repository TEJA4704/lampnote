// Sharing: checks before export, HTML, PDF, Word and other formats through
// Pandoc, a package with its pictures (TextBundle), copy as rich text, the
// GitHub preview and slide shows.

import { backend } from '../backend/api';
import { debounce, on } from '../app/bus';
import { register } from '../app/commands';
import { active, docText as rawText, saveDoc, type Doc } from '../app/docs';
import { asMarkdown } from '../kinds/exportText';
import { brokenLinks, resolveWiki } from '../app/index';
import { isDark, settings } from '../app/settings';
import { basename, decodeTarget, dirname, extname, isAbsolute, isRemote, join, relative, stem } from '../core/path';
import { scan } from '../core/scan';
import { chartToSvg, checkMermaid, makeAssetResolver, renderGraphviz, renderMermaid, sanitizeHtml } from '../render/blocks';
import { renderMarkdown, splitFrontMatter, type RenderOptions } from '../render/markdown';
import themesCss from '../styles/themes.css?raw';
import contentCss from '../styles/content.css?raw';
import { clear, escapeHtml, h, icon } from '../ui/dom';
import { openModal, toast } from '../ui/overlays';
import { registerRightPanel, toggleRight } from '../ui/shell';

export interface Built {
  root: HTMLElement;
  warnings: string[];
  title: string;
}

/**
 * The document as Markdown, which is what everything here works on. A file of another kind is
 * turned into Markdown first: a table as a table, anything else as a listing of its text
 * (src/kinds/exportText.ts), so that a CSV or a log is exported as what it is.
 */
const docText = (doc: Doc) => asMarkdown(doc, rawText(doc));

/** Render a document to finished HTML: sanitised, with diagrams and charts drawn. */
export async function buildContent(text: string, docPath: string | null, opts: RenderOptions & { images?: 'asset' | 'embed' | 'keep' } = {}): Promise<Built> {
  const r = renderMarkdown(text, {
    ...opts,
    resolveLink: (href) => {
      if (href.startsWith('wiki:')) {
        const [name, anchor] = href.slice(5).split('#');
        const target = resolveWiki(name, docPath);
        if (!target) return '#';
        const rel = docPath ? relative(dirname(docPath), target) : target;
        return encodeURI(rel) + (anchor ? '#' + anchor : '');
      }
      return href;
    },
  });
  const resolver = makeAssetResolver(docPath);
  const root = document.createElement('div');
  root.className = 'md-content';
  root.innerHTML = sanitizeHtml(r.html, opts.images === 'keep' ? undefined : resolver);
  const warnings = [...r.warnings];

  if (opts.images === 'embed') {
    for (const img of Array.from(root.querySelectorAll('img'))) {
      const src = img.getAttribute('src') ?? '';
      const m = /^local:\/\/file\/(.+)$/.exec(src);
      if (!m) continue;
      try {
        const path = decodeURIComponent(m[1]);
        const b64 = await backend().readBinary(path);
        const ext = extname(path).slice(1).replace('jpg', 'jpeg').replace('svg', 'svg+xml');
        img.setAttribute('src', b64.startsWith('data:') ? b64 : `data:image/${ext};base64,${b64}`);
      } catch {
        warnings.push(`A picture could not be embedded: ${src}`);
      }
    }
  }

  for (const block of Array.from(root.querySelectorAll<HTMLElement>('.render-block'))) {
    const lang = block.dataset.lang ?? '';
    const code = block.querySelector('pre')?.textContent ?? '';
    let res: { svg: string } | { error: string };
    if (lang === 'mermaid') res = await renderMermaid(code);
    else if (lang === 'dot' || lang === 'graphviz') res = await renderGraphviz(code);
    else if (lang === 'markmap') {
      try {
        const holder = document.createElement('div');
        holder.style.cssText = 'position:absolute;left:-9999px;top:0;width:760px;height:420px';
        document.body.append(holder);
        const { renderMarkmapInto } = await import('./mindmap');
        await renderMarkmapInto(holder, code, undefined, 420);
        await new Promise((r2) => setTimeout(r2, 500));
        res = { svg: holder.querySelector('svg')?.outerHTML ?? '' };
        holder.remove();
      } catch (e: any) {
        res = { error: String(e?.message ?? e) };
      }
    } else res = await chartToSvg(code, docPath);
    if ('svg' in res && res.svg) block.innerHTML = res.svg;
    else {
      warnings.push(`A ${lang} block could not be drawn: ${'error' in res ? res.error : 'unknown problem'}`);
      block.innerHTML = `<pre><code>${escapeHtml(code)}</code></pre>`;
    }
  }
  const title = /^title:\s*(.+)$/m.exec(r.frontMatter)?.[1]?.replace(/^["']|["']$/g, '') ?? scan(text).title ?? '';
  return { root, warnings, title };
}

function lightTheme(): string {
  return settings.lightTheme;
}

/**
 * The language a document is written in: `lang:` (or `language:`) in the
 * front matter if present, otherwise judged from the script of its letters.
 * Used for the exported page's language and for choosing a read-aloud voice.
 */
export function docLanguage(text: string): string {
  const { front, body } = splitFrontMatter(text);
  const declared = /^(?:lang|language):\s*["']?([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)/m.exec(front)?.[1];
  if (declared) return declared;
  const sample = body.slice(0, 20000);
  const letters = sample.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return 'en';
  const share = (re: RegExp) => (sample.match(re)?.length ?? 0) / letters;
  if (share(/[ఀ-౿]/g) > 0.3) return 'te';
  if (share(/[ऀ-ॿ]/g) > 0.3) return 'hi';
  if (share(/[஀-௿]/g) > 0.3) return 'ta';
  if (share(/[ಀ-೿]/g) > 0.3) return 'kn';
  return 'en';
}

export async function standaloneHtml(doc: Doc, embedImages: boolean): Promise<string> {
  const built = await buildContent(docText(doc), doc.path, { mathml: true, images: embedImages ? 'embed' : 'keep' });
  const theme = isDark() ? settings.darkTheme : lightTheme();
  return `<!doctype html>
<html lang="${docLanguage(docText(doc))}" data-theme="${theme}" data-tables="${settings.tableStyle}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(built.title || stem(doc.title))}</title>
<style>
${themesCss}
${contentCss}
html { background: var(--bg); }
body { margin: 0; }
main { max-width: calc(${settings.lineWidth} * 1ch + 48px); margin: 0 auto; padding: 56px 24px 96px; --font-size: ${settings.fontSize}px; --line-height: ${settings.lineHeight}; }
math { font-size: 1.1em; }
</style>
</head>
<body>
<main class="md-content">
${built.root.innerHTML}
</main>
</body>
</html>
`;
}

// ---------- checks before export ----------

interface Check {
  level: 'ok' | 'warn' | 'bad';
  text: string;
}

export async function preflight(doc: Doc, forGithub = false): Promise<Check[]> {
  const out: Check[] = [];
  const text = docText(doc);
  const sc = scan(text);
  const base = doc.path ? dirname(doc.path) : null;
  let missing = 0;
  let remote = 0;
  for (const l of sc.links.filter((x) => x.kind === 'image')) {
    if (isRemote(l.target)) {
      remote++;
      continue;
    }
    if (/^data:/i.test(l.target) || !l.target) continue;
    const clean = decodeTarget(l.target);
    const abs = isAbsolute(clean) ? clean : base ? join(base, clean) : null;
    const wiki = !/[/.]/.test(l.target) ? resolveWiki(l.target, doc.path) : null;
    if (!wiki && (!abs || !(await backend().exists(abs)))) {
      missing++;
      out.push({ level: 'bad', text: `Picture not found: ${l.target} (line ${l.line + 1})` });
    }
  }
  if (!missing) out.push({ level: 'ok', text: 'All local pictures were found.' });
  if (remote) out.push({ level: 'warn', text: `${remote} picture${remote === 1 ? ' is' : 's are'} loaded from the internet and need a connection to show.` });
  if (doc.path) {
    const broken = brokenLinks(doc.path);
    for (const b of broken) out.push({ level: 'bad', text: `Broken link: ${b.link.text || b.link.target} — ${b.reason} (line ${b.link.line + 1})` });
    if (!broken.length) out.push({ level: 'ok', text: 'All links to other documents work.' });
  }
  const fences = [...text.matchAll(/^```mermaid[^\n]*\n([\s\S]*?)^```/gm)];
  let badDiagrams = 0;
  for (const f of fences) {
    const err = await checkMermaid(f[1]);
    if (err) {
      badDiagrams++;
      out.push({ level: 'bad', text: `A diagram has an error: ${err}` });
    }
  }
  if (fences.length && !badDiagrams) out.push({ level: 'ok', text: `${fences.length} diagram${fences.length === 1 ? '' : 's'} drew without errors.` });
  if (forGithub) {
    const w = renderMarkdown(text, { github: true }).warnings;
    for (const x of w) out.push({ level: 'warn', text: x });
    if (!w.length) out.push({ level: 'ok', text: 'Everything here is supported on GitHub.' });
  }
  return out;
}

function checkList(checks: Check[]): HTMLElement {
  const ul = h('ul', { class: 'preflight', style: { paddingLeft: '18px', margin: '0' } });
  for (const c of checks) ul.append(h('li', { class: c.level === 'ok' ? 'ok' : c.level === 'bad' ? 'bad' : 'warnc' }, h('span', { style: { color: 'var(--text)' } }, c.text)));
  return ul;
}

async function withChecks(doc: Doc, title: string, go: () => Promise<void>, forGithub = false) {
  const checks = await preflight(doc, forGithub);
  const problems = checks.filter((c) => c.level !== 'ok');
  if (!problems.length) return go();
  const m = openModal(title);
  m.body.append(h('p', { style: { marginTop: '0' } }, 'A few things to know before this is shared:'), checkList(checks));
  m.foot.append(
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
    h('button', { class: 'btn primary', onclick: () => { m.close(); go().catch((e) => toast(String(e?.message ?? e))); } }, 'Continue anyway'),
  );
}

// ---------- exports ----------

function defaultOut(doc: Doc, ext: string): string {
  return (doc.path ? doc.path.replace(/\.[^./]+$/, '') : stem(doc.title)) + '.' + ext;
}

async function exportHtml() {
  const doc = active();
  if (!doc) return;
  await withChecks(doc, 'Export as a web page', async () => {
    const out = await backend().pickSave(defaultOut(doc, 'html'), [{ name: 'Web page', extensions: ['html'] }]);
    if (!out) return;
    await backend().writeText(out, await standaloneHtml(doc, true));
    toast('Web page saved.', { label: 'Show', run: () => backend().showInFolder(out) });
  });
}

async function exportPdf() {
  const doc = active();
  if (!doc) return;
  await withChecks(doc, 'Export as PDF', async () => {
    const web = backend().kind === 'web';
    const out = web ? 'print' : await backend().pickSave(defaultOut(doc, 'pdf'), [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!out) return;
    const built = await buildContent(docText(doc), doc.path, { images: 'asset' });
    const holder = h('div', { class: `print-root theme-${lightTheme()} theme-print`, lang: docLanguage(docText(doc)) });
    if (built.title) holder.dataset.title = built.title;
    holder.append(built.root);
    document.body.append(holder);
    document.body.classList.add('printing');
    try {
      await Promise.all(Array.from(holder.querySelectorAll('img')).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
      await (document as any).fonts?.ready;
      if (web) window.print();
      else {
        await backend().exportPdf('', out, { pageSize: settings.pdfPageSize, landscape: false, margin: 18, pageNumbers: settings.pdfPageNumbers });
        toast('PDF saved.', { label: 'Show', run: () => backend().showInFolder(out) });
      }
    } finally {
      document.body.classList.remove('printing');
      holder.remove();
    }
  });
}

async function exportPandoc(format: string, ext: string, label: string) {
  const doc = active();
  if (!doc) return;
  if (!doc.path) return toast('Save the document first.');
  if (doc.dirty) await saveDoc(doc, true);
  const out = await backend().pickSave(defaultOut(doc, ext), [{ name: label, extensions: [ext] }]);
  if (!out) return;
  const args = ['--from', 'gfm+wikilinks_title_after_pipe+mark+tex_math_dollars+yaml_metadata_block', '--resource-path', dirname(doc.path), '--standalone'];
  const bib = /^bibliography:\s*(.+)$/m.exec(splitFrontMatter(docText(doc)).front)?.[1];
  if (bib || /\[@[\w:.-]+/.test(docText(doc))) args.push('--citeproc');
  const r = await backend().pandoc(doc.path, out, format, args);
  if (r.ok) toast(`${label} saved.`, { label: 'Show', run: () => backend().showInFolder(out) });
  else {
    const m = openModal(`Could not export as ${label}`);
    m.body.append(
      h('p', { style: { marginTop: '0' } }, 'Word, EPUB, LaTeX and similar formats are made by a free program called Pandoc. It was not found, or it reported a problem:'),
      h('div', { class: 'run-output' }, r.message || 'Pandoc is not installed.'),
      h('p', null, 'Install it from pandoc.org/installing.html, then restart Lampnote.'),
    );
    m.foot.append(h('button', { class: 'btn', onclick: () => backend().openExternal('https://pandoc.org/installing.html') }, 'Open pandoc.org'), h('button', { class: 'btn primary', onclick: () => m.close() }, 'Close'));
  }
}

async function exportBundle() {
  const doc = active();
  if (!doc) return;
  if (!doc.path) return toast('Save the document first.');
  const pack = await collectDependencies(docText(doc), doc.path);

  // Show what will travel before anything is written.
  const go = await new Promise<boolean>((resolve) => {
    let done = false;
    const m = openModal('Package this document', { onClose: () => !done && resolve(false) });
    const kinds: [Dependency['kind'], string][] = [
      ['picture', 'Pictures'],
      ['data', 'Chart data'],
      ['file', 'Other linked files'],
    ];
    m.body.append(h('p', { style: { marginTop: '0' } }, 'The package holds the document and everything it needs to look the same on another computer:'));
    for (const [kind, title] of kinds) {
      const list = pack.deps.filter((d) => d.kind === kind);
      if (!list.length) continue;
      m.body.append(h('div', { class: 'group-title' }, title, h('span', { class: 'count' }, String(list.length))));
      for (const d of list) m.body.append(h('div', { class: 'row muted' }, icon(kind === 'picture' ? 'image' : kind === 'data' ? 'chart' : 'file', 14), h('span', { class: 'label' }, d.name)));
    }
    if (!pack.deps.length) m.body.append(h('p', { style: { color: 'var(--muted)' } }, 'This document has no pictures, chart data or attached files.'));
    if (pack.missing.length) {
      m.body.append(h('div', { class: 'group-title', style: { color: 'var(--danger)' } }, 'Not found, so not included', h('span', { class: 'count' }, String(pack.missing.length))));
      for (const x of pack.missing) m.body.append(h('div', { class: 'row muted' }, icon('shield', 14), h('span', { class: 'label' }, x)));
    }
    if (pack.otherDocs) {
      m.body.append(h('p', { style: { color: 'var(--faint)', fontSize: '12px' } }, `${pack.otherDocs} link${pack.otherDocs === 1 ? '' : 's'} to other documents ${pack.otherDocs === 1 ? 'is' : 'are'} left as written; those documents are not part of this package.`));
    }
    const finish = (v: boolean) => {
      done = true;
      m.close();
      resolve(v);
    };
    m.foot.append(h('button', { class: 'btn', onclick: () => finish(false) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => finish(true) }, 'Save package…'));
  });
  if (!go) return;
  const out = await backend().pickSave(defaultOut(doc, 'textpack'), [{ name: 'TextBundle package', extensions: ['textpack'] }]);
  if (!out) return;
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const d of pack.deps) zip.file('assets/' + d.name, d.base64, { base64: true });
  zip.file('text.md', pack.text);
  zip.file('info.json', JSON.stringify({ version: 2, type: 'net.daringfireball.markdown', transient: false, creatorIdentifier: 'app.lampnote' }, null, 2));
  await backend().writeBinary(out, await zip.generateAsync({ type: 'base64' }));
  toast(`Package saved with ${pack.deps.length} file${pack.deps.length === 1 ? '' : 's'}${pack.missing.length ? `; ${pack.missing.length} not found` : ''}.`, { label: 'Show', run: () => backend().showInFolder(out) });
}

interface Dependency {
  abs: string;
  name: string;
  kind: 'picture' | 'data' | 'file';
  base64: string;
}

async function fileAsBase64(abs: string): Promise<string> {
  try {
    const b = await backend().readBinary(abs);
    if (!b.startsWith('data:')) return b;
    const comma = b.indexOf(',');
    return /;base64/i.test(b.slice(0, comma)) ? b.slice(comma + 1) : btoa(unescape(encodeURIComponent(decodeURIComponent(b.slice(comma + 1)))));
  } catch {
    const t = await backend().readText(abs);
    return btoa(unescape(encodeURIComponent(t.text)));
  }
}

/**
 * Everything a document needs in order to look the same elsewhere: its
 * pictures, the data files its charts read, and other local files it links
 * to. Returns the document text with those references pointed at assets/.
 */
export async function collectDependencies(
  text: string,
  docPath: string,
): Promise<{ text: string; deps: Dependency[]; missing: string[]; otherDocs: number }> {
  const base = dirname(docPath);
  const deps = new Map<string, Dependency>();
  const missing: string[] = [];
  const edits: { from: number; to: number; insert: string }[] = [];
  let otherDocs = 0;

  const take = async (target: string, kind: Dependency['kind']): Promise<string | null> => {
    const clean = decodeTarget(target.split('#')[0].split('?')[0]);
    const abs = isAbsolute(clean) ? clean : join(base, clean);
    const key = abs.toLowerCase();
    const have = deps.get(key);
    if (have) return have.name;
    if (!(await backend().exists(abs))) {
      if (!missing.includes(target)) missing.push(target);
      return null;
    }
    let name = basename(abs);
    let n = 1;
    while ([...deps.values()].some((d) => d.name.toLowerCase() === name.toLowerCase())) name = `${stem(abs)}-${n++}${extname(abs)}`;
    deps.set(key, { abs, name, kind, base64: await fileAsBase64(abs) });
    return name;
  };
  const local = (t: string) => !!t && !isRemote(t) && !/^(data:|mailto:|tel:|#)/i.test(t) && !(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[a-z]:[\\/]/i.test(t));

  // Pictures and other linked files.
  for (const l of scan(text).links) {
    if (l.kind === 'wiki' || !local(l.target)) continue;
    const isDoc = /\.(md|markdown|mdown|mkd|mdx)$/i.test(l.target) || !/\.[a-z0-9]+$/i.test(l.target);
    if (l.kind === 'link' && isDoc) {
      otherDocs++;
      continue;
    }
    const name = await take(l.target, l.kind === 'image' ? 'picture' : 'file');
    if (!name) continue;
    const raw = text.slice(l.from, l.to);
    const next = raw.replace(l.target, 'assets/' + encodeURI(name));
    if (next !== raw) edits.push({ from: l.from, to: l.to, insert: next });
  }

  // Data files read by chart blocks ("url" inside a Vega or Vega-Lite block).
  const fence = /^(```|~~~)(vega-lite|vega)[^\n]*\n([\s\S]*?)\n\1[ \t]*$/gm;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(text))) {
    const bodyStart = m.index + m[0].indexOf('\n') + 1;
    const body = m[3];
    const url = /"url"\s*:\s*("(?:[^"\\]|\\.)*")/g;
    let u: RegExpExecArray | null;
    while ((u = url.exec(body))) {
      let target: string;
      try {
        target = JSON.parse(u[1]);
      } catch {
        continue;
      }
      if (!local(target)) continue;
      const name = await take(target, 'data');
      if (!name) continue;
      const at = bodyStart + u.index + u[0].length - u[1].length;
      edits.push({ from: at, to: at + u[1].length, insert: JSON.stringify('assets/' + name) });
    }
  }

  let out = text;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return { text: out, deps: [...deps.values()], missing, otherDocs };
}

async function copyRich() {
  const doc = active();
  if (!doc) return;
  const sel = doc.view.state.selection.main;
  const text = sel.empty ? docText(doc) : doc.view.state.sliceDoc(sel.from, sel.to);
  const built = await buildContent(text, doc.path, { mathml: true, images: 'embed' });
  const html = built.root.innerHTML;
  await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([built.root.innerText], { type: 'text/plain' }) })]);
  toast(sel.empty ? 'Document copied as formatted text.' : 'Selection copied as formatted text.');
}

// ---------- GitHub preview ----------

function githubPanel(el: HTMLElement) {
  el.style.padding = '0';
  const notes = h('div', { style: { padding: '8px 14px 0' } });
  const page = h('div', { class: `gh-preview ${isDark() ? 'theme-github-dark' : 'theme-github'}`, style: { background: 'var(--bg)', color: 'var(--text)', minHeight: '100%' } });
  el.append(notes, page);
  let token = 0;
  const draw = async () => {
    const doc = active();
    const mine = ++token;
    if (!doc) {
      clear(page);
      clear(notes);
      page.append(h('div', { class: 'side-empty' }, 'Open a document to preview it.'));
      return;
    }
    page.className = `gh-preview ${isDark() ? 'theme-github-dark' : 'theme-github'}`;
    const built = await buildContent(docText(doc), doc.path, { github: true, images: 'asset' });
    if (mine !== token) return;
    clear(page);
    page.append(built.root);
    clear(notes);
    if (built.warnings.length) {
      notes.append(
        h(
          'div',
          { class: 'banner warn', style: { margin: '0 0 8px', alignItems: 'flex-start', flexDirection: 'column', gap: '2px' } },
          h('strong', null, 'Will look different on GitHub'),
          ...built.warnings.map((w) => h('div', null, '• ' + w)),
        ),
      );
    } else notes.append(h('div', { style: { color: 'var(--ok)', padding: '0 0 6px' } }, 'Everything here is supported on GitHub.'));
  };
  const redraw = debounce(draw, 500);
  const offs = [on('doc:changed', (d: Doc) => d === active() && redraw()), on('theme', draw)];
  draw();
  return () => offs.forEach((off) => off());
}

// ---------- slides ----------

function splitSlides(text: string): string[] {
  const body = splitFrontMatter(text).body;
  const slides: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fm) fence = fence ? (line.trim().startsWith(fence[0]) ? null : fence) : fm[1];
    if (!fence && /^ {0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      slides.push(cur.join('\n'));
      cur = [];
    } else cur.push(line);
  }
  slides.push(cur.join('\n'));
  return slides.filter((s) => s.trim());
}

async function present() {
  const doc = active();
  if (!doc) return;
  const slides = splitSlides(docText(doc));
  if (!slides.length) return toast('Nothing to present. Separate slides with a line containing only ---');
  const pos = doc.view.state.selection.main.head;
  let i = Math.max(0, Math.min(slides.length - 1, splitSlides(docText(doc).slice(0, pos) + '\n').length - 1));
  const stage = h('div', { class: 'slide md-content' });
  const count = h('div', { class: 'slide-count' });
  const overlay = h('div', { class: 'present', tabindex: '0', role: 'dialog', 'aria-label': 'Slide show' }, stage, count);
  const show = async () => {
    const built = await buildContent(slides[i], doc.path, { images: 'asset' });
    clear(stage);
    stage.append(...Array.from(built.root.childNodes));
    count.textContent = `${i + 1} / ${slides.length}   ·   Esc to close`;
  };
  const close = () => {
    overlay.remove();
    backend().setWindow({ fullscreen: false }).catch(() => {});
    doc.view.focus();
  };
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) i = Math.min(slides.length - 1, i + 1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) i = Math.max(0, i - 1);
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = slides.length - 1;
    else if (e.key === 'Escape') return close();
    else if (e.key.toLowerCase() === 'f') return void backend().setWindow({ fullscreen: true });
    else return;
    e.preventDefault();
    show();
  });
  overlay.addEventListener('click', (e) => {
    i = e.clientX < window.innerWidth / 3 ? Math.max(0, i - 1) : Math.min(slides.length - 1, i + 1);
    show();
  });
  document.body.append(overlay);
  overlay.focus();
  await show();
}

export function registerShare() {
  registerRightPanel({ id: 'preview', title: 'GitHub preview', icon: 'github', render: githubPanel });
  register(
    { id: 'share.github', title: 'Preview as it will look on GitHub', group: 'Share', run: () => toggleRight('preview'), when: () => !!active() },
    { id: 'share.html', title: 'Export as a web page (HTML)', group: 'Share', run: exportHtml, when: () => !!active() },
    { id: 'share.pdf', title: 'Export as PDF', group: 'Share', keys: 'Ctrl+Shift+E', run: exportPdf, when: () => !!active() },
    { id: 'share.docx', title: 'Export as Word (.docx)', group: 'Share', run: () => exportPandoc('docx', 'docx', 'Word document'), when: () => !!active() },
    { id: 'share.epub', title: 'Export as EPUB', group: 'Share', run: () => exportPandoc('epub', 'epub', 'EPUB book'), when: () => !!active() },
    { id: 'share.latex', title: 'Export as LaTeX', group: 'Share', run: () => exportPandoc('latex', 'tex', 'LaTeX file'), when: () => !!active() },
    { id: 'share.odt', title: 'Export as OpenDocument (.odt)', group: 'Share', run: () => exportPandoc('odt', 'odt', 'OpenDocument file'), when: () => !!active() },
    { id: 'share.bundle', title: 'Package the document with its pictures and chart data (TextBundle)', group: 'Share', run: exportBundle, when: () => !!active() },
    { id: 'share.copyRich', title: 'Copy as formatted text (for email or Word)', group: 'Share', keys: 'Ctrl+Shift+C', run: copyRich, when: () => !!active() },
    { id: 'share.present', title: 'Start slide show (slides are split by ---)', group: 'Share', keys: 'F5', run: present, when: () => !!active() },
    {
      id: 'share.check',
      title: 'Check this document before sharing',
      group: 'Share',
      run: async () => {
        const doc = active();
        if (!doc) return;
        const checks = await preflight(doc, true);
        const m = openModal('Checks before sharing');
        m.body.append(checkList(checks));
        m.foot.append(h('button', { class: 'btn primary', onclick: () => m.close() }, icon('check'), 'Done'));
      },
      when: () => !!active(),
    },
  );
}
