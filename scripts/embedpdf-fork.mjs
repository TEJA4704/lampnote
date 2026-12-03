// Lampnote runs on its own changed copy ("fork") of EmbedPDF 3.5.0 (Apache-2.0). The fork is a
// clone of github.com/embedpdf/embed-pdf-viewer at the tag v3.5.0, on a branch named `lampnote`,
// in a folder beside this repository (../embedpdf-fork by default; EMBEDPDF_FORK names another).
//
// This script packs the fork's changed packages, as its build left them, into vendor/embedpdf/
// (one .tgz each, as `pnpm pack` makes them, without source maps), and writes what was changed
// (vendor/embedpdf/lampnote.patch, the fork's whole difference from v3.5.0) beside them.
// package.json points at those files, so `npm install` puts the fork's code where the
// published packages would be. The unchanged packages still come from the registry, at 3.5.0.
//
//   node scripts/embedpdf-fork.mjs          pack what the fork has built
//   node scripts/embedpdf-fork.mjs build    build the fork first (pnpm, about three minutes)
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fork = path.resolve(process.env.EMBEDPDF_FORK ?? path.join(root, '..', 'embedpdf-fork'));
const out = path.join(root, 'vendor', 'embedpdf');
const BASE = 'v3.5.0';
const PNPM = ['-y', 'pnpm@10.34.0'];
// Which packages go: every package the fork's branch changed, found from its Git history, plus
// the two whose builds carry other packages inside them (the engine's worker holds the engine's
// services; the viewer holds @embedpdf/react and @embedpdf/viewer-chrome, compiled to Preact).
const ALWAYS = ['packages/engine/main', 'packages/viewer/main'];
// Changed too, but not installed by themselves: inside the viewer's build, or for frameworks
// Lampnote does not use.
const INSIDE_OTHERS = ['packages/framework/react', 'packages/framework/vue', 'packages/framework/svelte', 'packages/framework/angular', 'packages/viewer/chrome', 'packages/viewer/react', 'packages/viewer/vue', 'packages/viewer/svelte', 'packages/viewer/angular'];

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, NPM_TOKEN: process.env.NPM_TOKEN ?? '' }, shell: process.platform === 'win32', maxBuffer: 1 << 28 }).toString();

if (!fs.existsSync(path.join(fork, 'pnpm-workspace.yaml'))) throw new Error(`embedpdf-fork: no EmbedPDF clone at ${fork}. Clone it there (tag ${BASE}, branch lampnote), or name its folder in EMBEDPDF_FORK.`);
if (process.argv[2] === 'build') {
  console.log('Building the fork (the viewer and everything under it)…');
  run('npx', [...PNPM, '--filter', '"@embedpdf/viewer..."', 'build'], fork);
}

const changedFiles = run('git', ['diff', '--name-only', `${BASE}..HEAD`, '--', 'packages'], fork).split(/\r?\n/).filter(Boolean);
const dirs = new Set(ALWAYS);
for (const f of changedFiles) {
  let d = path.posix.dirname(f);
  while (d !== 'packages' && d !== '.' && !fs.existsSync(path.join(fork, d, 'package.json'))) d = path.posix.dirname(d);
  if (d === 'packages' || d === '.') continue;
  if (INSIDE_OTHERS.some((inside) => d === inside || d.startsWith(inside + '/'))) continue;
  dirs.add(d);
}
const PACKAGES = Object.fromEntries([...dirs].sort().map((d) => [JSON.parse(fs.readFileSync(path.join(fork, d, 'package.json'), 'utf8')).name, d]));

fs.mkdirSync(out, { recursive: true });
// The packed files there now: read first (one that comes out the same is kept as it is), then
// taken away, so that only this build's files remain.
const kept = new Map();
for (const f of fs.readdirSync(out)) {
  if (!f.endsWith('.tgz')) continue;
  kept.set(f, fs.readFileSync(path.join(out, f)));
  fs.rmSync(path.join(out, f));
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-epdf-'));
const made = {};
try {
  for (const [name, dir] of Object.entries(PACKAGES)) {
    const from = path.join(fork, dir);
    if (!fs.existsSync(path.join(from, 'dist')) && !fs.existsSync(path.join(from, 'workers'))) throw new Error(`embedpdf-fork: ${name} is not built in the fork. Run: node scripts/embedpdf-fork.mjs build`);
    // `pnpm pack` writes the package as the registry would get it (workspace:* becomes 3.5.0).
    const stage = path.join(work, name.replace(/[@/]/g, '_'));
    fs.mkdirSync(stage);
    run('npx', [...PNPM, 'pack', '--pack-destination', `"${stage}"`], from);
    const tgz = fs.readdirSync(stage).find((f) => f.endsWith('.tgz'));
    // Unpack, drop the source maps (two thirds of the size, of no use to the app), pack again.
    run('tar', ['-xzf', tgz], stage);
    let dropped = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.map')) {
          fs.rmSync(p);
          dropped++;
        }
      }
    };
    walk(path.join(stage, 'package'));
    // The file is named after what is in it (every file's path and bytes), so that a changed
    // package is a new name in package.json, which `npm install` then installs afresh; a
    // package built again with nothing changed keeps its name.
    const sum = crypto.createHash('sha256');
    const hashDir = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1))) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) hashDir(p);
        else sum.update(path.relative(stage, p).split(path.sep).join('/') + '|').update(fs.readFileSync(p));
      }
    };
    hashDir(path.join(stage, 'package'));
    const id = sum.digest('hex').slice(0, 10);
    const file = `${name.slice(1).replace('/', '-')}-3.5.0-lampnote.${id}.tgz`;
    // Packed again with nothing changed: the file already there is kept, byte for byte. (A new
    // pack of the same contents has other bytes, the times inside the archive, so the checksum in
    // package-lock.json would no longer match it. An npm with that file in its cache does not
    // notice; a clean machine, as GitHub's, stops with EINTEGRITY.)
    if (kept.has(file)) {
      fs.writeFileSync(path.join(out, file), kept.get(file));
    } else {
      run('tar', ['-czf', file, 'package'], stage);
      fs.copyFileSync(path.join(stage, file), path.join(out, file));
    }
    const size = fs.statSync(path.join(out, file)).size;
    made[name] = `file:vendor/embedpdf/${file}`;
    console.log(`${name.padEnd(30)} ${(size / 1048576).toFixed(1).padStart(5)} MB  (${dropped} source maps left out)  ${file}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

// What the fork changes, in full, for anyone to read (and to apply to a clean v3.5.0).
const patch = run('git', ['diff', `${BASE}..HEAD`, '--', 'packages'], fork);
fs.writeFileSync(path.join(out, 'lampnote.patch'), patch);
const log = run('git', ['log', '--reverse', '--format="%h %s"', `${BASE}..HEAD`], fork).trim();
fs.writeFileSync(path.join(out, 'CHANGES.txt'), `Lampnote's changes to EmbedPDF ${BASE} (Apache-2.0, Copyright 2026 CloudPDF LTD), newest last.\nThe whole difference is in lampnote.patch, beside this file.\n\n${log}\n`);
console.log(`\nThe fork's changes since ${BASE} (${(patch.length / 1024).toFixed(0)} KB, vendor/embedpdf/lampnote.patch):\n${log}`);

// package.json: each changed package comes from its file, for the app and for the packages
// that depend on it.
const pkgFile = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
pkg.overrides = Object.fromEntries(Object.entries(pkg.overrides ?? {}).filter(([name]) => !name.startsWith('@embedpdf/')));
for (const name of Object.keys(pkg.devDependencies)) if (name.startsWith('@embedpdf/') && /lampnote[.0-9a-f]*\.tgz$/.test(pkg.devDependencies[name]) && !made[name]) delete pkg.devDependencies[name];
for (const [name, spec] of Object.entries(made)) {
  // Named among the app's own dependencies (a file's path is read from here), and the same
  // choice forced on every package that depends on it ("$name": as the app has it).
  pkg.devDependencies[name] = spec;
  if (name !== '@embedpdf/viewer') pkg.overrides[name] = '$' + name;
}
pkg.devDependencies = Object.fromEntries(Object.entries(pkg.devDependencies).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
if (!Object.keys(pkg.overrides).length) delete pkg.overrides;
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
console.log('\npackage.json points at the packed files. Now: npm install');
