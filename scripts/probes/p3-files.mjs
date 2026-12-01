// Family 3 (common): files and data safety.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { launch, report, wait, fwd } from '../lib/launch.mjs';
const r = report('files and data safety');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGP4z8Dwn4GBgYEBAAkEAQEAnWvzAAAAAElFTkSuQmCC', 'base64');
const odd = 'తెలుగు ఫోల్డర్/100% done #1 & more';
const oddFile = `${odd}/నోట్స్ 🙂 (final).md`;
const oddDoc = '# Odd place\n\n![one](pic one.png)\n\n![two](<pic one.png>)\n\n![three](pic%20one.png)\n\n[other note](<other note.md>)\n\nText.\n';
const plain = '# Plain\n\nLine one.\n\nLine two.\n\nLine three.\n';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p3-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-p3-work-'));
const files = {
  [oddFile]: oddDoc,
  [`${odd}/pic one.png`]: png,
  [`${odd}/other note.md`]: '# Other\n',
  'plain.md': plain,
  'readonly.md': plain,
  'gone.md': plain,
  'merge.md': plain,
  'clash.md': plain,
  'locked.md': plain,
  'lost-folder/inside.md': plain,
  'binary.md': Buffer.from([0x23, 0x20, 0x41, 0x00, 0x01, 0x02, 0xff, 0xfe, 0x0a, 0x42, 0x0a]),
};
let h = await launch({ files, open: oddFile, scale: 1.25, userData, work, settings: { autosave: false } });
const key = (k) => h.page.keyboard.press(k);
const disk = (name) => fs.readFileSync(path.join(work, name), 'utf8');
const toasts = () => h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const state = () => h.page.evaluate(() => { const d = window.__lampnote.active(); return d && { title: d.title, dirty: d.dirty, conflict: d.conflict !== null && d.conflict !== undefined, deleted: !!d.deletedOnDisk }; });
const typeAt = async (where, text) => { await h.caret(where); await h.page.keyboard.type(text, { delay: 10 }); await wait(250); };
try {
  // --- a folder and file name with Telugu, spaces, %, #, & and an emoji ---
  r.note('a file with Telugu, %, #, & and an emoji in its path opens', (await state())?.title === 'నోట్స్ 🙂 (final).md' && (await h.text()) === oddDoc, await state());
  await wait(900);
  const pics = await h.page.evaluate(() => [...document.querySelectorAll('.cm-content .cm-image img')].map((i) => ({ ok: i.complete && i.naturalWidth > 0, alt: i.alt })));
  // "![one](pic one.png)" with a bare space is not a picture by the Markdown rules, so two pictures are expected.
  r.note('pictures beside it are shown (the <name> form and the %20 form)', pics.length === 2 && pics.every((p) => p.ok), pics);
  await typeAt('Text.', 'More ');
  await key('Control+s');
  await wait(700);
  r.note('saving there writes exactly the edited text', disk(oddFile) === oddDoc.replace('Text.', 'More Text.') && !(await state()).dirty);
  const litter = fs.readdirSync(path.join(work, odd)).filter((f) => !['నోట్స్ 🙂 (final).md', 'pic one.png', 'other note.md'].includes(f));
  r.note('no temporary files are left in the folder', litter.length === 0, litter);
  // link to another note with a space in its name
  await h.app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openExternal = async (u) => { globalThis.__opened.push(u); }; shell.openPath = async (u) => { globalThis.__opened.push('path:' + u); return ''; }; });
  const lk = await h.placeOf('other note');
  await h.page.keyboard.down('Control');
  await h.page.mouse.click(lk.x + 6, lk.y);
  await h.page.keyboard.up('Control');
  await wait(900);
  r.note('Ctrl+click on a link to another note in that folder opens the note in the app', (await state())?.title === 'other note.md', { state: await state(), outside: await h.app.evaluate(() => globalThis.__opened) });

  // --- the same file opened twice ---
  await h.open('plain.md');
  await h.open('plain.md');
  await h.page.evaluate((f) => window.__lampnote.openFile(f.replace(/\//g, '\\')), h.file('plain.md'));
  await h.page.evaluate((f) => window.__lampnote.openFile(f.toUpperCase()), h.file('plain.md'));
  await wait(500);
  const count = await h.page.evaluate(() => window.__lampnote.docs.filter((d) => d.title.toLowerCase() === 'plain.md').length);
  r.note('the same file opened four ways (twice, with backslashes, in capitals) is one tab', count === 1, count);

  // --- a read-only file ---
  await h.open('readonly.md');
  fs.chmodSync(path.join(work, 'readonly.md'), 0o444);
  await typeAt('Line one.', 'EDIT ');
  await key('Control+s');
  await wait(900);
  let t = await toasts();
  let s = await state();
  r.note('saving a read-only file says so within a second, in plain words', t.some((x) => /read-only/i.test(x)) && !t.some((x) => /EPERM|remote method|Error:/.test(x)), t);
  r.note('…and the document stays marked as not saved, the file untouched', s.dirty && disk('readonly.md') === plain, s);
  fs.chmodSync(path.join(work, 'readonly.md'), 0o666);
  await key('Control+s');
  await wait(800);
  r.note('once the file is writable again, saving works', disk('readonly.md') === plain.replace('Line one.', 'EDIT Line one.') && !(await state()).dirty);

  // --- deleted by another program while open ---
  await h.open('gone.md');
  fs.unlinkSync(path.join(work, 'gone.md'));
  await wait(1500);
  s = await state();
  t = await toasts();
  r.note('a file deleted outside stays open and the app says so', s.title === 'gone.md' && t.some((x) => /deleted or moved/.test(x)), { s, t });
  await key('Control+s');
  await wait(800);
  r.note('saving brings the file back', fs.existsSync(path.join(work, 'gone.md')) && disk('gone.md') === plain);

  // --- changed outside while I have unsaved edits: different lines ---
  await h.open('merge.md');
  await typeAt('Line one.', 'MINE ');
  fs.writeFileSync(path.join(work, 'merge.md'), plain.replace('Line three.', 'Line three, THEIRS.'));
  await wait(1200);
  const merged = await h.text();
  r.note('an outside change on another line is merged with my unsaved edit', merged.includes('MINE Line one.') && merged.includes('Line three, THEIRS.'), merged.split('\n').filter((l) => l).slice(1));
  // --- same line: a real clash ---
  await h.open('clash.md');
  await typeAt('Line two.', 'MINE ');
  fs.writeFileSync(path.join(work, 'clash.md'), plain.replace('Line two.', 'THEIRS Line two.'));
  await wait(1200);
  s = await state();
  r.note('an outside change on the same line is shown as a clash, nothing is thrown away', s.conflict && (await h.text()).includes('MINE Line two.') && disk('clash.md').includes('THEIRS Line two.'), s);
  await key('Control+s');
  await wait(700);
  t = await toasts();
  r.note('saving during a clash does not overwrite the other version', disk('clash.md').includes('THEIRS Line two.') && !disk('clash.md').includes('MINE'), t);
  const bar = await h.page.evaluate(() => [...document.querySelectorAll('.conflict-bar button, .doc-bar button, .banner button')].map((b) => b.textContent.trim()));
  r.note('the clash bar offers both choices (info)', null, bar);

  // --- a file another program holds locked ---
  await h.open('locked.md');
  await typeAt('Line one.', 'EDIT ');
  const lockPath = path.join(work, 'locked.md');
  const locker = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${lockPath.replace(/'/g, "''")}','Open','ReadWrite','None'); Write-Output locked; Start-Sleep -Seconds 7; $f.Close()`]);
  await new Promise((res) => { locker.stdout.on('data', (d) => String(d).includes('locked') && res()); setTimeout(res, 6000); });
  await key('Control+s');
  await wait(1500);
  t = await toasts();
  s = await state();
  r.note('saving a file that another program has locked says so in plain words and keeps my text', s.dirty && (await h.text()).includes('EDIT Line one.') && t.some((x) => /another program is using/i.test(x)) && !t.some((x) => /EBUSY|remote method/.test(x)), { t, s });
  await new Promise((res) => locker.on('exit', res));
  await wait(300);
  const leftover = fs.readdirSync(work).filter((f) => /tmp|~|\.swp/i.test(f));
  r.note('…and leaves no temporary file behind', leftover.length === 0, leftover);
  await key('Control+s');
  await wait(900);
  r.note('after the lock is gone, saving works', disk('locked.md') === plain.replace('Line one.', 'EDIT Line one.'), (await toasts()).slice(-1));

  // --- the folder itself is deleted ---
  await h.open('lost-folder/inside.md');
  fs.rmSync(path.join(work, 'lost-folder'), { recursive: true, force: true });
  await wait(1500);
  await typeAt('Line one.', 'KEPT ');
  await key('Control+s');
  await wait(900);
  const back = fs.existsSync(path.join(work, 'lost-folder', 'inside.md'));
  t = await toasts();
  r.note('when the whole folder was deleted, saving either brings the file back or says why not', back ? disk('lost-folder/inside.md').includes('KEPT Line one.') : t.some((x) => /could not save/i.test(x)) && (await state()).dirty, { back, t: t.slice(-2) });

  // --- a file that is not text ---
  await h.open('binary.md');
  await wait(400);
  s = await state();
  const fid = await h.page.evaluate((f) => window.__lampnote.fidelityCheck([f]), h.file('binary.md')).catch((e) => String(e));
  r.note('a file with stray bytes in it opens and would be saved back byte for byte', s.title === 'binary.md' && fid?.checked === 1 && fid?.failed?.length === 0, { s, fid });
  const pngOpen = await h.page.evaluate((f) => window.__lampnote.openFile(f).then((d) => (d ? d.title : null), (e) => 'error: ' + e.message), h.file(`${odd}/pic one.png`));
  await wait(400);
  r.note('asking to open a picture as a document does not break anything (info)', null, { pngOpen, now: (await state())?.title, toasts: (await toasts()).slice(-1) });

  // --- a very long path ---
  const deep = path.join(work, ...Array.from({ length: 9 }, (_, i) => `a rather long folder name number ${i} here`));
  let longOk = true;
  try {
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, 'deep note.md'), plain);
  } catch (e) {
    longOk = false;
    r.note('a path longer than 260 letters could not be made on this computer (skipped)', null, String(e.message).slice(0, 80));
  }
  if (longOk) {
    await h.open(path.join(deep, 'deep note.md'));
    await wait(300);
    s = await state();
    await typeAt('Line one.', 'DEEP ');
    await key('Control+s');
    await wait(900);
    r.note(`a path of ${path.join(deep, 'deep note.md').length} letters opens and saves`, s?.title === 'deep note.md' && fs.readFileSync(path.join(deep, 'deep note.md'), 'utf8').includes('DEEP Line one.'), { s, t: (await toasts()).slice(-1) });
  }

  // --- closing a document that is not saved ---
  await h.run('file.new');
  await wait(400);
  await h.page.keyboard.type('Unsaved thoughts that must not vanish.', { delay: 5 });
  await wait(300);
  const before = await h.page.evaluate(() => window.__lampnote.docs.length);
  await key('Control+w');
  await wait(600);
  const dialog = await h.page.evaluate(() => { const d = document.querySelector('.dialog, .modal, .overlay'); return d ? { text: d.textContent.slice(0, 160), buttons: [...d.querySelectorAll('button')].map((b) => b.textContent.trim()) } : null; });
  const native = await h.asked();
  r.note('closing an unsaved document asks first', !!dialog || native.length > 0, { dialog, native });
  if (dialog) {
    await key('Escape');
    await wait(400);
    r.note('Escape on that question keeps the document open', (await h.page.evaluate(() => window.__lampnote.docs.length)) === before && (await h.text()).includes('Unsaved thoughts'));
  }

  // --- the app is killed with unsaved text (a crash, a power cut) ---
  await wait(3200); // the safety copy is written a few seconds after typing stops
  // The whole process tree is ended, as a power cut or "End task" does. (Ending only the main process
  // leaves the test tool's helpers running, and they keep the settings folder locked.)
  try { execFileSync('taskkill', ['/PID', String(h.app.process().pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  await wait(2500);
  h = await launch({ scale: 1.25, userData, work, open: 'plain.md' });
  await wait(600);
  t = await h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent));
  r.note('after a crash the app offers to restore the unsaved text', t.some((x) => /not saved last time/.test(x)), t);
  await wait(9000);
  const stillThere = await h.page.evaluate(() => [...document.querySelectorAll('.toast')].some((x) => /not saved last time/.test(x.textContent)));
  r.note('the offer is still on screen ten seconds later (it must not vanish by itself)', stillThere);
  // typing elsewhere must not throw the safety copy away
  await h.caret('Line one.');
  await h.page.keyboard.type('later edit ');
  await wait(3500);
  const store = await h.page.evaluate(() => window.__lampnote.backend.storeGet('recovery'));
  r.note('working on another document keeps the safety copy', Array.isArray(store) && store.some((x) => String(x.text).includes('Unsaved thoughts')), store?.map?.((x) => [x.title, String(x.text).slice(0, 24)]));
  const restore = await h.page.evaluate(() => { const b = [...document.querySelectorAll('.toast button')].find((x) => x.textContent.trim() === 'Restore'); if (!b) return false; b.click(); return true; });
  await wait(900);
  const texts = await h.page.evaluate(() => window.__lampnote.docs.map((d) => d.view.state.doc.toString().slice(0, 40)));
  r.note('Restore brings the text back', restore && texts.some((x) => x.includes('Unsaved thoughts that must not vanish.')), { restore, texts });
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
  try { fs.chmodSync(path.join(work, 'readonly.md'), 0o666); } catch {}
  try {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  } catch {}
}
r.done();
process.exit(0);
