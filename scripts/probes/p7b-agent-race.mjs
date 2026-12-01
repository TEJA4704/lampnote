// Probe: another program (an AI coding tool, a sync tool) writes the file while it is being typed in.
// Two things must hold every time: no typed letter is lost, and the other program's change is not lost either.
import fs from 'node:fs';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('typing while another program writes the file');
const base = '# Race\n\nLine A.\n\nLine B.\n\nLine C.\n\nLine D.\n';
const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`race${i}.md`, base]));
const h = await launch({ files, open: 'race0.md', scale: 1.25, settings: { autosave: true, autosaveDelay: 400 } });
const disk = (n) => fs.readFileSync(h.file(n), 'utf8');
const typed = 'MINE-0123456789-ABCDEFGHIJ-KLMNOPQRST-UVWXYZ ';
try {
  // --- the other program rewrites its own line again and again while I type ---
  for (let run = 0; run < 5; run++) {
    const name = `race${run}.md`;
    await h.open(name);
    await h.caret('Line A.');
    let stop = false;
    let writes = 0;
    const gap = [60, 110, 180, 250, 35][run];
    const writer = (async () => {
      while (!stop) {
        await wait(gap);
        try {
          const cur = fs.readFileSync(h.file(name), 'utf8');
          writes++;
          fs.writeFileSync(h.file(name), cur.replace(/Line D\.( \(agent \d+\))?/, `Line D. (agent ${writes})`));
        } catch {}
      }
    })();
    await h.page.keyboard.type(typed, { delay: [45, 25, 60, 15, 35][run] });
    stop = true;
    await writer;
    await wait(2200);
    const final = await h.text();
    const st = await h.page.evaluate(() => { const d = window.__lampnote.active(); return { dirty: d.dirty, conflict: d.conflict != null }; });
    const lineA = final.split('\n')[2];
    r.note(`run ${run + 1}: the file was rewritten ${writes} times (every ${gap} ms) while I typed; every typed letter is there, in order`, lineA === typed + 'Line A.', JSON.stringify(lineA));
    r.note(`run ${run + 1}: the other program's last change is there too (or a clash is shown)`, st.conflict || final.includes(`Line D. (agent ${writes})`), { st, lineD: final.split('\n')[8], writes });
    if (!st.conflict) r.note(`run ${run + 1}: the file on disk equals the screen`, disk(name) === final && !st.dirty, { dirty: st.dirty });
  }

  // --- one single write by the other program, placed just before the autosave fires ---
  for (const [i, before] of [[5, 320], [6, 150], [7, 60], [8, 20], [9, 5], [10, 0]]) {
    const name = `race${i}.md`;
    await h.open(name);
    await h.caret('Line A.');
    await h.page.keyboard.type('mine ', { delay: 20 });
    // autosave fires 400 ms after the last key; the other program writes "before" ms ahead of that
    await wait(Math.max(0, 400 - before - 12));
    const cur = fs.readFileSync(h.file(name), 'utf8');
    fs.writeFileSync(h.file(name), cur.replace('Line D.', 'Line D, changed by the other program.'));
    await wait(2300);
    const final = await h.text();
    const st = await h.page.evaluate(() => { const d = window.__lampnote.active(); return { dirty: d.dirty, conflict: d.conflict != null }; });
    const both = final.includes('mine Line A.') && final.includes('Line D, changed by the other program.');
    r.note(`one outside write about ${before} ms before the autosave: both my text and its change survive`, (both && disk(name) === final) || st.conflict, { screenHasBoth: both, diskHasTheirs: disk(name).includes('changed by the other program'), diskHasMine: disk(name).includes('mine Line A.'), st });
  }
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
