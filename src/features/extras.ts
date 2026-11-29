// Smaller features: offline grammar check, citations from a .bib file, the
// Git panel, the selection bubble, custom themes and plugins.

import { linter, type Diagnostic } from '@codemirror/lint';
import { EditorView } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { backend, type GitFile, type GitInfo } from '../backend/api';
import { debounce, on } from '../app/bus';
import { register, run } from '../app/commands';
import { active, docs, openFile, saveAll, type Doc } from '../app/docs';
import { index } from '../app/index';
import { runtime, settings } from '../app/settings';
import { workspace } from '../app/workspace';
import { basename, dirname } from '../core/path';
import { toggleWrap } from '../editor/format';
import { RENDERED_LANGS, blockRenderers } from '../render/markdown';
import { clear, h, icon, iconButton } from '../ui/dom';
import { confirmDialog, toast } from '../ui/overlays';
import { setCustomThemes } from '../ui/settingsView';
import { registerSidePanel, showSide } from '../ui/shell';

// ---------- grammar (Harper, runs on this computer) ----------

let harper: Promise<any> | null = null;

function loadHarper(): Promise<any> {
  harper ??= (async () => {
    const [{ LocalLinter, WorkerLinter }, { binary }] = await Promise.all([import('harper.js'), import('harper.js/binary')]);
    try {
      const w = new WorkerLinter({ binary });
      await w.setup();
      return w;
    } catch {
      const l = new LocalLinter({ binary });
      await l.setup();
      return l;
    }
  })();
  return harper;
}

/** Harper counts characters; the editor counts UTF-16 units. */
function charToUnit(text: string): (i: number) => number {
  if (!/[\ud800-\udfff]/.test(text)) return (i) => i;
  const map: number[] = [];
  let unit = 0;
  for (const ch of text) {
    map.push(unit);
    unit += ch.length;
  }
  map.push(unit);
  return (i) => map[Math.min(i, map.length - 1)];
}

const grammarExtension = linter(
  async (view): Promise<Diagnostic[]> => {
    const text = view.state.doc.toString();
    if (text.length > 400000) return [];
    let lints: any[];
    try {
      const l = await loadHarper();
      lints = await l.lint(text, { language: 'markdown', isolateEnglish: true });
    } catch (err) {
      console.warn('grammar check unavailable', err);
      return [];
    }
    const conv = charToUnit(text);
    const tree = syntaxTree(view.state);
    const out: Diagnostic[] = [];
    for (const lint of lints.slice(0, 400)) {
      const span = lint.span();
      const from = conv(span.start);
      const to = conv(span.end);
      if (to <= from || to > text.length) continue;
      const kind = String(lint.lint_kind());
      if (kind === 'Spelling') continue; // the spelling check already covers this
      let skip = false;
      for (let n: any = tree.resolveInner(from, 1); n; n = n.parent) {
        if (['FencedCode', 'CodeBlock', 'InlineCode', 'FrontMatter', 'MathBlock', 'InlineMath', 'URL', 'HTMLBlock', 'HTMLTag', 'WikiLink'].includes(n.name)) skip = true;
      }
      if (skip) continue;
      const suggestions: any[] = lint.suggestions();
      out.push({
        from,
        to,
        severity: 'info',
        source: kind,
        message: lint.message(),
        actions: suggestions.slice(0, 4).map((s) => {
          const kindNo = Number(s.kind());
          const rep = String(s.get_replacement_text());
          return {
            name: kindNo === 1 ? 'Remove' : kindNo === 2 ? `Add "${rep}"` : `"${rep}"`,
            apply(v: EditorView, a: number, b: number) {
              if (kindNo === 1) v.dispatch({ changes: { from: a, to: b } });
              else if (kindNo === 2) v.dispatch({ changes: { from: b, insert: rep } });
              else v.dispatch({ changes: { from: a, to: b, insert: rep } });
            },
          };
        }),
      });
    }
    return out;
  },
  { delay: 900 },
);

function applyGrammar() {
  for (const d of docs) d.handle.setSlot('grammar', settings.grammar ? grammarExtension : []);
}

// ---------- citations ----------

interface Cite {
  key: string;
  title: string;
}

let cites: Cite[] = [];

const loadCitations = debounce(async () => {
  const bibs = [...index.assets].filter((a) => /\.bib$/i.test(a)).slice(0, 8);
  const found: Cite[] = [];
  for (const b of bibs) {
    try {
      const f = await backend().readText(b);
      const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)\n\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(f.text))) {
        if (/^(comment|string|preamble)$/i.test(m[1])) continue;
        const title = /\btitle\s*=\s*[{"]+([^}"]+)/i.exec(m[3])?.[1] ?? '';
        const author = /\bauthor\s*=\s*[{"]+([^}"]+)/i.exec(m[3])?.[1]?.split(/\s+and\s+/)[0] ?? '';
        const year = /\b(?:year|date)\s*=\s*[{"]*(\d{4})/i.exec(m[3])?.[1] ?? '';
        found.push({ key: m[2], title: [author.split(',')[0], year, title].filter(Boolean).join(' · ').slice(0, 90) });
      }
    } catch {
      /* unreadable file */
    }
  }
  cites = found;
}, 800);

// ---------- Git panel ----------

function gitPanel(el: HTMLElement) {
  const body = h('div');
  const render = async () => {
    clear(body);
    const start = active()?.path ?? workspace.folder;
    if (!start) {
      body.append(h('div', { class: 'side-empty' }, 'Open a folder or a saved document first.'));
      return;
    }
    let info: GitInfo;
    try {
      info = await backend().gitInfo(start);
    } catch {
      info = { repo: null };
    }
    clear(body);
    if (!info.repo) {
      body.append(
        h('div', { class: 'side-empty' }, backend().kind === 'web' ? 'Git works in the desktop app.' : 'This folder is not a Git repository. Versions are still kept automatically under Versions.'),
      );
      return;
    }
    const repo = info.repo;
    let files: GitFile[] = [];
    try {
      files = await backend().gitStatus(repo);
    } catch {
      /* ignore */
    }
    body.append(
      h('div', { class: 'row muted', title: repo }, icon('branch', 14), h('span', { class: 'label' }, `${basename(repo)} · ${info.branch ?? ''}`)),
      h('div', { class: 'group-title' }, 'Changed files', h('span', { class: 'count' }, String(files.length))),
    );
    if (!files.length) body.append(h('div', { class: 'side-empty' }, 'Nothing has changed since the last commit.'));
    const picked = new Set(files.map((f) => f.path));
    for (const f of files.slice(0, 200)) {
      const cb = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Include ' + f.path });
      cb.onchange = () => (cb.checked ? picked.add(f.path) : picked.delete(f.path));
      const state = (f.index + f.working).trim() || '?';
      body.append(
        h(
          'div',
          { class: 'row', title: f.path },
          cb,
          h('span', { class: 'label', onclick: () => /\.(md|markdown|txt)$/i.test(f.path) && openFile(repo + '/' + f.path).then(() => run('review.git')) }, f.path),
          h('span', { class: 'meta' }, state === '??' ? 'new' : state.includes('D') ? 'deleted' : state.includes('A') ? 'added' : 'changed'),
        ),
      );
    }
    if (files.length) {
      const msg = h('textarea', { class: 'field', rows: 2, placeholder: 'What changed? (commit message)', style: { marginTop: '8px' }, 'aria-label': 'Commit message' });
      msg.addEventListener('keydown', (e) => e.stopPropagation());
      const commit = h('button', { class: 'btn primary', style: { marginTop: '6px' } }, icon('commit'), 'Commit');
      commit.onclick = async () => {
        if (!msg.value.trim()) return toast('Write a short message that says what changed.');
        if (!picked.size) return toast('Tick at least one file.');
        await saveAll();
        const r = await backend().gitCommit(repo, [...picked], msg.value.trim());
        toast(r.ok ? 'Committed.' : 'Commit failed: ' + r.message);
        render();
      };
      body.append(msg, commit);
    }
    const sync = async (action: 'pull' | 'push') => {
      if (action === 'push' && !(await confirmDialog('Push to the remote?', `This sends your commits on "${info.branch}" to ${info.remote || 'the remote repository'}. Other people with access will see them.`, 'Push'))) return;
      toast(action === 'pull' ? 'Pulling…' : 'Pushing…');
      const r = await backend().gitSync(repo, action);
      toast(r.ok ? (action === 'pull' ? 'Pulled.' : 'Pushed.') : `${action === 'pull' ? 'Pull' : 'Push'} failed: ${r.message}`);
      render();
    };
    if (info.remote) {
      body.append(
        h(
          'div',
          { style: { display: 'flex', gap: '6px', marginTop: '10px' } },
          h('button', { class: 'btn small', onclick: () => sync('pull') }, icon('down', 14), 'Pull'),
          h('button', { class: 'btn small', onclick: () => sync('push') }, icon('up', 14), 'Push'),
        ),
      );
    }
  };
  el.append(h('div', { class: 'side-title' }, h('span', null, 'Git'), iconButton('refresh', 'Refresh', render)), body);
  const offs = [on('doc:saved', debounce(render, 600)), on('doc:active', debounce(render, 300))];
  render();
  return () => offs.forEach((off) => off());
}

// ---------- selection bubble ----------

function initBubble() {
  let bubble: HTMLElement | null = null;
  const hide = () => {
    bubble?.remove();
    bubble = null;
  };
  const show = () => {
    hide();
    const doc = active();
    if (!doc || doc.handle.mode !== 'live' || doc.handle.reviewing) return;
    const v = doc.view;
    const sel = v.state.selection.main;
    if (sel.empty || !v.hasFocus) return;
    const a = v.coordsAtPos(sel.from);
    const b = v.coordsAtPos(sel.to);
    if (!a || !b) return;
    const btn = (label: string | Node, title: string, fn: () => void) => {
      const el = h('button', { class: 'icon-btn', title, 'aria-label': title }, label);
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', () => {
        fn();
        hide();
      });
      return el;
    };
    bubble = h(
      'div',
      { class: 'bubble', role: 'toolbar', 'aria-label': 'Format the selection' },
      btn('B', 'Bold (Ctrl+B)', () => toggleWrap('**')(v)),
      btn(h('i', null, 'I'), 'Italic (Ctrl+I)', () => toggleWrap('*')(v)),
      btn(icon('code', 14), 'Code', () => toggleWrap('`')(v)),
      btn(icon('pencil', 14), 'Highlight', () => toggleWrap('==')(v)),
      btn(icon('link', 14), 'Link (Ctrl+K)', () => run('edit.link')),
      btn(icon('comment', 14), 'Comment', () => run('review.comment')),
      btn(icon('note', 14), 'Private note', () => run('notes.add')),
      btn(icon('sparkles', 14), 'Ask AI to change this', () => run('ai.ask')),
    );
    document.body.append(bubble);
    const r = bubble.getBoundingClientRect();
    const top = Math.min(a.top, b.top) - r.height - 8;
    bubble.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, (a.left + b.right) / 2 - r.width / 2)) + 'px';
    bubble.style.top = (top < 48 ? Math.max(a.bottom, b.bottom) + 8 : top) + 'px';
  };
  let down = false;
  window.addEventListener('mousedown', (e) => {
    if (bubble && !bubble.contains(e.target as Node)) hide();
    down = !!(e.target as HTMLElement).closest?.('.cm-content');
  });
  window.addEventListener('mouseup', () => {
    if (down) setTimeout(show, 10);
    down = false;
  });
  window.addEventListener('keydown', hide, true);
  window.addEventListener('wheel', hide, { passive: true, capture: true });
  on('doc:changed', hide);
}

// ---------- custom themes and plugins ----------

async function loadThemes() {
  if (runtime.safeMode) return;
  try {
    const themes = await backend().listThemes();
    const list: { name: string; dark: boolean }[] = [];
    for (const t of themes) {
      const style = document.createElement('style');
      style.dataset.theme = t.name;
      style.textContent = t.css;
      document.head.append(style);
      list.push({ name: t.name, dark: /color-scheme:\s*dark|--dark:\s*1/.test(t.css) });
    }
    setCustomThemes(list);
  } catch {
    /* no custom themes */
  }
}

export interface PluginApi {
  addCommand(c: { id: string; title: string; keys?: string; run(): void }): void;
  addCss(css: string): void;
  addBlockRenderer(lang: string, render: (code: string, el: HTMLElement) => void | Promise<void>): void;
  onSave(fn: (path: string, text: string) => void): void;
  editor(): EditorView | null;
  insertText(text: string): void;
  toast(message: string): void;
}

const pluginsFound = runtime.plugins;

async function loadPlugins() {
  let list: { name: string; code: string }[] = [];
  try {
    list = await backend().listPlugins();
  } catch {
    return;
  }
  for (const p of list) pluginsFound.push({ name: p.name, running: false });
  if (runtime.safeMode) return;
  // A plugin is ordinary code with the same reach as the app itself, so each
  // one stays off until it is switched on in Settings.
  const waiting = list.filter((p) => !settings.enabledPlugins.includes(p.name)).map((p) => p.name);
  list = list.filter((p) => settings.enabledPlugins.includes(p.name));
  const known = (await backend().storeGet<string[]>('pluginsSeen')) ?? [];
  const fresh = waiting.filter((n) => !known.includes(n));
  if (fresh.length) {
    toast(`Plugin found: ${fresh.join(', ')}. It is switched off until you turn it on.`, { label: 'Settings', run: () => run('app.settings', 'plugins') });
    backend().storeSet('pluginsSeen', [...known, ...fresh]).catch(() => {});
  }
  const api: PluginApi = {
    addCommand: (c) => register({ id: 'plugin.' + c.id, title: c.title, group: 'Plugin', keys: c.keys, run: c.run }),
    addCss: (css) => {
      const s = document.createElement('style');
      s.textContent = css;
      document.head.append(s);
    },
    addBlockRenderer: (lang, render) => {
      blockRenderers.set(lang, render);
      RENDERED_LANGS.add(lang);
      for (const d of docs) d.handle.refresh();
    },
    onSave: (fn) => on('doc:saved', (d: Doc) => d.path && fn(d.path, d.view.state.doc.toString())),
    editor: () => active()?.view ?? null,
    insertText: (text) => {
      const v = active()?.view;
      if (v) v.dispatch(v.state.replaceSelection(text));
    },
    toast,
  };
  for (const p of list) {
    try {
      // `code` is a URL served by the app itself; plugins are files you placed in the plugins folder.
      const mod = await import(/* @vite-ignore */ p.code);
      await (mod.activate ?? mod.default)?.(api);
      const found = pluginsFound.find((x) => x.name === p.name);
      if (found) found.running = true;
    } catch (err) {
      console.error('plugin failed', p.name, err);
      toast(`The plugin "${p.name}" could not start.`);
    }
  }
}

export function registerExtras() {
  registerSidePanel({ id: 'git', title: 'Git', icon: 'branch', render: gitPanel });
  register(
    { id: 'git.show', title: 'Show Git changes', group: 'Git', run: () => showSide('git') },
    { id: 'write.grammar', title: 'Turn the grammar check on or off', group: 'Write', run: () => import('../app/settings').then((s) => s.setSetting('grammar', !settings.grammar)) },
    { id: 'app.pluginsFolder', title: 'Open the plugins and themes folder', group: 'App', run: () => backend().showInFolder('@userData') },
  );
  (window as any).__citations = () => cites;
  on('index:updated', loadCitations);
  on('settings', (k: string) => k === 'grammar' && applyGrammar());
  on('docs:changed', () => {
    if (settings.grammar) for (const d of docs) if (!(d as any)._grammar) {
      (d as any)._grammar = true;
      d.handle.setSlot('grammar', grammarExtension);
    }
  });
  initBubble();
  loadThemes();
  loadPlugins();
  void dirname;
}
