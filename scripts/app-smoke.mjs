// Launches the real desktop app and checks the promises that matter most:
//   1. Opening and saving never changes a file's bytes (tested on synthetic
//      edge cases and, read-only, on every Markdown file under ../ ).
//   2. Editing one sentence changes one line and nothing else.
//   3. A change made by another program shows up live.
//   4. PDF export produces a file.
// Uses a temporary settings folder and a temporary work folder.

import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'scripts', 'out');
fs.mkdirSync(outDir, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-test-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-test-work-'));
const fwd = (p) => p.replace(/\\/g, '/');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

// ---- synthetic edge cases ----
const sample = '# Title\n\nFirst paragraph with *style*.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nతెలుగు వచనం here.\n';
const cases = {
  'lf.md': Buffer.from(sample, 'utf8'),
  'crlf.md': Buffer.from(sample.replace(/\n/g, '\r\n'), 'utf8'),
  'mixed.md': Buffer.from(sample.replace(/\n/g, (m, i) => (i % 3 === 0 ? '\r\n' : '\n')), 'utf8'),
  'lonecr.md': Buffer.from('a\rb\rc', 'utf8'),
  'bom.md': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sample, 'utf8')]),
  'utf16le.md': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample.replace(/\n/g, '\r\n'), 'utf16le')]),
  'no-final-newline.md': Buffer.from('# No newline at end\n\nlast line', 'utf8'),
  'trailing-spaces.md': Buffer.from('line with two spaces  \nnext\t\n\n\n\n', 'utf8'),
  'latin1.md': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x80, 0x9f, 0xff, 0x0a]),
  'empty.md': Buffer.alloc(0),
};
for (const [name, buf] of Object.entries(cases)) fs.writeFileSync(path.join(work, name), buf);

// ---- real files (read-only) ----
function collect(dir, out, depth = 0) {
  if (depth > 9 || out.length >= 1500) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'build', '.venv', 'venv', '__pycache__'].includes(e.name) || e.name.startsWith('.')) continue;
      collect(path.join(dir, e.name), out, depth + 1);
    } else if (/\.(md|markdown)$/i.test(e.name) && out.length < 1500) out.push(fwd(path.join(dir, e.name)));
  }
}
// By default the Markdown files of this project are used. Set LAMPNOTE_SAMPLE_DIR to a
// folder of your own documents to check many more; they are only read, never written.
const real = [];
collect(process.env.LAMPNOTE_SAMPLE_DIR ? path.resolve(process.env.LAMPNOTE_SAMPLE_DIR) : root, real);

// A plugin and a theme, placed in the test data folder before the app starts.
fs.mkdirSync(path.join(userData, 'plugins', 'hello'), { recursive: true });
fs.writeFileSync(
  path.join(userData, 'plugins', 'hello', 'main.js'),
  "export function activate(api) { document.documentElement.dataset.pluginHello = 'yes'; api.addCss('.plugin-hello{color:red}'); api.addCommand({ id: 'hello', title: 'Say hello', run() { api.toast('Hello'); } }); }\n",
);
// A second plugin that is NOT switched on: it must not run.
fs.mkdirSync(path.join(userData, 'plugins', 'sleepy'), { recursive: true });
fs.writeFileSync(path.join(userData, 'plugins', 'sleepy', 'main.js'), "export function activate() { document.documentElement.dataset.pluginSleepy = 'yes'; }\n");
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ enabledPlugins: ['hello'], aiProvider: 'ollama', aiModel: 'test-model' }));

// Files for the regression checks.
fs.writeFileSync(path.join(work, 'ai.md'), '# AI\n\nFirst sentence here.\n\nTarget sentence to replace.\n');
fs.writeFileSync(path.join(work, 'chart.md'), '# Chart\n\n| Item | Value |\n| --- | --- |\n| Actual | 12 |\n\nText after.\n');
fs.writeFileSync(path.join(work, 'note.md'), '# Note\n\nA calm place to write.\n');
fs.mkdirSync(path.join(work, 'assets'));
fs.mkdirSync(path.join(work, 'data'));
fs.writeFileSync(path.join(work, 'assets', 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#b4532a"/></svg>');
fs.writeFileSync(path.join(work, 'data', 'sales.csv'), 'month,sales\nJan,12\nFeb,18\n');
fs.writeFileSync(
  path.join(work, 'report.md'),
  '# Report\n\n![pic](assets/pic.svg)\n\n```vega-lite\n{"data":{"url":"data/sales.csv"},"mark":"bar","encoding":{"x":{"field":"month","type":"nominal"},"y":{"field":"sales","type":"quantitative"}}}\n```\n',
);
fs.writeFileSync(
  path.join(work, 'pdf.md'),
  '# Printed heading\n\nతెలుగు వచనం in the page.\n\n## Maths\n\n$$\ne^{i\\pi} + 1 = 0\n$$\n\n## Diagram\n\n```mermaid\nflowchart LR\n  A[Write] --> B[Share]\n```\n',
);
// A document with every kind of block the editor draws itself, for the "a click lands where you point" checks.
fs.writeFileSync(
  path.join(work, 'blocks.md'),
  [
    '# Blocks',
    '',
    '[toc]',
    '',
    '## A table',
    '',
    '| Name | Value |',
    '| ---- | ----: |',
    '| One  | 1 |',
    '| Two  | 2 |',
    '',
    'A plain paragraph after the table, with the word **lantern** in it.',
    '',
    '## A diagram',
    '',
    '```mermaid',
    'flowchart LR',
    '  A --> B',
    '```',
    '',
    '$$',
    'e^{i\\pi} + 1 = 0',
    '$$',
    '',
    '<div align="center">An HTML block</div>',
    '',
    '## Code',
    '',
    '```text',
    'first code line with the word harbour in it',
    'second code line',
    '```',
    '',
    '- a list item',
    '- [ ] a task',
    '',
    '> a quote',
    '',
    '## Last heading with the word compass',
    '',
    'The last paragraph.',
    '',
  ].join('\n'),
);
// One of each kind of line that has its own background or look, for the "can you see what you selected" checks.
fs.writeFileSync(
  path.join(work, 'look.md'),
  [
    '---', 'title: Front matter here', '---', '',
    '# Heading with harbour', '',
    'A paragraph with lantern in it.', '',
    '```text', 'first code line', 'code line with compass in it', 'last code line', '```', '',
    '> a quote with anchor in it', '',
    '> [!NOTE]', '> a callout with beacon in it', '',
    '- a list item with pebble in it', '',
    '| A | B |', '|---|---|', '| a cell with ribbon in it | 2 |', '',
    'A line after the table with the word summit.', '',
  ].join('\n'),
);
// A table whose cells hold formatted words, for the "select and type in a cell" checks.
fs.writeFileSync(
  path.join(work, 'cells.md'),
  '# Cells\n\n| Note | Mark |\n| ---- | ---- |\n| **Show HN.** Stay 3 to 4 hours here | :smile: |\n| plain words only | `code` and [a link](https://example.com) |\n\nAfter the table.\n',
);
fs.mkdirSync(path.join(work, 'folder'));
fs.writeFileSync(path.join(work, 'folder', 'one.md'), '# One\n\n## Goals\n\n- First goal\n\n## Later\n\nNothing yet.\n');
fs.writeFileSync(path.join(work, 'folder', 'two.md'), '# Two\n\nUnchanged.\n');

// LAMPNOTE_TEST_WIDTH=1000 runs the checks in a small window, the way a build machine with a 1024 px screen does.
if (process.env.LAMPNOTE_TEST_WIDTH) {
  fs.writeFileSync(path.join(userData, 'window.json'), JSON.stringify({ x: 0, y: 0, width: Number(process.env.LAMPNOTE_TEST_WIDTH), height: 740, maximized: false }));
}
fs.mkdirSync(path.join(userData, 'themes'), { recursive: true });
fs.writeFileSync(path.join(userData, 'themes', 'sea.css'), ":root[data-theme='sea'] { --bg: #eef6f7; --accent: #0b7285; }\n");

// A small Git repository for the Git checks.
import { execFileSync } from 'node:child_process';
const repo = path.join(work, 'repo');
fs.mkdirSync(repo);
let gitOk = true;
try {
  const g = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  g('init', '-q');
  g('config', 'user.email', 'test@example.invalid');
  g('config', 'user.name', 'Lampnote test');
  fs.writeFileSync(path.join(repo, 'note.md'), '# Note\n\nFirst version.\n');
  g('add', '.');
  g('commit', '-q', '-m', 'first');
  fs.writeFileSync(path.join(repo, 'note.md'), '# Note\n\nSecond version.\n');
} catch {
  gitOk = false;
}

// Set LAMPNOTE_EXE to test the packaged app (release/win-unpacked/Lampnote.exe)
// instead of the development build.
const packaged = process.env.LAMPNOTE_EXE;
if (packaged) console.log('Testing the packaged app: ' + packaged + '\n');
// LAMPNOTE_TEST_SCALE=1.25 runs the checks the way a screen set to 125% in Windows shows the app.
const scaleFlag = process.env.LAMPNOTE_TEST_SCALE ? [`--force-device-scale-factor=${process.env.LAMPNOTE_TEST_SCALE}`] : [];
const app = await electron.launch({
  executablePath: packaged || electronPath,
  args: packaged ? [...scaleFlag, fwd(path.join(work, 'crlf.md'))] : [root, ...scaleFlag, fwd(path.join(work, 'crlf.md'))],
  cwd: root,
  // Out of sight, never taking the keyboard (electron/background.cjs); LAMPNOTE_SHOW=1 shows it.
  env: { ...process.env, LAMPNOTE_BACKGROUND: process.env.LAMPNOTE_SHOW ? '' : '1', LAMPNOTE_USER_DATA: userData },
});
const errors = [];
try {
  const page = await app.firstWindow();
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 40000 });
  check('App starts and opens the file given on the command line', (await page.evaluate(() => window.__lampnote.active()?.title)) === 'crlf.md');

  // Windows dialogs cannot be clicked by a test, so they are answered here:
  // "Run this code?" is answered Run, and file pickers return the path set below.
  await app.evaluate(({ dialog }) => {
    globalThis.__asked = [];
    dialog.showMessageBox = async (_w, o) => {
      globalThis.__asked.push(o?.title ?? '');
      return { response: 0 };
    };
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.__pick, filePath: globalThis.__pick });
    dialog.showOpenDialog = async () => ({ canceled: !globalThis.__pick, filePaths: globalThis.__pick ? [globalThis.__pick] : [] });
  });
  const pick = (p) => app.evaluate((_e, v) => void (globalThis.__pick = v), p);
  const clickButton = (text) =>
    page.evaluate((t) => {
      const b = [...document.querySelectorAll('.modal .btn')].find((x) => x.textContent.trim() === t);
      b?.click();
      return !!b;
    }, text);

  // 1) fidelity
  const synth = Object.keys(cases).map((n) => fwd(path.join(work, n)));
  const a = await page.evaluate((p) => window.__lampnote.fidelityCheck(p), synth);
  check(`Open-and-save keeps every byte: ${a.checked} edge-case files`, a.failed.length === 0, a.failed.join('; '));
  const b = await page.evaluate((p) => window.__lampnote.fidelityCheck(p), real);
  check(`Open-and-save keeps every byte: ${b.checked} real Markdown files under ${fwd(path.resolve(root, '..'))}`, b.failed.length === 0, b.failed.slice(0, 5).join('; '));

  // 2) one-sentence edit on a CRLF file
  const crlfPath = path.join(work, 'crlf.md');
  const before = fs.readFileSync(crlfPath);
  await page.evaluate(async () => {
    const d = window.__lampnote.active();
    const text = d.view.state.doc.toString();
    const at = text.indexOf('First paragraph');
    d.view.dispatch({ changes: { from: at, to: at + 5, insert: 'Opening' }, userEvent: 'input.type' });
    await window.__lampnote.run('file.save');
    await new Promise((r) => setTimeout(r, 900));
  });
  const after = fs.readFileSync(crlfPath);
  const bl = before.toString('utf8').split('\r\n');
  const al = after.toString('utf8').split('\r\n');
  const changed = al.filter((l, i) => l !== bl[i]).length;
  check('Editing one sentence changes exactly one line (CRLF kept)', bl.length === al.length && changed === 1 && !/[^\r]\n/.test(after.toString('utf8')), `${changed} line(s) changed`);

  // 3) a change from outside
  fs.writeFileSync(crlfPath, Buffer.from(after.toString('utf8').replace('- two', '- two (added by another program)'), 'utf8'));
  await page.waitForFunction(() => window.__lampnote.active().view.state.doc.toString().includes('added by another program'), null, { timeout: 8000 }).then(
    () => check('A change by another program appears live', true),
    () => check('A change by another program appears live', false),
  );
  const banner = await page.evaluate(() => document.querySelector('.banner')?.textContent ?? '');
  check('The outside change is announced', /Another program changed this file/.test(banner), banner.slice(0, 60));

  // An agent-style save: write a new file, then rename it over the old one.
  const tmp = crlfPath + '.agent-tmp';
  fs.writeFileSync(tmp, Buffer.from(fs.readFileSync(crlfPath, 'utf8').replace('# Title', '# Title (replaced file)'), 'utf8'));
  fs.renameSync(tmp, crlfPath);
  await page.waitForFunction(() => window.__lampnote.active().view.state.doc.toString().includes('(replaced file)'), null, { timeout: 8000 }).then(
    () => check('A "replace the whole file" save is also seen', true),
    () => check('A "replace the whole file" save is also seen', false),
  );
  fs.writeFileSync(crlfPath, Buffer.from(fs.readFileSync(crlfPath, 'utf8').replace('- one', '- one (second replace)'), 'utf8'));
  await page.waitForFunction(() => window.__lampnote.active().view.state.doc.toString().includes('(second replace)'), null, { timeout: 8000 }).then(
    () => check('Later outside changes keep arriving', true),
    () => check('Later outside changes keep arriving', false),
  );

  // 4) folder, index, versions
  await page.evaluate(async (dir) => {
    const ws = await window.lampnote.invoke('readTree', dir);
    return ws.children.length;
  }, fwd(work));
  const versions = await page.evaluate((p) => window.lampnote.invoke('historyList', p), fwd(crlfPath));
  check('Earlier versions are kept without Git', versions.length >= 2, `${versions.length} versions`);

  // 5) PDF
  const pdf = path.join(outDir, 'test.pdf');
  fs.rmSync(pdf, { force: true });
  await page.evaluate((out) => window.lampnote.invoke('exportPdf', '', out, { pageSize: 'A4', landscape: false, margin: 18, pageNumbers: true }), fwd(pdf));
  check('PDF export writes a file', fs.existsSync(pdf) && fs.statSync(pdf).size > 800, fs.existsSync(pdf) ? fs.statSync(pdf).size + ' bytes' : 'missing');

  // 6) safety: the page cannot reach Node, and remote scripts are blocked
  const safe = await page.evaluate(async () => {
    const node = typeof window.require === 'function' || typeof window.process !== 'undefined';
    let remote = 'blocked';
    try {
      await fetch('https://example.com/', { mode: 'no-cors' });
      remote = 'allowed';
    } catch {
      /* expected */
    }
    return { node, remote };
  });
  check('The page has no Node access', safe.node === false);
  check('The page cannot fetch from the internet', safe.remote === 'blocked');

  // 6b) Git, on the temporary repository
  if (gitOk) {
    const note = fwd(path.join(repo, 'note.md'));
    const git = await page.evaluate(async (p) => {
      const info = await window.lampnote.invoke('gitInfo', p);
      const status = await window.lampnote.invoke('gitStatus', info.repo);
      const head = await window.lampnote.invoke('gitShow', p, 'HEAD');
      const commit = await window.lampnote.invoke('gitCommit', info.repo, ['note.md'], 'second');
      const log = await window.lampnote.invoke('gitLog', p);
      return { tracked: info.tracked, branch: info.branch, changed: status.map((s) => s.path), head, commit: commit.ok, log: log.map((l) => l.message) };
    }, note);
    check('Git: sees the repository, the change and the last commit', git.tracked && git.changed.includes('note.md') && /First version/.test(git.head ?? ''), JSON.stringify(git.changed));
    check('Git: commit from the app works', git.commit && git.log[0] === 'second' && git.log[1] === 'first', git.log.join(' <- '));
  }

  // 6c) running a code block (the app always asks first; this calls the runner directly)
  const ran = await page.evaluate((cwd) => window.lampnote.invoke('runCode', 'js', 'console.log(6 * 7)', cwd), fwd(work));
  check('Running a JavaScript code block returns its output', ran.ok && ran.output.trim() === '42', ran.output.trim().slice(0, 80));
  const asked = await app.evaluate(() => globalThis.__asked);
  check('Windows asks before any code is run (the page cannot skip the question)', asked.includes('Run this code?'), JSON.stringify(asked));

  // 6d) plugins and custom themes
  const ext = await page.evaluate(() => ({
    plugin: document.documentElement.dataset.pluginHello,
    sleepy: document.documentElement.dataset.pluginSleepy,
    theme: !!document.querySelector('style[data-theme="sea"]'),
  }));
  check('A plugin that is switched on in Settings is loaded', ext.plugin === 'yes');
  check('A plugin that is not switched on does not run', ext.sleepy === undefined);
  check('A theme file from the themes folder is loaded', ext.theme);

  // ---------------------------------------------------------------
  // Regression checks for the problems found in the 28 Nov review.
  // ---------------------------------------------------------------
  const wait = (ms) => page.waitForTimeout(ms);
  const W = (name) => fwd(path.join(work, name));

  // R1) Save As onto a file that is open in another tab with unsaved edits.
  const lfBefore = fs.readFileSync(path.join(work, 'lf.md'));
  await page.evaluate(
    async ([a, b]) => {
      const P = window.__lampnote;
      P.settings.autosave = false;
      const A = await P.openFile(a);
      A.view.dispatch({ changes: { from: A.view.state.doc.length, insert: '\nUNSAVED EDIT\n' }, userEvent: 'input.type' });
      await P.openFile(b);
    },
    [W('lf.md'), W('bom.md')],
  );
  await pick(path.join(work, 'lf.md'));
  await page.evaluate(() => window.__lampnote.run('file.saveAs'));
  await wait(700);
  const r1title = await page.evaluate(() => document.querySelector('.modal-head span')?.textContent ?? '');
  await clickButton('Cancel');
  await wait(400);
  const r1 = await page.evaluate(() => ({
    kept: window.__lampnote.docs.some((d) => d.dirty && d.view.state.doc.toString().includes('UNSAVED EDIT')),
    tabs: window.__lampnote.docs.length,
  }));
  check('Save As onto an unsaved open document asks first', /open and not saved/.test(r1title), r1title);
  check('Cancelling keeps the unsaved edits and the file on disk', r1.kept && fs.readFileSync(path.join(work, 'lf.md')).equals(lfBefore));
  await page.evaluate(() => window.__lampnote.run('file.saveAs'));
  await wait(700);
  await clickButton('Replace it');
  await wait(1200);
  const r1versions = await page.evaluate(async (p) => {
    const list = await window.lampnote.invoke('historyList', p);
    for (const e of list) if (((await window.lampnote.invoke('historyGet', e.id, p)) ?? '').includes('UNSAVED EDIT')) return e.reason;
    return '';
  }, W('lf.md'));
  check('Replacing it still keeps the unsaved edits under Versions', /Unsaved edits/.test(r1versions), r1versions);
  await page.evaluate(() => (window.__lampnote.settings.autosave = true));

  // R2) Telugu typed into a file that uses an old one-byte encoding.
  const latinPath = path.join(work, 'latin1.md');
  const latinBefore = fs.readFileSync(latinPath);
  await page.evaluate(async (p) => {
    const d = await window.__lampnote.openFile(p);
    d.view.dispatch({ changes: { from: d.view.state.doc.length, insert: 'తెలుగు' }, userEvent: 'input.type' });
  }, fwd(latinPath));
  await wait(2600); // longer than the autosave delay
  await page.evaluate(() => window.__lampnote.run('file.save'));
  await wait(500);
  const r2banner = await page.evaluate(() => document.querySelector('.banner.warn')?.textContent ?? '');
  check('Telugu added to an old-encoding file is never written as wrong characters', fs.readFileSync(latinPath).equals(latinBefore));
  check('The app explains why it has not saved and offers UTF-8', /older text encoding/.test(r2banner), r2banner.slice(0, 50));
  await page.evaluate(() => window.__lampnote.run('file.toUtf8'));
  await wait(1200);
  const latinAfter = fs.readFileSync(latinPath, 'utf8');
  check('"Save as UTF-8" stores the Telugu text and the old text correctly', latinAfter.includes('తెలుగు') && latinAfter.startsWith('café\n€Ÿÿ'), JSON.stringify(latinAfter.slice(0, 20)));

  // R3) An AI suggestion applied after another program changed the document.
  const aiPath = path.join(work, 'ai.md');
  await page.evaluate(async (p) => {
    const d = await window.__lampnote.openFile(p);
    const t = d.view.state.doc.toString();
    const at = t.indexOf('Target sentence to replace.');
    d.view.dispatch({ selection: { anchor: at, head: at + 'Target sentence to replace.'.length } });
    window.__lampnote.run('ai.ask');
  }, fwd(aiPath));
  await wait(600);
  await page.evaluate(() => (document.querySelector('.modal textarea[aria-label="Result"]').value = 'AI REPLACEMENT.'));
  fs.writeFileSync(aiPath, '# AI\n\nA NEW PARAGRAPH FROM ANOTHER PROGRAM, LONG ENOUGH TO SHIFT EVERYTHING BELOW IT.\n\nFirst sentence here.\n\nTarget sentence to replace.\n');
  await page.waitForFunction(() => window.__lampnote.active().view.state.doc.toString().includes('A NEW PARAGRAPH'), null, { timeout: 8000 }).catch(() => {});
  await clickButton('Use this');
  await wait(500);
  const r3 = await page.evaluate(() => window.__lampnote.active().view.state.doc.toString());
  check(
    'An AI suggestion still replaces the intended sentence after an outside edit',
    r3.includes('AI REPLACEMENT.') && !r3.includes('Target sentence to replace.') && r3.includes('First sentence here.') && r3.includes('LONG ENOUGH TO SHIFT EVERYTHING BELOW IT.'),
    JSON.stringify(r3.slice(0, 160)),
  );

  // R4) A chart stays with its own table.
  const r4 = await page.evaluate(async (p) => {
    const P = window.__lampnote;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const d = await P.openFile(p);
    const T = () => d.view.state.doc.toString();
    const bar = () => (T().match(/bar \[[^\]]*\]/) || [])[0];
    d.view.dispatch({ selection: { anchor: T().indexOf('| Actual') } });
    P.run('chart.insert');
    await wait(1800);
    [...document.querySelectorAll('.modal .btn')].find((x) => x.textContent.trim() === 'Insert chart')?.click();
    await wait(900);
    const first = bar();
    const named = /<!-- lampnote:table \w+ -->/.test(T()) && /"source":"table:t\w+"/.test(T());
    d.view.dispatch({ changes: { from: T().indexOf('<!-- lampnote:chart'), insert: '| Item | Value |\n| --- | --- |\n| Forecast | 99 |\n\n' }, userEvent: 'input.type' });
    await wait(1200);
    const afterOther = bar();
    const at = T().indexOf('| Actual | 12 |') + 11;
    d.view.dispatch({ changes: { from: at, to: at + 2, insert: '15' }, userEvent: 'input.type' });
    await wait(1200);
    const afterOwn = bar();
    const a = T().indexOf('<!-- lampnote:table');
    const b = T().indexOf('| Actual | 15 |') + 15;
    d.view.dispatch({ changes: { from: a, to: b, insert: '' }, userEvent: 'input.type' });
    await wait(1000);
    return { first, named, afterOther, afterOwn, afterGone: bar(), warn: d.host.querySelector('.cm-chart-link.is-missing')?.textContent ?? '' };
  }, W('chart.md'));
  check('A chart is linked to its table by name', r4.named && r4.first === 'bar [12]', r4.first);
  check('A look-alike table placed in between does not change the chart', r4.afterOther === 'bar [12]', r4.afterOther);
  check('The chart follows its own table', r4.afterOwn === 'bar [15]', r4.afterOwn);
  check('When the table is removed the chart keeps its numbers and says so', r4.afterGone === 'bar [15]' && /no longer in the document/.test(r4.warn), r4.warn.slice(0, 50));

  // R5) A package carries the chart data too.
  const packOut = path.join(outDir, 'report.textpack');
  fs.rmSync(packOut, { force: true });
  await pick(packOut);
  await page.evaluate(async (p) => {
    await window.__lampnote.openFile(p);
    window.__lampnote.run('share.bundle');
  }, W('report.md'));
  await wait(1200);
  const r5list = await page.evaluate(() => document.querySelector('.modal-body')?.innerText ?? '');
  await clickButton('Save package…');
  await wait(2000);
  let r5 = { names: [], md: '' };
  if (fs.existsSync(packOut)) {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(fs.readFileSync(packOut));
    r5 = { names: Object.keys(zip.files), md: await zip.file('text.md').async('string') };
  }
  check('The package lists what will travel before saving', /pic\.svg/.test(r5list) && /sales\.csv/.test(r5list), r5list.replace(/\s+/g, ' ').slice(0, 80));
  check('The package contains the picture and the chart data', r5.names.includes('assets/pic.svg') && r5.names.includes('assets/sales.csv'), r5.names.join(', '));
  check('The packaged document points at the packaged data', r5.md.includes('"url":"assets/sales.csv"') && r5.md.includes('](assets/pic.svg)'));

  // R6) PDF export of a real document: headings become bookmarks; Telugu and maths keep their fonts.
  const pdfOut = path.join(outDir, 'document.pdf');
  fs.rmSync(pdfOut, { force: true });
  await pick(pdfOut);
  await page.evaluate(async (p) => {
    await window.__lampnote.openFile(p);
    window.__lampnote.run('share.pdf');
  }, W('pdf.md'));
  await page.waitForFunction(() => !document.body.classList.contains('printing'), null, { timeout: 30000 }).catch(() => {});
  for (let i = 0; i < 40 && !fs.existsSync(pdfOut); i++) await wait(500);
  const pdfBytes = fs.existsSync(pdfOut) ? fs.readFileSync(pdfOut) : Buffer.alloc(0);
  const pdfText = pdfBytes.toString('latin1');
  const fonts = [...new Set([...pdfText.matchAll(/\/FontName\s*\/([^\s\/<>\[\]]+)/g)].map((m) => m[1].replace(/^[A-Z]{6}\+/, '')))];
  check('PDF of a real document is written', pdfBytes.length > 5000, pdfBytes.length + ' bytes');
  check('PDF has bookmarks made from the headings', /\/Outlines/.test(pdfText) && /\/Type\s*\/Page\b/.test(pdfText));
  check('PDF keeps a Telugu font for Telugu text', fonts.some((f) => /Telugu|Nirmala|Gautami|Vani/i.test(f)), fonts.join(', ').slice(0, 120));
  check('PDF keeps the maths fonts', fonts.some((f) => /KaTeX/i.test(f)), fonts.join(', ').slice(0, 120));

  // R7) Renaming a document keeps its private notes and its earlier versions.
  await page.evaluate(async (p) => {
    const d = await window.__lampnote.openFile(p);
    const at = d.view.state.doc.toString().indexOf('calm place');
    d.view.dispatch({ selection: { anchor: at, head: at + 10 } });
    window.__lampnote.run('notes.add');
  }, W('note.md'));
  await wait(500);
  await page.evaluate(() => (document.querySelector('.modal textarea').value = 'Check this wording'));
  await clickButton('Add note');
  await wait(600);
  const marksBefore = await page.evaluate(() => window.__lampnote.active().host.querySelectorAll('.cm-note-mark').length);
  await page.evaluate((p) => window.__lampnote.run('file.rename', p), W('note.md'));
  await wait(500);
  await page.evaluate(() => (document.querySelector('.modal input').value = 'renamed note.md'));
  await clickButton('Next');
  await wait(600);
  await clickButton('Rename');
  await wait(1500);
  const r7 = await page.evaluate(
    async ([oldP, newP]) => ({
      title: window.__lampnote.active().title,
      marks: window.__lampnote.active().host.querySelectorAll('.cm-note-mark').length,
      newVersions: (await window.lampnote.invoke('historyList', newP)).length,
      oldVersions: (await window.lampnote.invoke('historyList', oldP)).length,
    }),
    [W('note.md'), W('renamed note.md')],
  );
  check('A private note survives renaming the document', marksBefore === 1 && r7.marks === 1 && r7.title === 'renamed note.md', JSON.stringify(r7));
  check('Earlier versions follow the document to its new name', r7.newVersions >= 1 && r7.oldVersions === 0, `${r7.newVersions} at the new name, ${r7.oldVersions} at the old`);

  // R8) "Changed since last read" across a folder, for a document that is not open.
  await pick(path.join(work, 'folder'));
  await page.evaluate(() => window.__lampnote.run('file.openFolder'));
  await page.waitForFunction(() => window.__lampnote.index.ready && window.__lampnote.index.files.size === 2, null, { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => window.__lampnote.run('changes.show'));
  await wait(1800);
  const r8start = await page.evaluate(() => document.querySelector('.side-content')?.innerText ?? '');
  fs.writeFileSync(path.join(work, 'folder', 'one.md'), '# One\n\n## Goals\n\n- First goal\n- A goal added by another program\n\n## Later\n\nNothing yet.\n');
  await page.waitForFunction(() => /Goals/.test(document.querySelector('.side-content')?.innerText ?? ''), null, { timeout: 8000 }).catch(() => {});
  const r8 = await page.evaluate(() => document.querySelector('.side-content')?.innerText.replace(/\s+/g, ' ') ?? '');
  check('A new folder starts with nothing marked as changed', /Nothing has changed/.test(r8start), r8start.replace(/\s+/g, ' ').slice(0, 70));
  check('A change to an unopened document shows up by document and heading', /1 document changed \(1 section\)/.test(r8) && /one/.test(r8) && /Goals/.test(r8) && !/Later/.test(r8), r8.slice(0, 110));
  await page.evaluate(() => [...document.querySelectorAll('.side-content .row .label')].find((x) => x.textContent === 'Goals')?.click());
  await wait(1500);
  const r8review = await page.evaluate(() => ({ reviewing: window.__lampnote.active()?.handle.reviewing, title: window.__lampnote.active()?.title, changed: window.__lampnote.active()?.host.querySelectorAll('.cm-changedLine').length }));
  check('Clicking the heading opens the document and shows exactly what changed', r8review.title === 'one.md' && r8review.reviewing === true && r8review.changed >= 1, JSON.stringify(r8review));
  await page.evaluate(() => window.__lampnote.run('review.stop'));

  // M) The menu bar. These checks cover the bar and the entries named below, not every entry.
  await page.evaluate(() => window.__lampnote.openFile(window.__lampnote.docs.find((d) => d.path)?.path));
  await wait(400);
  // Below 1040 px of width the bar folds itself into one button. On a small screen (a build
  // machine, for example) the page is zoomed out for these checks so the full bar is there to test.
  const smallScreen = await page.evaluate(() => innerWidth);
  const zoom = (factor) => app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(f), factor);
  if (smallScreen <= 1040) {
    const foldedByItself = await page.evaluate(() => getComputedStyle(document.querySelector('.menubar-compact')).display !== 'none');
    check('On a narrow window the menu bar folds itself into one button', foldedByItself, `${smallScreen} px wide`);
    await zoom(Math.floor((smallScreen / 1300) * 100) / 100);
    await wait(500);
  }
  await page.evaluate(() => window.__lampnote.active().view.focus());
  const tops = await page.evaluate(() => [...document.querySelectorAll('.menubar-btn')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.textContent));
  check('The menu bar shows File, Edit, Paragraph, Format, View, Themes, Tools, Help', tops.join(' ') === 'File Edit Paragraph Format View Themes Tools Help', tops.join(' '));
  const missing = await page.evaluate(() => window.__lampnote.missingMenuCommands());
  check('Every menu entry points at a command that exists', missing.length === 0, missing.join(', '));

  const clickTop = (label) => page.evaluate((l) => [...document.querySelectorAll('.menubar-btn')].find((b) => b.textContent === l).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), label);
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.menubar-drop')].map((m) => [...m.querySelectorAll('.menu-item')].map((r) => r.children[1].textContent)));
  const clickRow = (label) => page.evaluate((l) => [...document.querySelectorAll('.menubar-drop .menu-item')].find((r) => r.children[1].textContent === l)?.click(), label);
  await clickTop('File');
  const fileRows = (await rows())[0] ?? [];
  check('Clicking File opens its menu', ['New document', 'Save', 'Save as…', 'Export', 'Settings'].every((x) => fileRows.includes(x)), fileRows.slice(0, 6).join(' · '));
  await page.keyboard.press('Escape');
  const closed = (await rows()).length === 0;

  await clickTop('View');
  await clickRow('Reading view');
  await wait(300);
  const m2 = await page.evaluate(() => window.__lampnote.active().handle.mode);
  await clickTop('View');
  const tick = await page.evaluate(() => [...document.querySelectorAll('.menubar-drop .menu-item')].filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.children[1].textContent));
  await clickRow('Writing view (live preview)');
  await wait(300);
  const m3 = await page.evaluate(() => window.__lampnote.active().handle.mode);
  check('View → Reading view switches the view, and the menu ticks it', closed && m2 === 'read' && tick.includes('Reading view') && m3 === 'live', `${m2}, ticked: ${tick.slice(0, 3).join(' · ')}, then ${m3}`);

  // Keyboard: Alt+E opens Edit, the letter S jumps to "Select all", Enter runs it. The cursor stays in the document.
  await page.evaluate(() => window.__lampnote.active().view.focus());
  await page.keyboard.press('Alt+KeyE');
  const editRows = (await rows())[0] ?? [];
  const stillInDoc = await page.evaluate(() => !!document.activeElement?.closest('.cm-content'));
  const want = editRows.indexOf('Select all');
  for (let i = 0; i < want; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await wait(400);
  const sel = await page.evaluate(() => {
    const v = window.__lampnote.active().view;
    return { all: v.state.selection.main.from === 0 && v.state.selection.main.to === v.state.doc.length, open: document.querySelectorAll('.menubar-drop').length };
  });
  check('Alt+E opens Edit from the keyboard and "Select all" selects the whole document', editRows.includes('Undo') && want > 0 && stillInDoc && sel.all && sel.open === 0, JSON.stringify({ stillInDoc, ...sel }));
  await page.evaluate(() => {
    const v = window.__lampnote.active().view;
    v.dispatch({ selection: { anchor: 0 } });
  });

  // A sub-menu: Text width → Wide column.
  // The menus close when the window loses the keyboard focus, which another program can cause at any
  // moment on a shared machine. So this step is tried again if the sub-menu is gone before the click.
  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await rows()).length) await page.keyboard.press('Escape');
    await clickTop('View');
    await page.evaluate(() => [...document.querySelectorAll('.menubar-drop .menu-item')].find((r) => r.children[1].textContent === 'Text width')?.dispatchEvent(new MouseEvent('mouseenter')));
    const there = await page.evaluate(() => [...document.querySelectorAll('.menubar-drop .menu-item')].some((r) => r.children[1].textContent === 'Wide column in the centre'));
    if (!there) continue;
    await clickRow('Wide column in the centre');
    break;
  }
  await wait(200);
  const width = await page.evaluate(() => ({ setting: window.__lampnote.settings.textWidth, attr: document.documentElement.dataset.width }));
  check('A sub-menu entry works (View → Text width → Wide column)', width.setting === 'wide' && width.attr === 'wide', JSON.stringify(width));
  await page.evaluate(() => window.__lampnote.run('view.widthFull'));

  // One button instead of the words.
  await page.evaluate(() => window.__lampnote.run('view.menubar'));
  const compact = await page.evaluate(() => ({
    words: [...document.querySelectorAll('.menubar-btn')].filter((b) => getComputedStyle(b).display !== 'none').length,
    button: getComputedStyle(document.querySelector('.menubar-compact')).display !== 'none',
  }));
  await page.evaluate(() => document.querySelector('.menubar-compact').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  const compactRows = (await rows())[0] ?? [];
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__lampnote.run('view.menubar'));
  check('The menu bar can shrink to one button that holds all eight menus', compact.words === 0 && compact.button && compactRows.join(' ') === 'File Edit Paragraph Format View Themes Tools Help', compactRows.join(' '));
  if (smallScreen <= 1040) {
    await zoom(1);
    await wait(300);
  }

  // T) Every built-in theme can be switched on from its command and really changes the colours.
  const themeFacts = await page.evaluate(async () => {
    const out = [];
    for (const th of window.__lampnote.themes) {
      const cmd = 'theme.' + th.id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase());
      window.__lampnote.run(cmd);
      await new Promise((r) => setTimeout(r, 60));
      const root = document.documentElement;
      // The packaged build shortens "#ffffff" to "#fff": write both the long way before comparing.
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim().toLowerCase().replace(/^#(\w)(\w)(\w)$/, '#$1$1$2$2$3$3');
      out.push({ id: th.id, ok: root.dataset.theme === th.id && bg === th.bg.toLowerCase() && root.dataset.dark === String(th.dark), bg });
    }
    return out;
  });
  const badThemes = themeFacts.filter((t) => !t.ok);
  check(`All ${themeFacts.length} themes switch on and set their own colours`, themeFacts.length === 15 && badThemes.length === 0, badThemes.length ? JSON.stringify(badThemes) : themeFacts.map((t) => t.id).join(' '));
  const themeRows = await (async () => {
    await clickTop('Themes');
    const r = (await rows())[0] ?? [];
    await page.keyboard.press('Escape');
    return r;
  })();
  check('The Themes menu lists every theme', themeFacts.every((t) => themeRows.some((r) => r.toLowerCase().startsWith(t.id.replace('-', ' ')))), `${themeRows.length} entries`);

  // B) The end of a document: a little room under the last line, not half a window of nothing.
  // Measured as the padding the editor adds after the last line, with typewriter mode off and on.
  const tail = await page.evaluate(async () => {
    const pad = () => Math.round(parseFloat(getComputedStyle(window.__lampnote.active().view.contentDOM).paddingBottom));
    const normal = pad();
    window.__lampnote.run('view.typewriter');
    await new Promise((r) => setTimeout(r, 150));
    const typewriter = pad();
    window.__lampnote.run('view.typewriter');
    await new Promise((r) => setTimeout(r, 150));
    return { normal, typewriter, after: pad(), window: innerHeight };
  });
  check(
    'Empty room under the last line is small (under a fifth of the window); typewriter mode keeps its larger room',
    tail.normal >= 60 && tail.normal < tail.window * 0.2 && tail.typewriter > tail.window * 0.4 && tail.after === tail.normal,
    JSON.stringify(tail),
  );

  // A) Other AI services. A pretend service on this computer stands in for a real one,
  // so no real key and no internet are used. What this cannot show: that each real
  // service (Gemini, Groq, …) accepts the requests. That needs a real key.
  {
    const http = await import('node:http');
    const seen = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ url: req.url, auth: req.headers.authorization || '', body });
        if (req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ data: [{ id: 'zeta-chat' }, { id: 'text-embedding-9' }, { id: 'alpha-chat:free' }, { id: 'limited' }] }));
        }
        if (req.url === '/v1/chat/completions') {
          const model = JSON.parse(body).model;
          if (model === 'limited') {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: { message: 'quota exceeded' } }));
          }
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          for (const part of ['Hel', 'lo ', 'తెలుగు']) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
          return res.end();
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const address = `http://127.0.0.1:${server.address().port}/v1`;
    try {
      // P) The AI panel: switch service and model from the panel, and choose what is sent.
      await page.evaluate(async (address) => {
        const L = window.__lampnote;
        await L.backend.setAiKey('custom', 'made-up-key-for-the-test');
        L.setSetting('aiCustomUrl', address);
        L.setSetting('aiProvider', 'off');
        L.setSetting('aiContext', 'document');
        L.run('ai.panel');
      }, address);
      await wait(500);
      const offLabel = await page.evaluate(() => document.querySelector('.right-panel .ai-model-btn')?.textContent ?? '');
      await page.click('.right-panel .ai-model-btn');
      await page.waitForSelector('.ai-picker .ai-picker-service[data-id="custom"]', { timeout: 8000 }).catch(() => {});
      const pickerServices = await page.evaluate(() => [...document.querySelectorAll('.ai-picker-service')].map((b) => b.dataset.id));
      await page.click('.ai-picker .ai-picker-service[data-id="groq"]');
      await wait(250);
      const noKeyPane = await page.evaluate(() => document.querySelector('.ai-picker-models')?.innerText.replace(/\s+/g, ' ') ?? '');
      await page.click('.ai-picker .ai-picker-service[data-id="custom"]');
      await page.waitForSelector('.ai-picker .ai-picker-model', { timeout: 8000 }).catch(() => {});
      const pickerModels = await page.evaluate(() => [...document.querySelectorAll('.ai-picker-model')].map((b) => b.dataset.model));
      await page.click('.ai-picker .ai-picker-model[data-model="zeta-chat"]');
      await wait(300);
      const switched = await page.evaluate(() => ({
        provider: window.__lampnote.settings.aiProvider,
        model: window.__lampnote.settings.aiModel,
        label: document.querySelector('.right-panel .ai-model-btn')?.textContent ?? '',
        open: document.querySelectorAll('.ai-picker').length,
        recent: window.__lampnote.settings.aiRecent[0],
      }));
      check(
        'The AI panel has a switcher that lists every service',
        /off/i.test(offLabel) && ['ollama', 'gemini', 'groq', 'openrouter', 'mistral', 'cerebras', 'anthropic', 'openai', 'xai', 'custom'].every((x) => pickerServices.includes(x)),
        `${pickerServices.length} services; button said "${offLabel}"`,
      );
      check('A service with no saved key says so and offers to add one', /No key is saved/.test(noKeyPane) && /Add a key/.test(noKeyPane), noKeyPane.slice(0, 70));
      check(
        'Picking a service and a model in the panel switches to it',
        switched.provider === 'custom' && switched.model === 'zeta-chat' && /zeta-chat/.test(switched.label) && switched.open === 0 && switched.recent === 'custom|zeta-chat' && pickerModels.join(' ') === 'alpha-chat:free limited zeta-chat',
        JSON.stringify(switched),
      );

      const sendInPanel = async (text) => {
        const before = seen.filter((s) => s.url === '/v1/chat/completions').length;
        await page.fill('.right-panel .chat-input textarea', text);
        await page.press('.right-panel .chat-input textarea', 'Enter');
        await page.waitForFunction(() => /Hello/.test([...document.querySelectorAll('.right-panel .msg.ai')].pop()?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
        await wait(300);
        const calls = seen.filter((s) => s.url === '/v1/chat/completions');
        return calls.length > before ? JSON.parse(calls[calls.length - 1].body) : null;
      };
      const newChat = () => page.evaluate(() => [...document.querySelectorAll('.right-panel .chat-foot button')].find((b) => /New chat/.test(b.textContent))?.click());
      const title = await page.evaluate(() => window.__lampnote.active().title);
      const withDoc = await sendInPanel('First question.');
      const second = await sendInPanel('Second question.');
      const via = await page.evaluate(() => document.querySelector('.right-panel .msg-via')?.textContent ?? '');
      await newChat();
      await page.evaluate(() => window.__lampnote.setSetting('aiContext', 'none'));
      const withNothing = await sendInPanel('A question on its own.');
      const lastUser = (b) => b?.messages.filter((m) => m.role === 'user').pop()?.content ?? '';
      check(
        'With "this document", the document goes with the first message and is not sent twice',
        lastUser(withDoc).includes('<document name="' + title) && lastUser(withDoc).endsWith('First question.') && lastUser(second) === 'Second question.' && second.messages.length === 4,
        `first message ${lastUser(withDoc).length} characters, second "${lastUser(second)}"`,
      );
      check(
        'With "nothing extra", only the question leaves the app',
        withNothing && lastUser(withNothing) === 'A question on its own.' && !JSON.stringify(withNothing.messages.slice(1)).includes('<document'),
        withNothing ? JSON.stringify(withNothing.messages.slice(1)) : 'no request was made',
      );
      check('Each answer says which model wrote it', /zeta-chat/.test(via), via);
      await newChat();
      await page.evaluate(() => {
        window.__lampnote.setSetting('aiContext', 'document');
        window.__lampnote.setSetting('rightPanel', '');
      });

      const ai = await page.evaluate(async (address) => {
        const b = window.__lampnote.backend;
        const services = await b.aiProviders();
        await b.setAiKey('custom', 'made-up-key-for-the-test');
        const after = await b.aiProviders();
        const models = await b.aiModels('custom', address);
        const ask = (model, where) =>
          new Promise((resolve) => {
            const id = 'test-' + model + '-' + Math.random().toString(36).slice(2);
            let text = '';
            b.onAiEvent((e) => {
              if (e.id !== id) return;
              if (e.type === 'delta') text += e.text;
              else resolve({ type: e.type, text: e.type === 'error' ? e.text : text });
            });
            b.aiStart({ id, provider: 'custom', model, system: 'Be brief.', messages: [{ role: 'user', content: 'Say hello.' }] }, where);
          });
        const good = await ask('zeta-chat', address);
        const limited = await ask('limited', address);
        const unsafe = await ask('zeta-chat', 'http://example.com/v1');
        const noKey = await new Promise((resolve) => {
          const id = 'test-nokey';
          b.onAiEvent((e) => e.id === id && e.type !== 'delta' && resolve(e));
          b.aiStart({ id, provider: 'groq', model: 'any', system: '', messages: [{ role: 'user', content: 'hi' }] }, '');
        });
        await b.setAiKey('custom', '');
        const removed = (await b.aiProviders()).find((p) => p.id === 'custom').hasKey;
        return { services, hasKeyAfter: after.find((p) => p.id === 'custom').hasKey, leaked: JSON.stringify(after).includes('made-up-key'), models, good, limited, unsafe, noKey, removed };
      }, address);
      const ids = ai.services.map((p) => p.id);
      const free = ai.services.filter((p) => p.free === true).map((p) => p.id);
      check(
        // (Mistral's free mode stopped including the API in November 2026: it is no longer marked free.)
        'AI services: Claude, Gemini, Groq, OpenRouter, Mistral, Cerebras, OpenAI, Grok and "another service" are offered; the free ones are marked',
        ['anthropic', 'gemini', 'groq', 'openrouter', 'mistral', 'cerebras', 'openai', 'xai', 'custom'].every((x) => ids.includes(x)) && free.join(' ') === 'gemini groq openrouter cerebras',
        `free: ${free.join(' ')}`,
      );
      check('A saved key is reported as saved and never sent back to the page', ai.hasKeyAfter === true && ai.leaked === false && ai.removed === false);
      check('The model list leaves out non-chat models and puts free ones first', ai.models.join(' ') === 'alpha-chat:free limited zeta-chat', ai.models.join(' '));
      check('An answer streams in from an OpenAI-compatible service, Telugu included', ai.good.type === 'done' && ai.good.text === 'Hello తెలుగు', JSON.stringify(ai.good));
      const chatCall = seen.find((s) => s.url === '/v1/chat/completions');
      check('The key travels only as the sign-in header of that service', chatCall?.auth === 'Bearer made-up-key-for-the-test', chatCall?.auth ? 'Bearer …' : 'no header');
      check('A used-up limit is explained in plain words', ai.limited.type === 'error' && /too many requests|limit/i.test(ai.limited.text), ai.limited.text.slice(0, 90));
      check('A key is never sent to a plain http:// address on the internet', ai.unsafe.type === 'error' && /https/.test(ai.unsafe.text) && !seen.some((s) => /example\.com/.test(s.url)), ai.unsafe.text.slice(0, 80));
      check('Asking a service that has no saved key says so instead of sending anything', ai.noKey.type === 'error' && /No key for Groq/.test(ai.noKey.text), ai.noKey.text);
      const keyOnDisk = fs.existsSync(path.join(userData, 'keys', 'custom.key'));
      check('Removing a key deletes its file', keyOnDisk === false);
    } finally {
      server.close();
    }
  }

  // C) A click lands where you point. (A user found on 1 Dec 2026 that text under a table could not
  // be selected: the table's outer margin was not counted, so every later line sat 14 px lower than
  // the editor believed.) Checked on a document with every block the editor draws itself.
  await page.evaluate((f) => window.__lampnote.openFile(f), fwd(path.join(work, 'blocks.md')));
  await page.waitForFunction(() => window.__lampnote.active()?.title === 'blocks.md' && !!document.querySelector('.cm-diagram svg'), null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  const aim = async (mode) => {
    await page.evaluate((m) => window.__lampnote.run('view.mode', m), mode);
    await wait(500);
    return page.evaluate(async () => {
      const v = window.__lampnote.active().view;
      v.dispatch({ selection: { anchor: 0 } });
      let total = 0;
      const bad = [];
      for (let top = 0; top <= v.scrollDOM.scrollHeight; top += 300) {
        v.scrollDOM.scrollTop = top;
        await new Promise((r) => setTimeout(r, 150));
        const box = v.scrollDOM.getBoundingClientRect();
        for (const l of v.contentDOM.querySelectorAll('.cm-line')) {
          const r = l.getBoundingClientRect();
          if (r.height < 4 || r.top < box.top + 4 || r.bottom > box.bottom - 4) continue;
          const pos = v.posAtCoords({ x: r.left + 40, y: r.top + r.height / 2 });
          if (pos == null) continue;
          const want = v.state.doc.lineAt(v.posAtDOM(l, 0)).number;
          const got = v.state.doc.lineAt(pos).number;
          total++;
          if (want !== got) bad.push(`line ${want} -> ${got}`);
        }
      }
      // No block the editor draws may have an outer margin above or below it.
      const margins = [...v.contentDOM.children]
        .filter((c) => !c.classList.contains('cm-line'))
        .map((c) => ({ cls: c.className.split(' ')[0], m: parseFloat(getComputedStyle(c).marginTop) + parseFloat(getComputedStyle(c).marginBottom) }))
        .filter((x) => x.m > 0.01);
      v.scrollDOM.scrollTop = 0;
      return { total, bad, margins, blocks: [...new Set([...v.contentDOM.children].filter((c) => !c.classList.contains('cm-line')).map((c) => c.className.split(' ')[0]))] };
    });
  };
  const aimLive = await aim('live');
  const aimRead = await aim('read');
  await page.evaluate(() => window.__lampnote.run('view.mode', 'live'));
  await wait(500);
  check(
    'A click in the middle of any line lands on that line (writing view and reading view)',
    aimLive.total > 12 && aimRead.total > 12 && aimLive.bad.length === 0 && aimRead.bad.length === 0,
    `${aimLive.total} + ${aimRead.total} lines tried; wrong: ${[...aimLive.bad, ...aimRead.bad].slice(0, 4).join(', ') || 'none'}; blocks: ${aimLive.blocks.join(' ')}`,
  );
  check('No block drawn inside the text has an outer margin', aimLive.margins.length === 0 && aimRead.margins.length === 0, JSON.stringify([...aimLive.margins, ...aimRead.margins]));

  // Real mouse: double-click a word in a code block that sits below a table, a diagram and maths.
  const wordBox = (word) =>
    page.evaluate((w) => {
      const v = window.__lampnote.active().view;
      const at = v.state.doc.toString().indexOf(w);
      v.dispatch({ selection: { anchor: 0 }, effects: [] });
      v.scrollDOM.scrollTop = Math.max(0, v.lineBlockAt(at).top - 250);
      return new Promise((res) =>
        setTimeout(() => {
          const a = v.coordsAtPos(at);
          const b = v.coordsAtPos(at + w.length);
          res(a && b ? { x: (a.left + b.right) / 2, y: (a.top + a.bottom) / 2, x0: a.left + 1, x1: b.right - 1 } : null);
        }, 500),
      );
    }, word);
  const selected = () => page.evaluate(() => { const v = window.__lampnote.active().view; const s = v.state.selection.main; return v.state.sliceDoc(s.from, s.to); });
  const harbour = await wordBox('harbour');
  await page.mouse.dblclick(harbour.x, harbour.y);
  await wait(450);
  const dbl = await selected();
  const lantern = await wordBox('lantern');
  await page.mouse.move(lantern.x0, lantern.y);
  await page.mouse.down();
  await page.mouse.move(lantern.x1, lantern.y, { steps: 6 });
  await page.mouse.up();
  await wait(200);
  const dragged = await selected();
  check('Double-clicking a word in a code block selects that word; dragging over a word selects it', dbl === 'harbour' && dragged === 'lantern', `double-click: "${dbl}", drag: "${dragged}"`);

  // While the mouse button is down, Markdown symbols must not appear and push the text sideways.
  const compass = await wordBox('compass');
  const headingText = () => page.evaluate(() => [...document.querySelectorAll('.cm-line')].find((l) => l.textContent.includes('compass'))?.textContent ?? '');
  const beforePress = await headingText();
  await page.mouse.move(compass.x, compass.y);
  await page.mouse.down();
  await wait(150);
  const whilePressed = await headingText();
  await page.mouse.up();
  await wait(500);
  const afterRelease = await headingText();
  check(
    'The text does not move while the mouse button is held; the heading marks appear after release',
    !beforePress.startsWith('#') && whilePressed === beforePress && afterRelease.startsWith('## '),
    JSON.stringify({ beforePress, whilePressed, afterRelease }),
  );
  await page.evaluate(() => window.__lampnote.active().view.dispatch({ selection: { anchor: 0 } }));

  // D) Table cells. (Found by a user on 1 Dec 2026: pressing the mouse in a cell with bold text switched
  // it to raw Markdown at once, the words shifted, and a drag selected the wrong letters.)
  await page.evaluate((f) => window.__lampnote.openFile(f), fwd(path.join(work, 'cells.md')));
  await page.waitForFunction(() => window.__lampnote.active()?.title === 'cells.md' && !!document.querySelector('.cm-cell'), null, { timeout: 10000 }).catch(() => {});
  await wait(500);
  const cellsText = () => page.evaluate(() => window.__lampnote.active().view.state.doc.toString());
  const cellsBefore = await cellsText();
  const inCell = (needle) =>
    page.evaluate((needle) => {
      const w = document.createTreeWalker(window.__lampnote.active().view.contentDOM, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const i = n.data.indexOf(needle);
        if (i < 0 || !n.parentElement.closest('.cm-cell')) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + needle.length);
        const b = r.getBoundingClientRect();
        return { x0: b.left + 1, x1: b.right - 1, y: b.top + b.height / 2 };
      }
      return null;
    }, needle);
  const dragOver = async (b) => {
    await page.mouse.move(b.x0, b.y);
    await page.mouse.down();
    await page.mouse.move((b.x0 + b.x1) / 2, b.y, { steps: 4 });
    await page.mouse.move(b.x1, b.y, { steps: 4 });
    await page.mouse.up();
    await wait(350);
  };
  const clickOut = async () => {
    const out = await page.evaluate(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('After the table')); const r = l.getBoundingClientRect(); return { x: r.left + 200, y: r.top + r.height / 2 }; });
    await page.mouse.click(out.x, out.y);
    await wait(450);
  };
  // 1) Drag over words that follow bold text: exactly those words, still formatted, file untouched.
  await dragOver(await inCell('Stay 3 to 4 hours'));
  const cellDrag = await page.evaluate(() => ({ picked: String(getSelection()), shown: document.activeElement?.textContent ?? '' }));
  await clickOut();
  const afterLooking = await cellsText();
  // The emoji cell and the link cell: click in, click out. Nothing may change in the file.
  for (const word of ['😄', 'a link']) {
    const b = await inCell(word);
    if (b) await page.mouse.click((b.x0 + b.x1) / 2, b.y);
    await wait(350);
    await clickOut();
  }
  const afterClicks = await cellsText();
  check(
    'Dragging over words in a table cell selects exactly those words and leaves them formatted',
    cellDrag.picked === 'Stay 3 to 4 hours' && !cellDrag.shown.includes('**'),
    JSON.stringify(cellDrag),
  );
  check('Selecting in a cell, or clicking into one and out again, never changes the file', afterLooking === cellsBefore && afterClicks === cellsBefore, afterClicks === cellsBefore ? 'unchanged' : JSON.stringify(afterClicks.slice(40, 140)));
  // 2) Click on a word: after release the cell shows its own text, the caret is where you clicked, typing goes there.
  const hours = await inCell('hours');
  await page.mouse.click(hours.x0 + 1, hours.y);
  await wait(400);
  const rawShown = await page.evaluate(() => document.activeElement?.textContent ?? '');
  await page.keyboard.type('good ');
  await clickOut();
  const afterType = await cellsText();
  check(
    'A click in a formatted cell puts the caret on the word you clicked, and typing goes there',
    rawShown.startsWith('**Show HN.**') && afterType.includes('| **Show HN.** Stay 3 to 4 good hours here |'),
    JSON.stringify({ rawShown, row: afterType.split('\n')[4] }),
  );
  // 3) Select a word with the mouse, then type: only that word is replaced; the bold marks stay.
  await dragOver(await inCell('good'));
  await page.keyboard.type('long');
  await clickOut();
  const afterReplace = await cellsText();
  check('Typing over words selected in a cell replaces only those words and keeps the Markdown marks', afterReplace.includes('| **Show HN.** Stay 3 to 4 long hours here | :smile: |'), afterReplace.split('\n')[4]);

  // E) You can see what you selected. (Found by a user on 1 Dec 2026: in code blocks, note boxes and
  // the front-matter block the highlight was drawn behind the block's own background, so text was
  // selected but nothing showed.) These checks read the colours on screen: the same patch of the
  // window is captured with the word selected and with only a caret in it, and the two must differ.
  await page.evaluate((f) => window.__lampnote.openFile(f), fwd(path.join(work, 'look.md')));
  await page.waitForFunction(() => window.__lampnote.active()?.title === 'look.md', null, { timeout: 10000 }).catch(() => {});
  await wait(600);
  const patch = (rect) =>
    app.evaluate(async ({ BrowserWindow }, rect) => {
      const img = await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect);
      const b = img.toBitmap();
      let r = 0, g = 0, bl = 0, n = 0;
      for (let i = 0; i < b.length; i += 4) { bl += b[i]; g += b[i + 1]; r += b[i + 2]; n++; }
      return n ? [r / n, g / n, bl / n] : [0, 0, 0];
    }, rect);
  const colourGap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  /** How much the screen changes where `word` is, between "word selected" and "caret only". 0 = you cannot see the selection. */
  const highlightOf = async (word) => {
    const at = await page.evaluate((w) => {
      const v = window.__lampnote.active().view;
      const at = v.state.doc.toString().indexOf(w);
      v.focus();
      v.dispatch({ selection: { anchor: at, head: at + w.length }, scrollIntoView: true });
      return at;
    }, word);
    await wait(260);
    const rect = await page.evaluate(([at, len]) => {
      const v = window.__lampnote.active().view;
      const a = v.coordsAtPos(at);
      const b = v.coordsAtPos(at + len);
      return a && b ? { x: Math.round(a.left) + 1, y: Math.round(a.top) + 1, width: Math.max(4, Math.round(b.right - a.left) - 2), height: Math.max(4, Math.round(a.bottom - a.top) - 2) } : null;
    }, [at, word.length]);
    if (!rect) return -1;
    const selectedLook = await patch(rect);
    // Same place, nothing selected: only a caret at the start of the word, so the layout does not change.
    await page.evaluate((at) => window.__lampnote.active().view.dispatch({ selection: { anchor: at } }), at);
    await wait(200);
    const plainLook = await patch(rect);
    return Math.round(colourGap(selectedLook, plainLook) * 10) / 10;
  };
  const seen1 = {};
  for (const mode of ['live', 'read', 'source']) {
    await page.evaluate((m) => window.__lampnote.run('view.mode', m), mode);
    await wait(450);
    for (const word of ['Front matter', 'harbour', 'lantern', 'compass', 'anchor', 'beacon', 'pebble', 'summit']) seen1[`${mode}:${word}`] = await highlightOf(word);
  }
  const unseen = Object.entries(seen1).filter(([, d]) => d < 12).map(([k, d]) => `${k}=${d}`);
  check(
    'Selected text is visibly highlighted in every kind of line (front matter, heading, paragraph, code, quote, note box, list), in all three views',
    unseen.length === 0,
    unseen.length ? 'cannot be seen: ' + unseen.join(', ') : `24 places tried; faintest change ${Math.min(...Object.values(seen1))}`,
  );
  // The same in every theme, in a code block (the worst case: its own background) and in a paragraph.
  await page.evaluate(() => window.__lampnote.run('view.mode', 'read'));
  await wait(300);
  const perTheme = {};
  for (const th of await page.evaluate(() => window.__lampnote.themes.map((t) => t.id))) {
    await page.evaluate((id) => window.__lampnote.run('theme.' + id.replace(/-(\w)/g, (_m, ch) => ch.toUpperCase())), th);
    await wait(350);
    perTheme[th] = Math.min(await highlightOf('compass'), await highlightOf('lantern'));
  }
  const dimThemes = Object.entries(perTheme).filter(([, d]) => d < 12).map(([k, d]) => `${k}=${d}`);
  check('The highlight shows in all fifteen themes, in a code block and in a paragraph', dimThemes.length === 0, dimThemes.length ? 'too faint in: ' + dimThemes.join(', ') : `faintest: ${Object.entries(perTheme).sort((a, b) => a[1] - b[1])[0].join(' ')}`);
  await page.evaluate(() => window.__lampnote.run('theme.paper'));
  await wait(300);

  // Reading view: drag over words in a table cell. The words must be selected and the selection must show.
  const readCell = await page.evaluate(() => {
    const w = document.createTreeWalker(window.__lampnote.active().view.contentDOM, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const i = n.data.indexOf('ribbon');
      if (i < 0) continue;
      // In a low window the table can lie below the edge (more so since the tab row took 37 px): bring it into view.
      n.parentElement?.scrollIntoView({ block: 'center' });
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 6);
      const b = r.getBoundingClientRect();
      return { x0: b.left + 1, x1: b.right - 1, y: b.top + b.height / 2, rect: { x: Math.round(b.left) + 1, y: Math.round(b.top) + 1, width: Math.round(b.width) - 2, height: Math.round(b.height) - 2 } };
    }
    return null;
  });
  const cellPlain = await patch(readCell.rect);
  await page.mouse.move(readCell.x0, readCell.y);
  await page.mouse.down();
  await page.mouse.move(readCell.x1, readCell.y, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  const readPicked = await page.evaluate(() => String(getSelection()));
  const cellSelected = await patch(readCell.rect);
  check('Reading view: dragging over words in a table selects them and the selection shows', readPicked === 'ribbon' && colourGap(cellPlain, cellSelected) >= 12, `picked "${readPicked}", colour change ${Math.round(colourGap(cellPlain, cellSelected))}`);
  await page.evaluate(() => { getSelection().removeAllRanges(); window.__lampnote.run('view.mode', 'live'); });
  await wait(450);

  // Back in the writing view the same table must take typing again. (Found by this run on 1 Dec 2026:
  // a table drawn for the reading view stayed locked after switching back.)
  await page.evaluate(() => {
    // Bring the table into view first: in a small window it may be below the fold and not drawn yet.
    // Put the caret at the top as well: a table with the caret on it shows as plain text, by design.
    const v = window.__lampnote.active().view;
    v.dispatch({ selection: { anchor: 0 } });
    v.scrollDOM.scrollTop = Math.max(0, v.lineBlockAt(v.state.doc.toString().indexOf('ribbon')).top - 150);
  });
  await wait(450);
  const backCell = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.cm-cell')].find((x) => x.textContent.includes('ribbon'));
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.left + 12, y: r.top + r.height / 2, editable: c.isContentEditable };
  });
  let typedBack = '';
  if (backCell) {
    await page.mouse.click(backCell.x, backCell.y);
    await wait(400);
    await page.keyboard.press('End');
    await page.keyboard.type(' again');
    await page.keyboard.press('Escape');
    await wait(200);
    await page.mouse.click(backCell.x, backCell.y);
    await wait(350);
    await page.keyboard.press('End');
    await page.keyboard.type(' again');
    await page.evaluate(() => window.__lampnote.active().view.focus());
    await wait(400);
    typedBack = await page.evaluate(() => window.__lampnote.active().view.state.doc.toString().split('\n').find((l) => l.includes('ribbon')) ?? '');
  }
  const backWhy = backCell
    ? {}
    : await page.evaluate(() => {
        const v = window.__lampnote.active().view;
        return { cells: document.querySelectorAll('.cm-cell').length, mode: window.__lampnote.active().handle.mode, caretLine: v.state.doc.lineAt(v.state.selection.main.head).number, scrollTop: Math.round(v.scrollDOM.scrollTop), title: window.__lampnote.active().title };
      });
  check('After the reading view, a table in the writing view takes typing again (and Escape drops what was typed)', backCell?.editable === true && typedBack === '| a cell with ribbon in it again | 2 |', JSON.stringify({ editable: backCell?.editable, row: typedBack, ...backWhy }));

  // The keyboard must be able to walk through the whole document: no block may trap the caret.
  // Real key presses: made-up key events do not move the caret the way a keyboard does.
  const whereAmI = () =>
    page.evaluate(() => {
      const v = window.__lampnote.active().view;
      const cell = document.activeElement?.closest?.('.cm-cell');
      return { at: cell ? 'cell ' + cell.dataset.r : 'line ' + v.state.doc.lineAt(v.state.selection.main.head).number, line: v.state.doc.lineAt(v.state.selection.main.head).number, inCell: !!cell, lines: v.state.doc.lines };
    });
  await page.evaluate(() => { const v = window.__lampnote.active().view; v.focus(); v.dispatch({ selection: { anchor: 0 } }); });
  const walk = { presses: 0, sawCells: false, reachedEnd: false, stoppedAt: '' };
  let lastPlace = '';
  let stuck = 0;
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press('ArrowDown');
    await wait(40);
    const now = await whereAmI();
    walk.presses++;
    walk.stoppedAt = now.at;
    if (now.inCell) walk.sawCells = true;
    if (!now.inCell && now.line >= now.lines - 1) { walk.reachedEnd = true; break; }
    stuck = now.at === lastPlace ? stuck + 1 : 0;
    lastPlace = now.at;
    if (stuck > 3) break;
  }
  check('The Down arrow walks from the first line to the last, through the table, without getting stuck', walk.reachedEnd && walk.sawCells, JSON.stringify(walk));
  await page.evaluate(() => window.__lampnote.active().view.dispatch({ selection: { anchor: 0 } }));

  // 7) look
  await page.evaluate(() => window.__lampnote.run('theme.paper'));
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(outDir, 'app-paper.png') });
  const startup = await page.evaluate(() => Math.round(performance.now()));
  console.log(`\nScreenshot: ${fwd(path.join(outDir, 'app-paper.png'))}  (page alive for ${startup} ms)`);
  // The blocked request to example.com above is expected to log a refusal.
  const unexpected = errors.filter((e) => !e.includes('example.com'));
  check('No unexpected errors were logged by the page', unexpected.length === 0, unexpected.slice(0, 3).join(' | '));
} finally {
  await app.close().catch(() => {});
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
}

// N) The app used to be called "Patram". On the first start under the new name
// it copies what the old name kept, leaves the old folder alone, and does not
// copy the saved AI key. Uses a made-up pair of folders, never the real ones.
{
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-test-rename-'));
  const old = path.join(base, 'Patram');
  const fresh = path.join(base, 'Lampnote');
  fs.mkdirSync(path.join(old, 'store'), { recursive: true });
  fs.mkdirSync(path.join(old, 'history', 'abc'), { recursive: true });
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ fontSize: 21, lightTheme: 'mist', appearance: 'light' }));
  fs.writeFileSync(path.join(old, 'store', 'notes.json'), '{"kept":true}');
  fs.writeFileSync(path.join(old, 'history', 'abc', 'index.json'), '[]');
  fs.writeFileSync(path.join(old, 'anthropic.key'), 'made-up-for-the-test');
  const env = { ...process.env, LAMPNOTE_BACKGROUND: process.env.LAMPNOTE_SHOW ? '' : '1' };
  delete env.LAMPNOTE_USER_DATA;
  const flag = `--user-data-dir=${fresh}`;
  const app2 = await electron.launch({ executablePath: packaged || electronPath, args: packaged ? [flag] : [root, flag], cwd: root, env });
  try {
    const page2 = await app2.firstWindow();
    await page2.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 40000 });
    const got = await page2.evaluate(() => ({ size: window.__lampnote.settings.fontSize, theme: window.__lampnote.settings.lightTheme, title: document.title }));
    const facts = {
      ...got,
      notes: fs.existsSync(path.join(fresh, 'store', 'notes.json')),
      versions: fs.existsSync(path.join(fresh, 'history', 'abc', 'index.json')),
      keyCopied: fs.existsSync(path.join(fresh, 'anthropic.key')),
      oldStillThere: fs.readFileSync(path.join(old, 'settings.json'), 'utf8').includes('"fontSize":21') && fs.existsSync(path.join(old, 'anthropic.key')),
    };
    check(
      'Settings, notes and versions kept under the old name are carried over; the old folder and the AI key are left alone',
      facts.size === 21 && facts.theme === 'mist' && facts.notes && facts.versions && !facts.keyCopied && facts.oldStillThere,
      JSON.stringify(facts),
    );
    check('The window is titled Lampnote', /Lampnote/.test(facts.title), facts.title);
  } finally {
    await app2.close().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
