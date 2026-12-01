// Probe: a drag that starts in a paragraph and ends inside a table, and the other way round.
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('dragging into and out of a table');
const doc = '# T\n\nSecond paragraph, plain.\n\n| Name | Value |\n| --- | --- |\n| left | right |\n| down | under |\n\nAfter the table.\n';
const h = await launch({ files: { 't.md': doc }, open: 't.md', scale: 1.25, settings: { textWidth: 'full' } });
const cellAt = (word) => h.page.evaluate((word) => { const td = [...document.querySelectorAll('.cm-table-wrap td, .cm-table-wrap th')].find((c) => c.textContent.trim() === word); const q = td.getBoundingClientRect(); return { x: q.left + 30, y: q.top + q.height / 2 }; }, word);
const tableFrom = doc.indexOf('| Name');
const tableTo = doc.indexOf('\n\nAfter');
try {
  for (const mode of ['live', 'read']) {
    await h.run('view.mode', mode);
    await wait(500);
    const name = mode === 'live' ? 'writing view' : 'reading view';
    // from the paragraph into each row
    for (const word of ['Name', 'left', 'under']) {
      await h.caret(0);
      await wait(350);
      const a = await h.placeOf('Second paragraph');
      const b = await cellAt(word);
      await h.drag(a, b);
      const s = await h.sel();
      r.note(`${name}: drag from the paragraph into the cell "${word}" selects from the paragraph into the table`, s.from === a.pos && s.to >= tableFrom && s.to <= tableTo, { got: [s.from, s.to], table: [tableFrom, tableTo] });
    }
    // from below, upward into the table
    await h.caret(0);
    await wait(350);
    const c = await h.placeOf('After the table', true);
    const d = await cellAt('left');
    await h.drag(c, d);
    const s2 = await h.sel();
    r.note(`${name}: drag from the line below up into the table selects from inside the table to that line`, s2.to === c.pos && s2.from >= tableFrom && s2.from <= tableTo, { got: [s2.from, s2.to], table: [tableFrom, tableTo] });
    // right across it
    await h.caret(0);
    await wait(350);
    const e = await h.placeOf('Second paragraph');
    const f = await h.placeOf('After the', true);
    await h.drag(e, f);
    const s3 = await h.sel();
    r.note(`${name}: drag from above the table to below it selects everything between`, s3.from === e.pos && s3.to === f.pos, [s3.from, s3.to]);
    await h.shot(`p1b-${mode}`);
  }
  await h.run('view.mode', 'live');
  r.note('nothing changed in the document', (await h.text()) === doc);
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 300));
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
