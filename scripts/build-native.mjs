// Builds the large-file core (Rust, in native/) and puts it where the app loads it:
// native/lampnote-native.node. Run by `npm run native`, and by `npm run build` and `npm run dist`.
//
// Needs Rust (https://rustup.rs). Set LAMPNOTE_SKIP_NATIVE=1 to build the app without it: everything
// works except opening very large files, which then says plainly that it is not available.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'native', 'lampnote-native.node');

if (process.env.LAMPNOTE_SKIP_NATIVE === '1') {
  console.log('large-file core: skipped (LAMPNOTE_SKIP_NATIVE=1)');
  process.exit(0);
}
const cargo = spawnSync('cargo', ['--version'], { encoding: 'utf8' });
if (cargo.status !== 0) {
  console.error('large-file core: Rust (cargo) was not found. Install it from https://rustup.rs, or set LAMPNOTE_SKIP_NATIVE=1 to build without it.');
  process.exit(1);
}
execFileSync('cargo', ['build', '--release', '--manifest-path', path.join(root, 'native', 'Cargo.toml')], { stdio: 'inherit' });
const built = { win32: 'lampnote_native.dll', darwin: 'liblampnote_native.dylib', linux: 'liblampnote_native.so' }[process.platform];
fs.copyFileSync(path.join(root, 'native', 'target', 'release', built), out);
console.log(`large-file core: ${path.relative(root, out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
