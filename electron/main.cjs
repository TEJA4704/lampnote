// Lampnote desktop shell (Electron main process).
//
// Safety model: the page runs sandboxed with no Node access. Everything it can
// do on this computer goes through the `api` table below. Documents can never
// run scripts, and the page cannot load code from the internet.

const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, safeStorage, session, Menu, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const fsp = fs.promises;
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const ai = require('./ai.cjs');
const background = require('./background.cjs');
background.prepare(app);

// Tests use their own data folder so they never touch your real settings.
if (process.env.LAMPNOTE_USER_DATA) app.setPath('userData', process.env.LAMPNOTE_USER_DATA);

// Until 28 Nov 2026 the app was called "Patram". On the first start under the
// new name, copy what it kept: settings, the open session, earlier versions,
// private notes and the reading record, themes and plugins. The old folder is
// left exactly as it is. The saved AI key is deliberately not copied; it has to
// be typed in again under Settings.
function adoptOldData() {
  if (process.env.LAMPNOTE_USER_DATA) return;
  try {
    const now = app.getPath('userData');
    const old = path.join(path.dirname(now), 'Patram');
    const marker = path.join(now, 'copied-from-patram.txt');
    if (path.basename(now) === 'Patram' || !fs.existsSync(old) || fs.existsSync(marker) || fs.existsSync(path.join(now, 'settings.json'))) return;
    fs.mkdirSync(now, { recursive: true });
    const copied = [];
    for (const name of ['settings.json', 'session.json', 'window.json', 'history', 'store', 'themes', 'plugins']) {
      const from = path.join(old, name);
      if (!fs.existsSync(from)) continue;
      fs.cpSync(from, path.join(now, name), { recursive: true, force: false, errorOnExist: false });
      copied.push(name);
    }
    fs.writeFileSync(marker, `Copied from ${old} on ${new Date().toISOString()}: ${copied.join(', ') || 'nothing to copy'}\n`);
  } catch (err) {
    console.error('Could not copy the data kept under the old name', err);
  }
}
adoptOldData();

const DEV = process.argv.includes('--dev');
const DEV_URL = 'http://localhost:5195';
const DIST = path.join(__dirname, '..', 'dist');
const fwd = (p) => String(p).replace(/\\/g, '/');
const MD_RE = /\.(md|markdown|mdown|mkd|mdx|txt)$/i;
// Every text file Lampnote opens: the same list the page uses (src/kinds/kinds.ts reads this file too).
const TEXT_KINDS = require('./text-kinds.json');
// The large-file core (Rust, native/). Without it everything works except opening very large files.
let native = null;
let nativeError = '';
try {
  native = require(path.join(__dirname, '..', 'native', 'lampnote-native.node'));
} catch (err) {
  nativeError = String(err && err.message ? err.message : err);
}
function core() {
  if (!native) throw new Error('Very large files cannot be opened in this build of Lampnote (the large-file part is missing: ' + nativeError.split('\n')[0] + ').');
  return native;
}
const TEXT_ENDINGS = Object.values(TEXT_KINDS.endings).join(' ').split(' ');
const TEXT_NAMES = new Set(Object.keys(TEXT_KINDS.names));
function isTextName(name) {
  const lower = String(name).toLowerCase();
  if (TEXT_NAMES.has(lower) || /^\.env(\.|$)/.test(lower) || /\.log(\.\d+|\.\d{4}-\d{2}-\d{2})?$/.test(lower)) return true;
  const dot = lower.lastIndexOf('.');
  return dot > 0 && TEXT_ENDINGS.includes(lower.slice(dot + 1));
}
// Files that are only read (PDFs, books, comics, pictures): read as bytes, never written.
const READER_ENDINGS = Object.entries(TEXT_KINDS.readers)
  .filter(([k]) => k !== '_')
  .flatMap(([, v]) => v.split(' '));
function isReaderName(name) {
  const lower = String(name).toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot > 0 && READER_ENDINGS.includes(lower.slice(dot + 1));
}
const ASSET_RE = /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|csv|tsv|bib|mp4|webm|mp3|wav|ogg|m4a|pdf)$/i;
// Half-written files from a save in progress (the second name is from before the app was renamed).
const TMP_RE = /\.(lampnote|patram)-tmp$/;
const MEDIA_RE =/\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|mp4|webm|mp3|wav|ogg|m4a)$/i;
const IGNORE_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target', '.next', '.nuxt', '.cache', '.venv', 'venv', 'env',
  '__pycache__', '.idea', '.vscode', '.gradle', 'vendor', 'bower_components', '.pytest_cache', '.mypy_cache', 'coverage',
  '$RECYCLE.BIN', 'System Volume Information', '.obsidian', '.trash',
]);

let win = null;
// The window buttons sit on a strip that has to follow the theme colour and the zoom.
let overlay = { color: '#f7f2e8', symbolColor: '#6e665a' };
let zoom = 1;
function applyOverlay() {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    win.setTitleBarOverlay({ ...overlay, height: Math.round(40 * zoom) });
  } catch {
    /* colour not understood */
  }
}
let allowClose = false;
let closeAskedAt = 0;
const allowedRoots = new Set();
// PDFs the PDF viewer fetches from the shell's own address (see pdfRangeUrl): a random token
// for each file, and the file a token stands for.
const pdfRangeFiles = new Map();
const pdfRangeTokens = new Map();
const userData = () => app.getPath('userData');

// ---------------------------------------------------------------- helpers

function isInside(file, root) {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function allowRoot(dir) {
  if (dir) allowedRoots.add(path.resolve(dir));
}

function isAllowed(file) {
  const f = path.resolve(file);
  for (const r of allowedRoots) if (isInside(f, r)) return true;
  return false;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(value));
  await fsp.rename(tmp, file);
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 60000, ...opts }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: err?.code });
    });
  });
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function decode(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.subarray(3).toString('utf8'), bom: true, encoding: 'utf8' };
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.subarray(2).toString('utf16le'), bom: true, encoding: 'utf16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return { text: swapped.toString('utf16le'), bom: true, encoding: 'utf16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), bom: false, encoding: 'utf8' };
  } catch {
    // Not valid UTF-8: keep every byte as it is so saving cannot damage the file.
    return { text: buf.toString('latin1'), bom: false, encoding: 'latin1' };
  }
}

function encode(text, opts = {}) {
  const enc = opts.encoding || 'utf8';
  if (enc === 'latin1') {
    // A one-byte encoding cannot hold every character. Refuse rather than write wrong ones.
    if (/[^\u0000-ÿ]/.test(text)) throw new Error('This file uses an old text encoding that cannot store some of these characters. Save it as UTF-8 instead.');
    return Buffer.from(text, 'latin1');
  }
  if (enc === 'utf16le') return Buffer.concat([opts.bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(text, 'utf16le')]);
  if (enc === 'utf16be') {
    const b = Buffer.from(text, 'utf16le');
    b.swap16();
    return Buffer.concat([opts.bom ? Buffer.from([0xfe, 0xff]) : Buffer.alloc(0), b]);
  }
  return Buffer.concat([opts.bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(text, 'utf8')]);
}

/** Write through a temporary file so a crash can never leave a half-written document. */
/**
 * Write a file so that a crash can never leave it half written: the new text goes into a
 * temporary file beside it, which then takes the place of the old one in a single step.
 * `ifMtime`: write only if the file still has this time ("nobody else has written it since").
 * It is checked as the very last thing before the swap, so that another program's write has
 * well under a millisecond in which it could slip through unseen.
 */
async function atomicWrite(file, buf, ifMtime) {
  const unchanged = async () => {
    if (!(typeof ifMtime === 'number' && ifMtime > 0)) return;
    const now = await fsp.stat(file).catch(() => null);
    if (now && Math.abs(now.mtimeMs - ifMtime) > 1) throw Object.assign(new Error('ECHANGED: the file changed on disk'), { code: 'ECHANGED' });
  };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // A read-only file: say so at once. (Left to the write below, Windows took over two seconds to refuse.)
  try {
    await fsp.access(file, fs.constants.W_OK);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw Object.assign(new Error('EPERM: the file is read-only'), { code: 'EPERM' });
  }
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(4).toString('hex')}.lampnote-tmp`);
  try {
    await fsp.writeFile(tmp, buf);
    await unchanged();
    await fsp.rename(tmp, file);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
      await unchanged();
      await fsp.writeFile(file, buf);
    } else throw err;
  }
}

async function walk(root, onFile, limit = 30000) {
  let count = 0;
  const visit = async (dir, depth) => {
    if (depth > 14 || count > limit) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (count > limit) return;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        await visit(path.join(dir, e.name), depth + 1);
      } else if (e.isFile() && (isTextName(e.name) || isReaderName(e.name) || ASSET_RE.test(e.name)) && !TMP_RE.test(e.name)) {
        count++;
        await onFile(path.join(dir, e.name), e.name);
      }
    }
  };
  await visit(root, 0);
}

// ---------------------------------------------------------------- watching

let watchers = [];
const pending = new Map();

function fileEvent(full, kind) {
  const base = path.basename(full);
  if (TMP_RE.test(base) ||base.startsWith('.~') || base.endsWith('~')) return;
  if (full.split(/[\\/]/).some((seg) => IGNORE_DIRS.has(seg))) return;
  clearTimeout(pending.get(full));
  pending.set(
    full,
    setTimeout(async () => {
      pending.delete(full);
      let st = null;
      try {
        st = await fsp.stat(full);
      } catch {
        /* gone */
      }
      const p = fwd(full);
      if (!st) send('fs-event', { type: path.extname(full) ? 'unlink' : 'unlinkDir', path: p });
      else if (st.isDirectory()) send('fs-event', { type: 'addDir', path: p });
      else if (isTextName(base) || isReaderName(base) || ASSET_RE.test(base)) send('fs-event', { type: kind === 'rename' ? 'add' : 'change', path: p });
    }, 70),
  );
}

function rewatch(root, extraFiles) {
  for (const w of watchers) {
    try {
      w.close();
    } catch {
      /* ignore */
    }
  }
  watchers = [];
  const add = (dir, recursive, only) => {
    try {
      const w = fs.watch(dir, { recursive, persistent: false }, (kind, name) => {
        if (!name) return;
        const full = path.join(dir, String(name));
        if (only && !only.has(path.resolve(full).toLowerCase())) return;
        fileEvent(full, kind);
      });
      w.on('error', () => {});
      watchers.push(w);
    } catch {
      /* folder vanished or cannot be watched */
    }
  };
  if (root) add(root, true, null);
  // Files opened from outside the folder: watch their own folders (the folder, not
  // the file, so "replace the file" saves by other programs are still seen).
  const outside = new Map();
  for (const f of extraFiles || []) {
    const abs = path.resolve(f);
    if (root && isInside(abs, path.resolve(root))) continue;
    const dir = path.dirname(abs);
    if (!outside.has(dir)) outside.set(dir, new Set());
    outside.get(dir).add(abs.toLowerCase());
  }
  for (const [dir, only] of outside) add(dir, false, only);
}

// ---------------------------------------------------------------- history

const histDir = (file) => path.join(userData(), 'history', crypto.createHash('sha1').update(path.resolve(file).toLowerCase()).digest('hex').slice(0, 20));

async function historyAdd(file, text, reason) {
  const dir = histDir(file);
  const indexFile = path.join(dir, 'index.json');
  const list = await readJson(indexFile, []);
  const hash = crypto.createHash('sha1').update(text).digest('hex');
  if (list.length && list[0].hash === hash) {
    // The same text is already the newest version. If this copy is a rescue
    // ("Unsaved edits…", "Before…"), say so on the label so it can be found.
    if (/Unsaved|Before/.test(reason) && !list[0].reason.includes(reason)) {
      list[0].reason = `${list[0].reason}, ${reason}`;
      await writeJson(indexFile, list);
    }
    return list[0].id;
  }
  const id = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, id + '.gz'), zlib.gzipSync(Buffer.from(text, 'utf8')));
  list.unshift({ id, path: fwd(file), time: Date.now(), reason, size: text.length, hash });
  // Keep everything from the last day, then thin out older versions. The newest
  // "last read" copy is always kept: it is what "changed since I last read" compares with.
  const lastRead = list.find((e) => /^(Read|Baseline)\b/.test(e.reason));
  const keep = new Set();
  const dayAgo = Date.now() - 86400000;
  let lastKept = Infinity;
  for (const e of list) {
    if (keep.size >= 300) break;
    if (keep.size < 40 || e.time > dayAgo || lastKept - e.time > 3600000 || e === lastRead || /Unsaved|Before/.test(e.reason)) {
      keep.add(e);
      lastKept = e.time;
    }
  }
  if (lastRead) keep.add(lastRead);
  for (const e of list) if (!keep.has(e)) fsp.rm(path.join(dir, e.id + '.gz'), { force: true }).catch(() => {});
  await writeJson(indexFile, list.filter((e) => keep.has(e)));
  return id;
}

async function historyMove(from, to) {
  const a = histDir(from);
  const b = histDir(to);
  if (a === b || !fs.existsSync(a)) return;
  if (!fs.existsSync(b)) {
    await fsp.mkdir(path.dirname(b), { recursive: true });
    await fsp.rename(a, b);
  } else {
    // The new name already has versions: put the two lists together.
    const merged = [...(await readJson(path.join(b, 'index.json'), [])), ...(await readJson(path.join(a, 'index.json'), []))].sort((x, y) => y.time - x.time);
    for (const f of await fsp.readdir(a)) if (f.endsWith('.gz')) await fsp.rename(path.join(a, f), path.join(b, f)).catch(() => {});
    await writeJson(path.join(b, 'index.json'), merged);
    await fsp.rm(a, { recursive: true, force: true });
  }
  const list = await readJson(path.join(b, 'index.json'), []);
  for (const e of list) e.path = fwd(to);
  await writeJson(path.join(b, 'index.json'), list);
}

// ---------------------------------------------------------------- git

/**
 * The full, long form of a path. Windows can hand over a short form
 * ("C:\Users\LONGNA~1\…"), while Git always answers with the long one; the two
 * must match before one can be worked out relative to the other.
 */
function longPath(p) {
  const full = path.resolve(p);
  try {
    return fs.realpathSync.native(full);
  } catch {
    return full;
  }
}

async function gitRepo(start) {
  let dir = start;
  try {
    if (!(await fsp.stat(start)).isDirectory()) dir = path.dirname(start);
  } catch {
    dir = path.dirname(start);
  }
  const r = await run('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
  return r.ok ? r.stdout.trim() : null;
}

// ---------------------------------------------------------------- the API the page may call

const api = {
  async init() {
    const settings = await readJson(path.join(userData(), 'settings.json'), {});
    // The session file is read at every start. Whatever it holds, the page gets the shape it expects.
    const rawSession = await readJson(path.join(userData(), 'session.json'), null);
    const s = rawSession && typeof rawSession === 'object' && !Array.isArray(rawSession) ? rawSession : {};
    const sessionData = {
      ...s,
      folder: typeof s.folder === 'string' ? s.folder : null,
      files: Array.isArray(s.files) ? s.files.filter((f) => typeof f === 'string') : [],
      active: typeof s.active === 'string' ? s.active : null,
    };
    const [pandoc, git] = await Promise.all([run('pandoc', ['--version']), run('git', ['--version'])]);
    return {
      settings,
      session: sessionData,
      cliFiles: cliFiles(process.argv),
      platform: process.platform,
      version: app.getVersion(),
      pandoc: pandoc.ok,
      git: git.ok,
      hasAnthropicKey: ai.hasKey(userData()),
      // "Lampnote.exe --safe" starts without plugins, theme files or your own CSS.
      safeMode: process.argv.includes('--safe'),
    };
  },
  async saveSettings(settings) {
    await writeJson(path.join(userData(), 'settings.json'), settings);
  },
  async saveSession(s) {
    await writeJson(path.join(userData(), 'session.json'), s);
  },

  async pickFolder() {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    allowRoot(r.filePaths[0]);
    return fwd(r.filePaths[0]);
  },
  async pickFiles() {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Everything Lampnote opens', extensions: TEXT_ENDINGS.concat(READER_ENDINGS) },
        { name: 'Text files', extensions: TEXT_ENDINGS },
        { name: 'PDFs and books (to read)', extensions: TEXT_KINDS.readers.pdf.split(' ').concat(TEXT_KINDS.readers.book.split(' ')) },
        { name: 'Comics and pictures (to look at)', extensions: TEXT_KINDS.readers.comic.split(' ').concat(TEXT_KINDS.readers.picture.split(' ')) },
        { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdx'] },
        { name: 'Tables (CSV, TSV)', extensions: ['csv', 'tsv', 'tab', 'psv'] },
        { name: 'Data and settings (JSON, YAML, TOML, INI, XML)', extensions: TEXT_KINDS.endings.json.split(' ').concat(TEXT_KINDS.endings.jsonl.split(' '), TEXT_KINDS.endings.settings.split(' '), TEXT_KINDS.endings.xml.split(' ')) },
        { name: 'Logs', extensions: ['log', 'out', 'err'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return r.canceled ? null : r.filePaths.map(fwd);
  },
  // A file the PDF viewer hands over (a page saved as a picture, pages copied out, a file that
  // was attached to the PDF): Windows' Save box, in the folder of the PDF, then the file written.
  // It never takes the place of the PDF it came from.
  async saveBytesAs(defaultPath, bytes, source) {
    const wanted = String(defaultPath || 'file');
    const name = path.basename(wanted).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 180) || 'file';
    const dir = path.isAbsolute(wanted) && isAllowed(path.dirname(wanted)) ? path.dirname(wanted) : app.getPath('downloads');
    const ext = path.extname(name).slice(1);
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(dir, name), filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [] });
    if (r.canceled || !r.filePath) return null;
    if (source && path.resolve(r.filePath).toLowerCase() === path.resolve(source).toLowerCase()) {
      throw Object.assign(new Error('ESAME: the file cannot take the place of the PDF it came from. Choose another name.'), { code: 'ESAME' });
    }
    await atomicWrite(r.filePath, Buffer.from(bytes));
    return fwd(r.filePath);
  },

  async pickSave(defaultPath, filters) {
    const r = await dialog.showSaveDialog(win, { defaultPath: defaultPath ? path.resolve(defaultPath) : undefined, filters });
    return r.canceled || !r.filePath ? null : fwd(r.filePath);
  },

  async readTree(root) {
    allowRoot(root);
    const rootNode = { name: path.basename(root) || root, path: fwd(root), dir: true, children: [] };
    const dirs = new Map([[path.resolve(root), rootNode]]);
    const ensure = (dir) => {
      const key = path.resolve(dir);
      let node = dirs.get(key);
      if (node) return node;
      const parent = ensure(path.dirname(key));
      node = { name: path.basename(key), path: fwd(key), dir: true, children: [] };
      parent.children.push(node);
      dirs.set(key, node);
      return node;
    };
    await walk(root, (file, name) => {
      ensure(path.dirname(file)).children.push({ name, path: fwd(file), dir: false });
    });
    const sort = (n) => {
      n.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      n.children.forEach((c) => c.dir && sort(c));
    };
    sort(rootNode);
    return rootNode;
  },
  async listFiles(root) {
    allowRoot(root);
    const md = [];
    const assets = [];
    await walk(root, async (file, name) => {
      if (MD_RE.test(name)) {
        try {
          const st = await fsp.stat(file);
          md.push({ path: fwd(file), mtime: st.mtimeMs, size: st.size });
        } catch {
          /* vanished */
        }
      } else assets.push({ path: fwd(file), mtime: 0, size: 0 });
    });
    return { md, assets };
  },
  async readText(file) {
    const st = await fsp.stat(file);
    if (st.size > 60 * 1024 * 1024) throw new Error('This file is larger than 60 MB and was not opened.');
    const buf = await fsp.readFile(file);
    allowRoot(path.dirname(file));
    if (MD_RE.test(file)) app.addRecentDocument(path.resolve(file));
    return { ...decode(buf), mtime: st.mtimeMs, size: st.size };
  },
  async readTexts(files) {
    const out = [];
    for (const f of files) {
      try {
        out.push({ path: fwd(f), text: decode(await fsp.readFile(f)).text });
      } catch {
        /* skip unreadable files */
      }
    }
    return out;
  },
  async fileStat(file) {
    try {
      const st = await fsp.stat(file);
      return { size: st.size, mtime: st.mtimeMs, dir: st.isDirectory() };
    } catch {
      return null;
    }
  },

  // ---- files that are only read (PDFs, books, comics, pictures) ----
  // Bytes, a piece at a time: a PDF of any size is read only where it is looked at. There is no
  // way to write these files: nothing here, or anywhere in the app, writes to them.
  async readerOpen(file) {
    if (!isReaderName(path.basename(file))) throw new Error('Not a file Lampnote reads.');
    const st = await fsp.stat(file);
    if (!st.isFile()) throw new Error('Not a file.');
    allowRoot(path.dirname(file));
    app.addRecentDocument(path.resolve(file));
    return { size: st.size, mtime: st.mtimeMs };
  },
  async readBytes(file, offset, length) {
    if (!isReaderName(path.basename(file))) throw new Error('Only PDFs, books, comics and pictures are read as bytes.');
    const len = Math.max(0, Math.min(Math.floor(Number(length) || 0), 256 * 1024 * 1024));
    const fh = await fsp.open(file, 'r');
    try {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, Math.max(0, Math.floor(Number(offset) || 0)));
      return bytesRead === len ? buf : buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  },
  // Comics packed with 7-Zip: decoded by the native core (pure Rust), pictures only, never to disk.
  async sevenOpen(file) {
    if (!/\.cb7$/i.test(file)) throw new Error('Only .cb7 comics are opened this way.');
    return core().sevenOpen(path.resolve(file));
  },
  async sevenRead(id, name) {
    return core().sevenRead(Number(id), String(name));
  },
  async sevenClose(id) {
    if (native) native.sevenClose(Number(id));
  },
  /** The files of the same reading kind in the same folder, in the order Explorer shows them (pictures: next and previous). */
  async readerSiblings(file) {
    const dir = path.dirname(file);
    const ext = (p) => p.slice(p.lastIndexOf('.') + 1).toLowerCase();
    const group = (e) => Object.entries(TEXT_KINDS.readers).find(([k, v]) => k !== '_' && v.split(' ').includes(e))?.[0];
    const want = group(ext(path.basename(file)));
    try {
      const names = await fsp.readdir(dir);
      return names
        .filter((n) => isReaderName(n) && group(ext(n)) === want)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
        .map((n) => fwd(path.join(dir, n)));
    } catch {
      return [fwd(file)];
    }
  },

  // ---- PDFs that are marked, filled in or changed ----
  // Only ever by ADDING to the end: the new file must start with every byte of the file as it is
  // now, and nobody else may have written it since it was read. A PDF reader shows the last
  // revision; the earlier ones stay in the file, untouched, so going back is cutting it short.
  async pdfAppend(file, bytes, expect) {
    if (!/\.pdf$/i.test(file)) throw new Error('Only PDFs are changed this way.');
    const st = await fsp.stat(file);
    if (st.size !== Number(expect && expect.size) || Math.abs(st.mtimeMs - Number(expect && expect.mtime)) > 1) {
      throw Object.assign(new Error('ECHANGED: the PDF changed on disk since it was read'), { code: 'ECHANGED' });
    }
    const next = Buffer.from(bytes);
    const now = await fsp.readFile(file);
    if (next.length < now.length || !next.subarray(0, now.length).equals(now)) {
      throw Object.assign(new Error('EREWRITE: this save would not keep the PDF as it was; it was not written'), { code: 'EREWRITE' });
    }
    if (next.length > now.length) await atomicWrite(file, next, st.mtimeMs);
    const after = await fsp.stat(file);
    return { size: after.size, mtime: after.mtimeMs };
  },
  // A PDF made from another one (blacked out, with or without a password, some of its pages):
  // always a new file, never in the place of the one it was made from.
  async pdfWriteNew(file, bytes, source) {
    if (!/\.pdf$/i.test(file)) throw new Error('A PDF must be saved with the ending .pdf.');
    if (source && path.resolve(file).toLowerCase() === path.resolve(source).toLowerCase()) {
      throw Object.assign(new Error('ESAME: the new PDF cannot take the place of the one it was made from. Choose another name.'), { code: 'ESAME' });
    }
    allowRoot(path.dirname(file));
    await atomicWrite(file, Buffer.from(bytes));
    const after = await fsp.stat(file);
    return { size: after.size, mtime: after.mtimeMs };
  },
  // Back to an earlier save: the PDF as it is now is copied into Lampnote's data folder first,
  // then cut back to the size it had then (an earlier revision is exactly the first bytes).
  async pdfGoBack(file, size, expect) {
    if (!/\.pdf$/i.test(file)) throw new Error('Only PDFs go back this way.');
    const st = await fsp.stat(file);
    if (st.size !== Number(expect && expect.size) || Math.abs(st.mtimeMs - Number(expect && expect.mtime)) > 1) {
      throw Object.assign(new Error('ECHANGED: the PDF changed on disk since it was read'), { code: 'ECHANGED' });
    }
    const buf = await fsp.readFile(file);
    const n = Math.floor(Number(size));
    if (!(n > 0 && n < buf.length)) throw new Error('There is no earlier save of that size.');
    // An earlier revision ends with %%EOF (and perhaps a line break).
    if (!/%%EOF\s*$/.test(buf.subarray(Math.max(0, n - 32), n).toString('latin1'))) throw new Error('That is not where an earlier save ended; nothing was changed.');
    const dir = path.join(userData(), 'pdf-earlier');
    await fsp.mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const kept = path.join(dir, `${path.basename(file, path.extname(file))}.${stamp}.pdf`);
    await fsp.writeFile(kept, buf);
    await atomicWrite(file, buf.subarray(0, n), st.mtimeMs);
    const after = await fsp.stat(file);
    return { size: after.size, mtime: after.mtimeMs, kept: fwd(kept) };
  },
  // An address of the app's own from which the PDF viewer fetches this PDF: the shell streams
  // it from the disk, so the file never passes through the message channel (which copied it
  // twice). One token per file, random, good for this run of the app only.
  async pdfRangeUrl(file) {
    if (!/\.pdf$/i.test(file)) throw new Error('Only PDFs are read this way.');
    const full = path.resolve(file);
    if (!isAllowed(full)) throw new Error('That file is not one Lampnote has open.');
    let token = pdfRangeTokens.get(full);
    if (!token) {
      token = crypto.randomBytes(16).toString('hex');
      pdfRangeTokens.set(full, token);
      pdfRangeFiles.set(token, full);
    }
    // (The file's name ends the address: the viewer names the document after it.)
    return `app://bundle/__pdfrange/${token}/${encodeURIComponent(path.basename(full))}`;
  },
  async pickPdf(title) {
    const r = await dialog.showOpenDialog(win, { title: title || 'Choose a PDF', properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return null;
    allowRoot(path.dirname(r.filePaths[0]));
    return fwd(r.filePaths[0]);
  },

  // ---- very large files: read through the large-file core, never loaded whole ----
  async largeAvailable() {
    return native ? native.largeVersion() : null;
  },
  async largeHead(file, bytes) {
    allowRoot(path.dirname(file));
    return core().largeHead(path.resolve(file), Math.min(Number(bytes) || 65536, 8 * 1024 * 1024));
  },
  async largeOpen(file, opts) {
    allowRoot(path.dirname(file));
    return core().largeOpen(path.resolve(file), opts);
  },
  async largeInfo(id) {
    return core().largeInfo(id);
  },
  async largeRows(id, from, count, maxCell, inView) {
    return core().largeRows(id, from, Math.min(count, 2000), maxCell, !!inView);
  },
  async largeRowRaw(id, row) {
    return core().largeRowRaw(id, row);
  },
  async largeCell(id, row, col) {
    return core().largeCell(id, row, col);
  },
  async largeFilter(id, query, column, caseSensitive) {
    return core().largeFilter(id, String(query), column, !!caseSensitive);
  },
  async largeSort(id, column, numeric, descending) {
    return core().largeSort(id, column, !!numeric, !!descending);
  },
  async largeClearView(id) {
    return core().largeClearView(id);
  },
  async largeStats(id, column) {
    return core().largeStats(id, column);
  },
  async largeJob(id) {
    return core().largeJob(id);
  },
  async largeCancelJob(id) {
    return core().largeCancelJob(id);
  },
  async largeSave(id, edits, ifMtime) {
    return core().largeSave(id, edits, Number(ifMtime) || 0);
  },
  async largeRefresh(id) {
    return core().largeRefresh(id);
  },
  async largeClose(id) {
    return native ? native.largeClose(id) : undefined;
  },

  async writeText(file, text, opts) {
    // "Only if nobody else has written it since": the page passes the file time it last saw. If the
    // file on disk is newer, another program changed it a moment ago and writing now would wipe
    // that change out. The page then reads the file, merges, and saves again.
    await atomicWrite(file, encode(text, opts || {}), opts ? opts.ifMtime : undefined);
    allowRoot(path.dirname(file));
    const st = await fsp.stat(file);
    return { mtime: st.mtimeMs };
  },
  async sameBytes(file, text, opts) {
    const onDisk = await fsp.readFile(file);
    return onDisk.equals(encode(text, opts || {}));
  },
  async readBinary(file) {
    if (!isAllowed(file)) throw new Error('That file is outside the folders you have opened.');
    return (await fsp.readFile(file)).toString('base64');
  },
  async writeBinary(file, base64) {
    const data = String(base64).replace(/^data:[^,]*,/, '');
    await atomicWrite(file, Buffer.from(data, 'base64'));
  },
  async exists(file) {
    try {
      await fsp.access(file);
      return true;
    } catch {
      return false;
    }
  },
  async mkdir(dir) {
    await fsp.mkdir(dir, { recursive: true });
  },
  async rename(from, to) {
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rename(from, to);
  },
  async copyFile(from, to) {
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.copyFile(from, to);
  },
  async trash(file) {
    await shell.trashItem(path.resolve(file));
  },

  async watch(root, extraFiles) {
    if (root) allowRoot(root);
    rewatch(root, extraFiles);
  },

  async storeGet(name) {
    return readJson(path.join(userData(), 'store', String(name).replace(/[^\w-]/g, '_') + '.json'), null);
  },
  async storeSet(name, value) {
    await writeJson(path.join(userData(), 'store', String(name).replace(/[^\w-]/g, '_') + '.json'), value);
  },

  historyAdd,
  historyMove,
  async historyList(file) {
    return readJson(path.join(histDir(file), 'index.json'), []);
  },
  async historyGet(id, file) {
    try {
      const buf = await fsp.readFile(path.join(histDir(file), String(id).replace(/[^\w]/g, '') + '.gz'));
      return zlib.gunzipSync(buf).toString('utf8');
    } catch {
      return null;
    }
  },

  async openExternal(url) {
    if (/^(https?:|mailto:|tel:)/i.test(url)) await shell.openExternal(url);
  },
  async showInFolder(file) {
    if (file === '@userData') {
      await fsp.mkdir(path.join(userData(), 'plugins'), { recursive: true });
      await fsp.mkdir(path.join(userData(), 'themes'), { recursive: true });
      await shell.openPath(userData());
    } else shell.showItemInFolder(path.resolve(file));
  },
  async setWindow(opts) {
    if (!win || win.isDestroyed()) return;
    if (opts.title) win.setTitle(opts.title);
    if (opts.fullscreen === true) win.setFullScreen(!win.isFullScreen());
    if (opts.fullscreen === false && win.isFullScreen()) win.setFullScreen(false);
    if (opts.background) {
      try {
        win.setBackgroundColor(opts.background);
        overlay = { color: opts.background, symbolColor: opts.foreground || '#888888' };
        applyOverlay();
      } catch {
        /* colour not understood */
      }
    }
  },
  /** Make everything in the window larger or smaller. 100 is the size Windows itself asks for. */
  async setZoom(percent) {
    if (!win || win.isDestroyed()) return 100;
    const p = Math.min(300, Math.max(25, Math.round(Number(percent) || 100)));
    zoom = p / 100;
    win.webContents.setZoomFactor(zoom);
    applyOverlay();
    return p;
  },
  async editAction(name) {
    // The Edit menu: the same actions as Ctrl+X, Ctrl+C, Ctrl+V and Ctrl+A.
    const actions = { cut: 'cut', copy: 'copy', paste: 'paste', pastePlain: 'pasteAndMatchStyle', selectAll: 'selectAll' };
    if (!win || win.isDestroyed() || !Object.prototype.hasOwnProperty.call(actions, name)) return;
    win.webContents[actions[name]]();
  },
  async closeWindow() {
    allowClose = true;
    win?.close();
  },

  async exportPdf(_html, outPath, opts) {
    const data = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: opts.pageSize || 'A4',
      landscape: !!opts.landscape,
      margins: { top: 0.75, bottom: 0.85, left: 0.7, right: 0.7 },
      displayHeaderFooter: !!opts.pageNumbers,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;text-align:center;font-size:8px;color:#888;font-family:Segoe UI,sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      generateDocumentOutline: true,
      generateTaggedPDF: true,
    });
    await fsp.writeFile(outPath, data);
  },
  async pandoc(mdPath, outPath, format, extraArgs) {
    const r = await run('pandoc', [mdPath, '-o', outPath, '-t', format, ...(extraArgs || [])], { cwd: path.dirname(mdPath), timeout: 120000 });
    return { ok: r.ok, message: r.ok ? '' : r.stderr || (r.code === 'ENOENT' ? 'Pandoc is not installed.' : 'Pandoc failed.') };
  },

  async gitInfo(start) {
    const repo = await gitRepo(start);
    if (!repo) return { repo: null };
    const [branch, remote, tracked] = await Promise.all([
      run('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD']),
      run('git', ['-C', repo, 'remote', 'get-url', 'origin']),
      run('git', ['-C', repo, 'ls-files', '--error-unmatch', '--', longPath(start)]),
    ]);
    return { repo: fwd(repo), branch: branch.stdout.trim(), remote: remote.ok ? remote.stdout.trim() : '', tracked: tracked.ok };
  },
  async gitShow(file, ref) {
    const repo = await gitRepo(file);
    if (!repo || !/^[\w./~^-]+$/.test(ref)) return null;
    const rel = fwd(path.relative(longPath(repo), longPath(file)));
    const r = await run('git', ['-C', repo, 'show', `${ref}:${rel}`]);
    return r.ok ? r.stdout : null;
  },
  async gitStatus(repo) {
    const r = await run('git', ['-C', repo, 'status', '--porcelain=v1', '-z', '--untracked-files=all']);
    if (!r.ok) return [];
    const out = [];
    const parts = r.stdout.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i];
      if (s.length < 4) continue;
      out.push({ index: s[0], working: s[1], path: s.slice(3) });
      if (s[0] === 'R' || s[0] === 'C') i++;
    }
    return out;
  },
  async gitLog(file) {
    const repo = await gitRepo(file);
    if (!repo) return [];
    const r = await run('git', ['-C', repo, 'log', '-n', '60', '--date=iso-strict', '--format=%H%x1f%ad%x1f%an%x1f%s', '--', longPath(file)]);
    if (!r.ok) return [];
    return r.stdout.split('\n').filter(Boolean).map((l) => {
      const [hash, date, author, message] = l.split('\x1f');
      return { hash, date, author, message };
    });
  },
  async gitCommit(repo, files, message) {
    const add = await run('git', ['-C', repo, 'add', '--', ...files]);
    if (!add.ok) return { ok: false, message: add.stderr.trim() };
    const c = await run('git', ['-C', repo, 'commit', '-m', String(message), '--', ...files]);
    return { ok: c.ok, message: (c.ok ? c.stdout : c.stderr || c.stdout).trim().slice(0, 600) };
  },
  async gitSync(repo, action) {
    const args = action === 'push' ? ['push'] : ['pull', '--ff-only'];
    const r = await run('git', ['-C', repo, ...args], { timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return { ok: r.ok, message: (r.stderr || r.stdout).trim().slice(0, 600) };
  },

  aiModels: (provider, baseUrl) => ai.models(provider, baseUrl, userData()),
  aiStart: (req, baseUrl) => ai.start(req, baseUrl, userData(), (e) => send('ai-event', e)),
  aiStop: (id) => ai.stop(id),
  setAnthropicKey: (key) => ai.setKey(userData(), key),
  aiProviders: () => ai.providers(userData()),
  setAiKey: (provider, key) => ai.setProviderKey(userData(), String(provider), key),

  async runCode(lang, code, cwd) {
    const l = String(lang).toLowerCase();
    const spec =
      l === 'js' || l === 'javascript' || l === 'node'
        ? { cmd: process.execPath, args: (f) => [f], ext: '.cjs', env: { ELECTRON_RUN_AS_NODE: '1' } }
        : l === 'python' || l === 'py'
          ? { cmd: 'python', args: (f) => [f], ext: '.py' }
          : l === 'powershell' || l === 'ps1'
            ? { cmd: 'powershell.exe', args: (f) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f], ext: '.ps1' }
            : l === 'bash' || l === 'sh'
              ? { cmd: 'bash', args: (f) => [f], ext: '.sh' }
              : null;
    if (!spec) return { ok: false, output: `Running "${lang}" code is not supported.` };
    // The question is asked here, by Windows, not by the page: nothing running
    // inside the page (a plugin, for example) can answer it for you.
    const answer = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Run', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Run this code?',
      message: `Run this ${l} code on your computer?`,
      detail: String(code).slice(0, 1400) + (String(code).length > 1400 ? '\n…' : '') + '\n\nOnly run code you understand and trust. It runs with your own access to files.',
    });
    if (answer.response !== 0) return { ok: false, output: 'Not run.' };
    const file = path.join(os.tmpdir(), `lampnote-run-${crypto.randomBytes(5).toString('hex')}${spec.ext}`);
    await fsp.writeFile(file, code);
    return new Promise((resolve) => {
      let out = '';
      let done = false;
      const finish = (ok, extra = '') => {
        if (done) return;
        done = true;
        fsp.rm(file, { force: true }).catch(() => {});
        resolve({ ok, output: (out + extra).slice(0, 200000) });
      };
      let child;
      try {
        child = spawn(spec.cmd, spec.args(file), { cwd: cwd && fs.existsSync(cwd) ? cwd : os.tmpdir(), windowsHide: true, env: { ...process.env, ...(spec.env || {}) } });
      } catch (err) {
        return finish(false, String(err.message || err));
      }
      const timer = setTimeout(() => {
        child.kill();
        finish(false, '\n(stopped after 30 seconds)');
      }, 30000);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('error', (err) => {
        clearTimeout(timer);
        finish(false, err.code === 'ENOENT' ? `"${spec.cmd}" is not installed or not on the PATH.` : String(err.message));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        finish(code === 0, code === 0 ? '' : `\n(exit code ${code})`);
      });
    });
  },

  async listPlugins() {
    const dir = path.join(userData(), 'plugins');
    const out = [];
    try {
      for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        for (const main of ['main.js', 'main.mjs']) {
          if (fs.existsSync(path.join(dir, e.name, main))) {
            out.push({ name: e.name, code: `app://bundle/__plugins/${encodeURIComponent(e.name)}/${main}` });
            break;
          }
        }
      }
    } catch {
      /* no plugins folder */
    }
    return out;
  },
  // Icon packs (Settings → Look → Icons): JSON files of path data in the data folder's
  // icon-packs folder. Here a file is only fetched, size-checked and read as JSON; the page checks
  // every drawing before it uses one (src/ui/icons.ts, checkPack).
  async listIconPacks() {
    const dir = path.join(userData(), 'icon-packs');
    const out = [];
    try {
      for (const f of await fsp.readdir(dir)) {
        if (!/\.json$/i.test(f)) continue;
        const full = path.join(dir, f);
        if ((await fsp.stat(full)).size > ICON_PACK_MAX) continue;
        out.push({ id: f.replace(/\.json$/i, ''), json: await fsp.readFile(full, 'utf8') });
      }
    } catch {
      /* no icon-packs folder yet */
    }
    return out;
  },
  async installIconPackFile() {
    const r = await dialog.showOpenDialog(win, { title: 'Add an icon pack', filters: [{ name: 'Lampnote icon pack', extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths?.length) return { canceled: true };
    try {
      const st = await fsp.stat(r.filePaths[0]);
      if (st.size > ICON_PACK_MAX) return { error: 'That file is too large to be an icon pack (over 2 MB).' };
      return await keepIconPack(await fsp.readFile(r.filePaths[0], 'utf8'));
    } catch (err) {
      return { error: 'The file could not be read: ' + (err?.message ?? err) };
    }
  },
  async installIconPackUrl(url) {
    let address = String(url ?? '').trim();
    // A GitHub page of a file is read as the file itself.
    const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(address);
    if (gh) address = `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3]}`;
    if (!/^https:\/\/[^\s]+$/i.test(address)) return { error: 'The address must start with https://.' };
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 20000);
    try {
      const res = await fetch(address, { signal: stop.signal, redirect: 'follow' });
      if (!res.ok) return { error: `The address answered ${res.status}: no icon pack there.` };
      if (Number(res.headers.get('content-length') ?? 0) > ICON_PACK_MAX) return { error: 'That file is too large to be an icon pack (over 2 MB).' };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > ICON_PACK_MAX) return { error: 'That file is too large to be an icon pack (over 2 MB).' };
      return await keepIconPack(buf.toString('utf8'));
    } catch (err) {
      return { error: stop.signal.aborted ? 'The address did not answer in 20 seconds.' : 'The pack could not be fetched: ' + (err?.message ?? err) };
    } finally {
      clearTimeout(timer);
    }
  },
  async removeIconPack(id) {
    if (!/^[a-z0-9-]{1,60}$/.test(String(id))) return;
    await fsp.rm(path.join(userData(), 'icon-packs', `${id}.json`), { force: true });
  },
  async listThemes() {
    const dir = path.join(userData(), 'themes');
    const out = [];
    try {
      for (const f of await fsp.readdir(dir)) {
        if (/\.css$/i.test(f)) out.push({ name: f.replace(/\.css$/i, ''), css: await fsp.readFile(path.join(dir, f), 'utf8') });
      }
    } catch {
      /* no themes folder */
    }
    return out;
  },
};

// ---------------------------------------------------------------- icon packs
const ICON_PACK_MAX = 2 * 1024 * 1024;
/** A pack's text, if it reads as one: kept in the icon-packs folder under a name made from its own. */
async function keepIconPack(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return { error: 'It is not an icon pack (not JSON).' };
  }
  if (!obj || obj['lampnote-icon-pack'] !== 1 || typeof obj.name !== 'string' || !obj.icons || typeof obj.icons !== 'object') {
    return { error: 'It is not a Lampnote icon pack ("lampnote-icon-pack": 1, a name and icons are needed).' };
  }
  const id = obj.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'pack';
  if (['lucide', 'fluent', 'phosphor'].includes(id)) return { error: `${obj.name} is built in; this pack needs a name of its own.` };
  const dir = path.join(userData(), 'icon-packs');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, `${id}.json`), text, 'utf8');
  return { id, json: text };
}

// ---------------------------------------------------------------- app

function cliFiles(argv) {
  const out = [];
  for (const a of argv.slice(1)) {
    if (a.startsWith('-') || a === '.' || a.endsWith('main.cjs')) continue;
    if (path.resolve(a) === path.resolve(__dirname, '..')) continue; // the app's own folder (development runs)
    const m = /^(.*?)(?::(\d+))?$/.exec(a);
    const file = m && m[1] && fs.existsSync(m[1]) ? m[1] : fs.existsSync(a) ? a : null;
    if (!file) continue;
    try {
      if (fs.statSync(file).isFile()) out.push(fwd(path.resolve(file)) + (m && m[2] && file === m[1] ? ':' + m[2] : ''));
    } catch {
      /* ignore */
    }
  }
  return out;
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'local', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    for (const f of cliFiles(argv)) {
      const m = /^(.*?)(?::(\d+))?$/.exec(f);
      send('open-file', m[1], m[2] ? Number(m[2]) : undefined);
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);

    protocol.handle('app', async (req) => {
      const url = new URL(req.url);
      let rel = decodeURIComponent(url.pathname);
      // A PDF fetched by the PDF viewer: streamed from the disk, whole or a range of it. Only a
      // file handed out with pdfRangeUrl, by its random token.
      if (rel.startsWith('/__pdfrange/')) {
        const file = pdfRangeFiles.get(rel.slice('/__pdfrange/'.length).split('/')[0]);
        if (!file) return new Response('Not found', { status: 404 });
        const st = await fsp.stat(file).catch(() => null);
        if (!st) return new Response('Not found', { status: 404 });
        const head = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Type': 'application/pdf' };
        if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { ...head, 'Content-Length': String(st.size) } });
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') || '');
        const from = m ? Number(m[1]) : 0;
        const to = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
        if (st.size === 0) return new Response(new Uint8Array(0), { status: 200, headers: { ...head, 'Content-Length': '0' } });
        if (from > to || from >= st.size) return new Response(null, { status: 416, headers: { ...head, 'Content-Range': `bytes */${st.size}` } });
        const body = Readable.toWeb(fs.createReadStream(file, { start: from, end: to, highWaterMark: 1 << 20 }));
        return new Response(body, { status: m ? 206 : 200, headers: { ...head, 'Content-Length': String(to - from + 1), ...(m ? { 'Content-Range': `bytes ${from}-${to}/${st.size}` } : {}) } });
      }
      if (rel === '/' || rel === '') rel = '/index.html';
      const plug = rel.startsWith('/__plugins/');
      const base = plug ? path.join(userData(), 'plugins') : DIST;
      const file = path.resolve(base, '.' + (plug ? rel.slice('/__plugins'.length) : rel));
      if (!isInside(file, base)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });

    protocol.handle('local', (req) => {
      const url = new URL(req.url);
      const file = path.resolve(decodeURIComponent(url.pathname.replace(/^\//, '')));
      const dataOk = /\.(csv|tsv|json)$/i.test(file);
      if ((!MEDIA_RE.test(file) && !dataOk) || !isAllowed(file)) return new Response('Not allowed', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });

    const ses = session.defaultSession;
    // The page may talk to itself and to programs on this computer (the local AI model).
    // From the internet it may only fetch pictures and media, and only when you allow them.
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
      const u = new URL(details.url);
      const localHost = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
      // A book's pages are drawn in frames of their own (blob: addresses): nothing they hold may
      // reach the internet, not even a picture. (The page's own pictures follow the setting.)
      let fromBook = false;
      try {
        const f = details.frame && details.frame.url;
        fromBook = !!f && !/^app:\/\/bundle\//.test(f) && !(DEV && f.startsWith(DEV_URL));
      } catch {
        fromBook = true;
      }
      const ok = !fromBook && (localHost || details.resourceType === 'image' || details.resourceType === 'media');
      cb({ cancel: !ok });
    });
    ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-read' || permission === 'clipboard-sanitized-write'));

    ipcMain.handle('api', async (event, method, args) => {
      const from = event.senderFrame?.url || '';
      if (!(from.startsWith('app://bundle/') || (DEV && from.startsWith(DEV_URL)))) throw new Error('Blocked');
      const fn = Object.prototype.hasOwnProperty.call(api, method) ? api[method] : null;
      if (!fn) throw new Error('Unknown request: ' + method);
      return fn(...(Array.isArray(args) ? args : []));
    });

    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}

/** The window opens where and how it was left; the first time, it fills the screen. */
function windowState() {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(userData(), 'window.json'), 'utf8'));
    const onScreen = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y < a.y + a.height - 80 && s.y + 40 > a.y;
    });
    const sane = [s.x, s.y, s.width, s.height].every((n) => typeof n === 'number' && Number.isFinite(n)) && s.width >= 300 && s.height >= 200 && s.width <= 20000 && s.height <= 20000;
    if (sane && onScreen) return { x: Math.round(s.x), y: Math.round(s.y), width: Math.round(s.width), height: Math.round(s.height), maximized: s.maximized === true };
  } catch {
    /* first run */
  }
  return null;
}

function createWindow() {
  const last = windowState();
  win = new BrowserWindow(background.windowOptions({
    width: last ? last.width : 1320,
    height: last ? last.height : 880,
    x: last ? last.x : undefined,
    y: last ? last.y : undefined,
    minWidth: 620,
    minHeight: 420,
    show: false,
    backgroundColor: '#f7f2e8',
    title: 'Lampnote',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f7f2e8', symbolColor: '#6e665a', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: true,
    },
  }));
  background.hide(win, screen);
  // The window must come back exactly as large as it was left. On Windows that takes care:
  // - the size given when creating a window with a hidden title bar comes out larger, so it is set again;
  // - on a screen scaled to 125% or 150%, Windows hands back a size a pixel or two larger than the one
  //   asked for. Written down as it is, the window grew by a few pixels at every start.
  // So the size is asked for, the answer is compared, the difference is taken off once, and as long as
  // the window keeps the size it was given here, the size written down is the one that was read.
  let restored = null;
  if (last) {
    const want = { x: last.x, y: last.y, width: last.width, height: last.height };
    win.setBounds(want);
    const got = win.getBounds();
    if (got.width !== want.width || got.height !== want.height) win.setBounds({ ...want, width: want.width - (got.width - want.width), height: want.height - (got.height - want.height) });
    restored = { asked: want, seen: win.getNormalBounds() };
  }
  if (!last || last.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  let saveTimer = null;
  const remember = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
      const now = win.getNormalBounds();
      const untouched = restored && now.width === restored.seen.width && now.height === restored.seen.height;
      const size = untouched ? { width: restored.asked.width, height: restored.asked.height } : { width: now.width, height: now.height };
      writeJson(path.join(userData(), 'window.json'), { x: now.x, y: now.y, ...size, maximized: win.isMaximized() }).catch(() => {});
    }, 400);
  };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, remember);
  win.loadURL(DEV ? DEV_URL : 'app://bundle/index.html');

  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => {
    if (!(url.startsWith('app://bundle/') || (DEV && url.startsWith(DEV_URL)))) e.preventDefault();
  });
  wc.on('before-input-event', (_e, input) => {
    if (DEV && input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i') wc.toggleDevTools();
  });

  // Right-click menu: spelling suggestions and the usual edit actions.
  wc.on('context-menu', (_e, p) => {
    const items = [];
    for (const s of (p.dictionarySuggestions || []).slice(0, 6)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (p.misspelledWord) {
      items.push({ label: `Add "${p.misspelledWord}" to the dictionary`, click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    }
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle', label: 'Paste as plain text' }, { type: 'separator' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.on('close', (e) => {
    if (allowClose) return;
    // Ask the page to save first. A second attempt within a few seconds closes anyway.
    if (Date.now() - closeAskedAt < 4000) return;
    closeAskedAt = Date.now();
    e.preventDefault();
    send('command', 'app.requestClose');
  });
  win.on('closed', () => {
    win = null;
  });
}
