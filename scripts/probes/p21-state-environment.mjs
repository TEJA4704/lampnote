// Probe: what the other views keep across a restart, and how they behave on unusual computers
// and with unusual files: read-only files, names in other scripts, other text encodings, files
// that are not what their ending says.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('saved state and unusual computers, in the other views');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-state-'));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-state-data-'));
const W = (name, body) => { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), body); };
const csv = (n) => 'id,name,city\n' + Array.from({ length: n }, (_, i) => `${i},Name ${i},${['Pune', 'Leeds', 'Cork'][i % 3]}`).join('\n') + '\n';
const bigCsv = () => { const parts = ['id,name,note\n']; for (let i = 0; i < 520_000; i++) parts.push(`${i},Name ${i},"a note long enough to pass the line, row ${i}"\n`); return parts.join(''); };
const ODD = 'проба 试验 ünï cödé #1 & (2)';
W('small.md', '# Small\n');
W('notes.txt', '# A heading\n\nSome *words* here.\n');
W('years.csv', 'region,2019,2020\nNorth,5,7\nSouth,3,4\n');
W('t.csv', csv(400));
W('d.json', JSON.stringify({ a: 1, list: Array.from({ length: 200 }, (_, i) => ({ id: i })) }, null, 2) + '\n');
W('s.yaml', 'server:\n  host: example.org\n  port: 8080\n');
W('a.log', Array.from({ length: 300 }, (_, i) => `2026-12-02T09:00:${String(i % 60).padStart(2, '0')}Z INFO line ${i}`).join('\n') + '\n');
W('gone.csv', csv(5));
W('big.csv', bigCsv());
W('ro.csv', csv(20));
W('ro-big.csv', bigCsv());
W(`${ODD}/${ODD}.csv`, csv(30));
W(`${ODD}/большой.csv`, bigCsv());
W('utf16.csv', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('name,city\r\nZoë,Köln\r\nAnn,Pune\r\n', 'utf16le')]));
W('latin1.csv', Buffer.from('name,city\r\nZo\xeb,K\xf6ln\r\nAnn,Pune\r\n', 'latin1'));
W('binary.csv', Buffer.concat([Buffer.from('a,b\n1,2\n'), Buffer.from([0, 1, 2, 0, 255, 254, 0, 0, 7, 8]), Buffer.from('x,y\n')]));
W('picture.json', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1]));
W('Dockerfile', 'FROM node:22\nRUN npm ci\n');
W('LICENSE', 'MIT License\n\nCopyright (c) someone\n');
W('.gitignore', 'node_modules/\ndist/\n');
W('noext', '2026-12-02T09:00:00Z INFO one\n2026-12-02T09:00:01Z INFO two\n2026-12-02T09:00:02Z WARN three\n2026-12-02T09:00:03Z INFO four\n');
W('data.unknownending', '{"a": [1, 2, 3]}\n');
const big = fs.statSync(path.join(work, 'big.csv')).size;
console.log('big.csv', (big / 1048576).toFixed(1), 'MB');

const docsNow = (h) => h.page.evaluate(() => window.__lampnote.docs.map((d) => ({ t: d.title, kind: d.kind.id, mode: d.handle.mode, large: !!window.__lampnote.places.largeInfo(d), rich: !!document.querySelector('.editor-host.active') && d.host.classList.contains('show-rich') })));
const waitLarge = async (h) => { for (let i = 0; i < 200; i++) { if (await h.page.evaluate(() => window.__lampnote.places.largeInfo(window.__lampnote.active())?.done)) return true; await wait(150); } return false; };
let h = await launch({ work, userData, open: 'small.md', scale: 1.25, settings: { autosave: false }, keep: true });
let t = rich(h);
try {
  // ---------------- first run: choices are made
  await h.open('notes.txt');
  await h.page.evaluate(() => window.__lampnote.places.showAs(window.__lampnote.active(), 'markdown'));
  await wait(400);
  r.note('notes.txt is shown as Markdown when asked', (await h.page.evaluate(() => window.__lampnote.active().kind.id)) === 'markdown');
  await t.open('years.csv', '.tv');
  r.note('years.csv: a header made of years is taken for data at first (a guess)', /^3 rows/.test(await t.status()), await t.status());
  await t.click(await t.center('.tv-corner', null));
  r.note('…the corner offers to say what the first row is', (await t.menuLabels()).some((x) => /first row holds the column names/.test(x)), await t.menuLabels());
  await t.menu('The first row holds the column names');
  await wait(400);
  r.note('…and saying so makes it the header', /^2 rows/.test(await t.status()) && (await t.header()).join() === 'region,2019,2020', `${await t.status()} · ${await t.header()}`);
  r.note('…without touching the file', fs.readFileSync(path.join(work, 'years.csv'), 'utf8') === 'region,2019,2020\nNorth,5,7\nSouth,3,4\n');
  await t.open('t.csv', '.tv');
  await t.click(await t.cell('Name 3'));
  await t.key('PageDown', 9);
  await t.key('Control+F2');
  await wait(2600); // a place stayed at for two seconds joins the trail
  const tablePlace = await t.L(() => Number([...document.querySelectorAll('.editor-host.active .tv-row')].filter((x) => !x.hidden)[1].dataset.at));
  await t.open('d.json', '.tree');
  await t.open('s.yaml', '.sheet');
  await t.open('a.log', '.lv');
  await t.open('gone.csv', '.tv');
  await t.open('big.csv', '.tv');
  r.note('big.csv opens as a very large file', (await waitLarge(h)) && (await docsNow(h)).find((d) => d.t === 'big.csv')?.large === true, (await docsNow(h)).find((d) => d.t === 'big.csv'));
  await h.open('t.csv');
  await wait(600);
  await h.close();
  fs.rmSync(path.join(work, 'gone.csv'));

  // ---------------- second run: everything is as it was left
  h = await launch({ work, userData, scale: 1.25, keep: true });
  t = rich(h);
  await wait(2500);
  let list = await docsNow(h);
  const by = (name) => list.find((d) => d.t === name);
  r.note('after a restart the tabs are back', ['notes.txt', 'years.csv', 't.csv', 'd.json', 's.yaml', 'a.log', 'big.csv'].every((n) => !!by(n)), list.map((d) => d.t));
  r.note('…the file that was deleted meanwhile is left out without an error', !by('gone.csv') && h.errors.length === 0, h.errors.slice(0, 2));
  r.note('…notes.txt is still shown as Markdown', by('notes.txt')?.kind === 'markdown', by('notes.txt'));
  r.note('…big.csv is a very large file again', by('big.csv')?.large === true, by('big.csv'));
  await t.open('years.csv', '.tv');
  r.note('…years.csv still has its header as the person said', /^2 rows/.test(await t.status()), await t.status());
  await t.open('t.csv', '.tv');
  await wait(900);
  const back = await t.L(() => Number([...document.querySelectorAll('.editor-host.active .tv-row')].filter((x) => !x.hidden)[1].dataset.at));
  r.note('…t.csv opens where it was left', Math.abs(back - tablePlace) <= 8 && tablePlace > 50, { was: tablePlace, now: back });
  r.note('…and its pin is still there', (await h.page.evaluate(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.length)) === 1);
  await h.close();

  // ---------------- third run: the private stores are damaged
  for (const [name, body] of [['kinds', '[1, 2'], ['tables', '"just text"'], ['places', '{"a": 5, "b": [null]}'], ['recovery-large', '{"not": "a list"}'], ['positions', 'null']]) fs.writeFileSync(path.join(userData, 'store', name + '.json'), body);
  h = await launch({ work, userData, scale: 1.25, keep: true });
  t = rich(h);
  await wait(2500);
  list = await docsNow(h);
  r.note('with damaged private stores the app still starts, with its tabs', list.length >= 6 && h.errors.length === 0, { tabs: list.length, errors: h.errors.slice(0, 2) });
  await t.open('years.csv', '.tv');
  r.note('…a table opens (its remembered choices are simply gone)', /rows/.test(await t.status()), await t.status());
  await t.open('t.csv', '.tv');
  await t.click(await t.cell('Name 3'));
  await t.key('Control+F2');
  await wait(600);
  r.note('…and new choices can be made and kept', (await h.page.evaluate(() => window.__lampnote.places.placesOf(window.__lampnote.active()).pins.length)) === 1);

  // ---------------- read-only files
  fs.chmodSync(path.join(work, 'ro.csv'), 0o444);
  fs.chmodSync(path.join(work, 'ro-big.csv'), 0o444);
  await t.open('ro.csv', '.tv');
  await t.dbl(await t.cell('Name 2'));
  await t.type('Changed');
  await t.key('Enter');
  await t.clearToasts();
  await t.key('Control+s');
  await wait(900);
  r.note('a read-only table: saving says the file is read-only, in plain words', (await t.toasts()).some((x) => /read-only/.test(x)), await t.toasts());
  r.note('…the change is still on screen, and the file is as it was', !!(await t.cell('Changed')) && fs.readFileSync(path.join(work, 'ro.csv'), 'utf8') === csv(20));
  await t.open('ro-big.csv', '.tv');
  await waitLarge(h);
  await t.dbl(await t.cell('Name 2'));
  await t.type('Changed');
  await t.key('Enter');
  await t.clearToasts();
  await t.key('Control+s');
  await wait(2500);
  const roToasts = await t.toasts();
  r.note('a read-only very large table: saving says why it could not', roToasts.some((x) => /read-only|not allow|Could not save/i.test(x)), roToasts);
  r.note('…no temporary file is left, the file is as it was, and the change still waits', fs.readdirSync(work).filter((f) => f.includes('lampnote-tmp')).length === 0 && fs.statSync(path.join(work, 'ro-big.csv')).size === big && (await h.page.evaluate(() => window.__lampnote.places.largeEdits(window.__lampnote.active()))) === 1, fs.readdirSync(work).filter((f) => f.includes('tmp')));
  fs.chmodSync(path.join(work, 'ro.csv'), 0o666);
  fs.chmodSync(path.join(work, 'ro-big.csv'), 0o666);

  // ---------------- names in other scripts, with spaces and signs
  await t.open(`${ODD}/${ODD}.csv`, '.tv');
  await t.dbl(await t.cell('Name 2'));
  await t.type('Сохранено');
  await t.key('Enter');
  r.note('a table in a folder and under a name in other scripts saves', (await t.saved(`${ODD}/${ODD}.csv`)).includes(Buffer.from('2,Сохранено,Cork', 'utf8').toString('latin1')));
  await t.open(`${ODD}/большой.csv`, '.tv');
  r.note('a very large table under such a name opens', (await waitLarge(h)) && /520,000 rows/.test(await t.status()), await t.status());
  await t.dbl(await t.cell('Name 2'));
  await t.type('Сохранено');
  await t.key('Enter');
  await t.key('Control+s');
  for (let i = 0; i < 80; i++) { await wait(250); if ((await h.page.evaluate(() => window.__lampnote.places.largeEdits(window.__lampnote.active()))) === 0) break; }
  const head = fs.readFileSync(path.join(work, ODD, 'большой.csv')).subarray(0, 400).toString('utf8');
  r.note('…and saves its one changed cell', head.includes('2,Сохранено,"a note long enough') && fs.statSync(path.join(work, ODD, 'большой.csv')).size === big + Buffer.byteLength('Сохранено') - 'Name 2'.length, head.slice(0, 160));

  // ---------------- other text encodings
  await t.open('utf16.csv', '.tv');
  r.note('a UTF-16 table (Excel’s "Unicode text") reads right', !!(await t.cell('Zoë')) && !!(await t.cell('Köln')), await t.grid());
  await t.dbl(await t.cell('Pune'));
  await t.type('Goa');
  await t.key('Enter');
  const u16 = fs.readFileSync(path.join(work, 'utf16.csv'));
  await h.run('file.save');
  await wait(600);
  const u16b = fs.readFileSync(path.join(work, 'utf16.csv'));
  r.note('…and is saved as UTF-16 again, only the cell changed', u16b[0] === 0xff && u16b[1] === 0xfe && u16b.subarray(2).toString('utf16le') === 'name,city\r\nZoë,Köln\r\nAnn,Goa\r\n', { before: u16.length, after: u16b.length, text: u16b.subarray(2).toString('utf16le') });
  await t.open('latin1.csv', '.tv');
  await t.dbl(await t.cell('Pune'));
  await t.type('Goa');
  await t.key('Enter');
  await h.run('file.save');
  await wait(600);
  const l1 = fs.readFileSync(path.join(work, 'latin1.csv'));
  r.note('an old one-byte table: a plain change is saved and its other bytes are kept', l1.toString('latin1') === 'name,city\r\nZo\xeb,K\xf6ln\r\nAnn,Goa\r\n', l1.toString('latin1'));

  // ---------------- files that are not what their ending says
  for (const name of ['binary.csv', 'picture.json']) {
    await t.clearToasts();
    const before = (await docsNow(h)).length;
    await h.page.evaluate((f) => window.__lampnote.openFile(f).catch(() => null), h.file(name));
    await wait(900);
    const opened = (await docsNow(h)).find((d) => d.t === name);
    r.note(`${name} (not text at all) is not shown as a table or a tree but as plain text, byte for byte; a message says so`, opened?.kind === 'text' && !opened.rich && (await t.toasts()).some((x) => /shown as plain text, byte for byte/.test(x)), { opened, toasts: await t.toasts(), tabs: [before, (await docsNow(h)).length] });
    const bytes = fs.readFileSync(path.join(work, name));
    await h.page.evaluate(() => { const v = window.__lampnote.active().view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'x' } }); });
    await h.run('file.save');
    await wait(600);
    const after = fs.readFileSync(path.join(work, name));
    r.note('…and saving it after a change keeps every one of its bytes', after.length === bytes.length + 1 && Buffer.compare(after.subarray(0, bytes.length), bytes) === 0, { before: bytes.length, after: after.length });
  }
  for (const [name, kind] of [['Dockerfile', 'code'], ['LICENSE', 'text'], ['.gitignore', 'code'], ['noext', 'log'], ['data.unknownending', 'json']]) {
    await h.open(name);
    await wait(500);
    const d = (await docsNow(h)).find((x) => x.t === name);
    r.note(`${name} opens as ${kind}`, !!d && (d.kind === kind || (kind === 'code' && (d.kind === 'text' || d.kind === 'settings'))), d);
  }

  // A save that could not be made is written to the console as well as said to the person: expected here.
  const other = h.errors.filter((e) => !/^Could not save ro(-big)?\.csv/.test(e));
  r.note('no errors in the page (beyond the two saves that were meant to fail)', other.length === 0, other.slice(0, 3));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 600));
} finally {
  await Promise.race([h.page.evaluate(() => window.__lampnote.docs.forEach((d) => (d.dirty = false))).catch(() => {}), wait(3000)]);
  const kill = setTimeout(() => process.exit(r.done() ? 1 : 0), 20000);
  await h.close();
  clearTimeout(kill);
  for (const f of ['ro.csv', 'ro-big.csv']) try { fs.chmodSync(path.join(work, f), 0o666); } catch { /* gone */ }
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
}
process.exit(r.done() ? 1 : 0);
