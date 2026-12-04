// In-browser backend: an in-memory folder. It lets the whole editor run and be
// tested without the desktop shell. Nothing here touches the real disk.

import type { AiRequest, Backend, FsEvent, HistoryEntry, Initial, LoadedFile, TreeNode, FileStat } from './api';
import { sampleBinary, sampleFiles } from './sample';
import { basename, dirname, isImage, isMarkdown, norm } from '../core/path';
import { hashText } from '../core/fidelity';

/** Very large files open in the desktop app only. */
const noLarge = (): Promise<never> => Promise.reject(new Error('Very large files open in the desktop app.'));

export function createWebBackend(): Backend {
  const files = new Map<string, { text: string; mtime: number }>();
  const binary = new Map<string, string>(Object.entries(sampleBinary));
  const dirs = new Set<string>();
  const store = new Map<string, unknown>();
  const history = new Map<string, (HistoryEntry & { text: string })[]>();
  const fsListeners: ((e: FsEvent) => void)[] = [];
  const aiListeners: ((e: any) => void)[] = [];
  const aborts = new Map<string, AbortController>();
  let clock = Date.now();

  for (const [p, text] of Object.entries(sampleFiles)) files.set(p, { text, mtime: clock });
  const addDirs = (p: string) => {
    let d = dirname(p);
    while (d && d !== '/' && !dirs.has(d)) {
      dirs.add(d);
      d = dirname(d);
    }
  };
  [...files.keys(), ...binary.keys()].forEach(addDirs);

  const fire = (e: FsEvent) => fsListeners.forEach((l) => l(e));
  const lsGet = (k: string) => {
    try {
      return JSON.parse(localStorage.getItem('lampnote:' + k) ?? 'null');
    } catch {
      return null;
    }
  };
  const lsSet = (k: string, v: unknown) => {
    try {
      localStorage.setItem('lampnote:' + k, JSON.stringify(v));
    } catch {
      /* private mode */
    }
  };

  const api: Backend = {
    kind: 'web',
    async init(): Promise<Initial> {
      return {
        settings: lsGet('settings') ?? {},
        session: { folder: '/Notes', files: ['/Notes/Welcome.md'], active: '/Notes/Welcome.md' },
        cliFiles: [],
        platform: 'web',
        version: '0.1.0',
        pandoc: false,
        git: false,
        hasAnthropicKey: false,
      };
    },
    async saveSettings(s) {
      lsSet('settings', s);
    },
    async saveSession() {},
    async pickFolder() {
      return '/Notes';
    },
    async pickFiles() {
      return null;
    },
    async pickSave(defaultPath) {
      return defaultPath;
    },

    async readTree(root): Promise<TreeNode> {
      const r = norm(root);
      const build = (dir: string): TreeNode => {
        const children: TreeNode[] = [];
        for (const d of dirs) if (dirname(d) === dir) children.push(build(d));
        for (const p of [...files.keys(), ...binary.keys()]) {
          if (dirname(p) === dir) children.push({ name: basename(p), path: p, dir: false });
        }
        children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
        return { name: basename(dir) || dir, path: dir, dir: true, children };
      };
      return build(r);
    },
    async listFiles(root) {
      const r = norm(root) + '/';
      const md: FileStat[] = [];
      const assets: FileStat[] = [];
      for (const [p, f] of files) {
        if (!p.startsWith(r)) continue;
        (isMarkdown(p) ? md : assets).push({ path: p, mtime: f.mtime, size: f.text.length });
      }
      for (const p of binary.keys()) if (p.startsWith(r)) assets.push({ path: p, mtime: clock, size: 100 });
      return { md, assets };
    },
    async readText(path): Promise<LoadedFile> {
      const f = files.get(norm(path));
      if (!f) throw new Error('File not found: ' + path);
      return { text: f.text, bom: false, encoding: 'utf8', mtime: f.mtime, size: f.text.length };
    },
    async readTexts(paths) {
      return paths.filter((p) => files.has(norm(p))).map((p) => ({ path: p, text: files.get(norm(p))!.text }));
    },
    async writeText(path, text) {
      const p = norm(path);
      const existed = files.has(p);
      const mtime = ++clock;
      files.set(p, { text, mtime });
      addDirs(p);
      if (!existed) fire({ type: 'add', path: p });
      return { mtime };
    },
    async sameBytes(path, text) {
      return files.get(norm(path))?.text === text;
    },
    async readBinary(path) {
      const b = binary.get(norm(path));
      if (!b) throw new Error('File not found: ' + path);
      return b;
    },
    async writeBinary(path, base64) {
      const p = norm(path);
      const mime = /\.svg$/i.test(p) ? 'image/svg+xml' : /\.jpe?g$/i.test(p) ? 'image/jpeg' : 'image/png';
      binary.set(p, base64.startsWith('data:') ? base64 : `data:${mime};base64,${base64}`);
      addDirs(p);
      fire({ type: 'add', path: p });
    },
    async exists(path) {
      const p = norm(path);
      return files.has(p) || binary.has(p) || dirs.has(p);
    },
    async fileStat(path) {
      const p = norm(path);
      const f = files.get(p);
      if (f) return { size: f.text.length, mtime: f.mtime, dir: false };
      if (binary.has(p)) return { size: binary.get(p)!.length, mtime: clock, dir: false };
      return dirs.has(p) ? { size: 0, mtime: clock, dir: true } : null;
    },
    // Files to read (PDFs, books…): the in-browser test folder keeps pictures only, as data addresses.
    async readerOpen(path) {
      const b = binary.get(norm(path));
      if (!b) throw new Error('File not found: ' + path);
      return { size: atob(b.split(',')[1] ?? '').length, mtime: clock };
    },
    async readBytes(path, offset, length) {
      const b = binary.get(norm(path));
      if (!b) throw new Error('File not found: ' + path);
      const raw = atob(b.split(',')[1] ?? '');
      const out = new Uint8Array(Math.max(0, Math.min(length, raw.length - offset)));
      for (let i = 0; i < out.length; i++) out[i] = raw.charCodeAt(offset + i);
      return out;
    },
    async readerSiblings(path) {
      return [norm(path)];
    },
    pdfAppend: async () => {
      throw new Error('PDFs are changed by the desktop app only.');
    },
    pdfWriteNew: async () => {
      throw new Error('PDFs are changed by the desktop app only.');
    },
    pdfGoBack: async () => {
      throw new Error('PDFs are changed by the desktop app only.');
    },
    pdfRangeUrl: async () => {
      throw new Error('Only the desktop app has an address for a PDF.');
    },
    saveBytesAs: async () => {
      throw new Error('Files are saved by the desktop app only.');
    },
    pickPdf: async () => null,
    sevenOpen: async () => {
      throw new Error('7-Zip comics are opened by the desktop app only.');
    },
    sevenRead: async () => new Uint8Array(),
    sevenClose: async () => {},
    // Very large files are read by the desktop app's large-file core; the in-browser folder has none.
    largeAvailable: async () => null,
    largeHead: noLarge,
    largeOpen: noLarge,
    largeInfo: noLarge,
    largeRows: noLarge,
    largeRowRaw: noLarge,
    largeCell: noLarge,
    largeFilter: noLarge,
    largeSort: noLarge,
    largeClearView: noLarge,
    largeStats: noLarge,
    largeJob: noLarge,
    largeCancelJob: noLarge,
    largeSave: noLarge,
    largeRefresh: noLarge,
    largeClose: async () => {},
    async mkdir(path) {
      dirs.add(norm(path));
      addDirs(norm(path));
      fire({ type: 'addDir', path: norm(path) });
    },
    async rename(from, to) {
      const a = norm(from);
      const b = norm(to);
      const moveIn = (map: Map<string, any>) => {
        for (const key of [...map.keys()]) {
          if (key === a || key.startsWith(a + '/')) {
            const v = map.get(key);
            map.delete(key);
            map.set(b + key.slice(a.length), v);
          }
        }
      };
      moveIn(files);
      moveIn(binary);
      for (const d of [...dirs]) {
        if (d === a || d.startsWith(a + '/')) {
          dirs.delete(d);
          dirs.add(b + d.slice(a.length));
        }
      }
      addDirs(b);
      fire({ type: 'unlink', path: a });
      fire({ type: 'add', path: b });
    },
    async copyFile(from, to) {
      const a = norm(from);
      if (files.has(a)) files.set(norm(to), { text: files.get(a)!.text, mtime: ++clock });
      if (binary.has(a)) binary.set(norm(to), binary.get(a)!);
      addDirs(norm(to));
      fire({ type: 'add', path: norm(to) });
    },
    async trash(path) {
      const a = norm(path);
      for (const key of [...files.keys()]) if (key === a || key.startsWith(a + '/')) files.delete(key);
      for (const key of [...binary.keys()]) if (key === a || key.startsWith(a + '/')) binary.delete(key);
      for (const d of [...dirs]) if (d === a || d.startsWith(a + '/')) dirs.delete(d);
      fire({ type: 'unlink', path: a });
    },

    async watch() {},
    onFsEvent(cb) {
      fsListeners.push(cb);
    },
    onOpenFile() {},
    onCommand() {},

    async storeGet<T>(name: string) {
      return (store.has(name) ? store.get(name) : lsGet('store:' + name)) as T | null;
    },
    async storeSet(name, value) {
      store.set(name, value);
      lsSet('store:' + name, value);
    },

    async historyAdd(path, text, reason) {
      const p = norm(path);
      const list = history.get(p) ?? [];
      const hash = hashText(text);
      if (list.length && list[0].hash === hash) return list[0].id;
      const id = String(++clock);
      list.unshift({ id, path: p, time: Date.now(), reason, size: text.length, hash, text });
      history.set(p, list.slice(0, 200));
      return id;
    },
    async historyMove(from, to) {
      const a = norm(from);
      const list = history.get(a);
      if (!list) return;
      history.delete(a);
      history.set(norm(to), [...list, ...(history.get(norm(to)) ?? [])]);
    },
    async historyList(path) {
      return (history.get(norm(path)) ?? []).map(({ text, ...rest }) => rest);
    },
    async historyGet(id, path) {
      return history.get(norm(path))?.find((e) => e.id === id)?.text ?? null;
    },

    assetUrl(path) {
      const p = norm(path);
      if (binary.has(p)) return binary.get(p)!;
      return '';
    },
    async openExternal(url) {
      window.open(url, '_blank', 'noopener');
    },
    async showInFolder() {},
    async setWindow(opts) {
      if (opts.title) document.title = opts.title;
    },
    async closeWindow() {},
    async setZoom(percent) {
      (document.body.style as any).zoom = String(percent / 100);
      return percent;
    },
    async editAction(name) {
      document.execCommand(name === 'pastePlain' ? 'paste' : name);
    },

    async exportPdf() {
      throw new Error('PDF export needs the desktop app. Use "Print" in the browser for now.');
    },
    async pandoc() {
      return { ok: false, message: 'Pandoc export needs the desktop app.' };
    },

    async gitInfo() {
      return { repo: null };
    },
    async gitShow() {
      return null;
    },
    async gitStatus() {
      return [];
    },
    async gitLog() {
      return [];
    },
    async gitCommit() {
      return { ok: false, message: 'Git needs the desktop app.' };
    },
    async gitSync() {
      return { ok: false, message: 'Git needs the desktop app.' };
    },

    async aiModels(provider, baseUrl) {
      if (provider !== 'ollama') return [];
      try {
        const r = await fetch(baseUrl.replace(/\/$/, '') + '/api/tags');
        const j = await r.json();
        return (j.models ?? []).map((m: any) => m.name);
      } catch {
        return [];
      }
    },
    async aiStart(req: AiRequest, baseUrl: string) {
      const send = (e: any) => aiListeners.forEach((l) => l({ id: req.id, ...e }));
      if (req.provider !== 'ollama') {
        send({ type: 'error', text: 'In the browser test build only a local Ollama model can be used.' });
        return;
      }
      try {
        const url = baseUrl.replace(/\/$/, '') + '/api/chat';
        const body = { model: req.model, stream: true, messages: [{ role: 'system', content: req.system }, ...req.messages] };
        const controller = new AbortController();
        aborts.set(req.id, controller);
        const post = (extra: object) =>
          fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal, body: JSON.stringify({ ...body, ...extra }) });
        let r = await post({ think: false });
        if (r.status === 400) r = await post({});
        if (!r.ok || !r.body) throw new Error('Ollama answered ' + r.status);
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const j = JSON.parse(line);
            if (j.message?.content) send({ type: 'delta', text: j.message.content });
          }
        }
        send({ type: 'done' });
      } catch (err: any) {
        send({ type: 'error', text: String(err?.message ?? err) });
      }
    },
    async aiStop(id) {
      aborts.get(id)?.abort();
      aborts.delete(id);
    },
    onAiEvent(cb) {
      aiListeners.push(cb);
    },
    async setAnthropicKey() {
      return false;
    },
    async aiProviders() {
      return [];
    },
    async setAiKey() {
      return false;
    },
    async runCode() {
      return { ok: false, output: 'Running code needs the desktop app.' };
    },
    async listPlugins() {
      return [];
    },
    async listThemes() {
      return [];
    },
    async listIconPacks() {
      return [];
    },
    async installIconPackFile() {
      return { error: 'Icon packs are added in the desktop app.' };
    },
    async installIconPackUrl() {
      return { error: 'Icon packs are added in the desktop app.' };
    },
    async removeIconPack() {},
  };

  // Test hook: pretend another program (such as an AI agent) changed a file.
  (window as any).__lampnoteMock = {
    externalEdit(path: string, text: string) {
      const p = norm(path);
      const existed = files.has(p);
      files.set(p, { text, mtime: ++clock });
      addDirs(p);
      fire({ type: existed ? 'change' : 'add', path: p });
    },
    read(path: string) {
      return files.get(norm(path))?.text ?? null;
    },
    list() {
      return [...files.keys(), ...binary.keys()];
    },
  };

  return api;
}

export { isImage };
