// Runs every probe, one after another, and prints one line for each.
//   npm run test:probes            all of them (about 30 minutes)
//   npm run test:probes -- p3 p7   only the probes whose file name starts with p3 or p7
//
// The probes drive the real app with a real mouse and real keys, and several of them use the
// clipboard, so they must not run side by side. While they run, keep the mouse away from the
// app windows that open: a real mouse move over one ends the drag a probe is making. (Drags
// notice this and repeat themselves, see scripts/lib/launch.mjs, but clicks cannot.)

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2);
const files = fs
  .readdirSync(dir)
  .filter((f) => /^p\d+[a-z]?-.*\.mjs$/.test(f))
  .filter((f) => !only.length || only.some((o) => f.startsWith(o)))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

let ok = 0;
let bad = 0;
const failed = [];
for (const f of files) {
  const t0 = Date.now();
  const run = spawnSync(process.execPath, [path.join(dir, f)], { encoding: 'utf8', timeout: 9 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  const out = (run.stdout ?? '') + (run.stderr ?? '');
  const m = /^(.+): (\d+) ok, (\d+) bad$/m.exec(out);
  const secs = Math.round((Date.now() - t0) / 1000);
  if (!m) {
    bad++;
    failed.push(`${f}: did not finish (${run.error?.message ?? 'no summary line'}; exit ${run.status ?? run.signal ?? '?'})`);
    console.log(`??    ${f.padEnd(28)} did not finish after ${secs} s`);
    // What it printed up to there, kept too: the last step it reached says where it stopped.
    const keep = path.join(dir, '..', 'out', `${f.replace(/\.mjs$/, '')}-unfinished-${Date.now()}.log`);
    fs.mkdirSync(path.dirname(keep), { recursive: true });
    fs.writeFileSync(keep, out || '(nothing printed)');
    failed.push(`${f}: what it printed in ${path.relative(path.join(dir, '..', '..'), keep)}`);
    continue;
  }
  ok += +m[2];
  bad += +m[3];
  console.log(`${+m[3] ? 'BAD ' : 'ok  '}  ${f.padEnd(28)} ${m[2].padStart(3)} ok, ${m[3]} bad   ${m[1]} (${secs} s)`);
  if (+m[3]) {
    for (const line of out.split('\n').filter((l) => l.startsWith('BAD '))) failed.push(`${f}: ${line.slice(4).trim().slice(0, 200)}`);
    // The whole output of a probe that failed, kept: one that fails only now and then must explain itself.
    const keep = path.join(dir, '..', 'out', `${f.replace(/\.mjs$/, '')}-failed-${Date.now()}.log`);
    fs.mkdirSync(path.dirname(keep), { recursive: true });
    fs.writeFileSync(keep, out);
    failed.push(`${f}: whole output in ${path.relative(path.join(dir, '..', '..'), keep)}`);
  }
}
console.log(`\n${ok} probe checks passed, ${bad} failed, in ${files.length} probes.`);
for (const line of failed) console.log('  ' + line);
process.exit(bad ? 1 : 0);
