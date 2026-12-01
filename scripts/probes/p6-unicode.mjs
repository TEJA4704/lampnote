// Family 6 (rare): unusual characters. Emoji made of several parts, right-to-left text, accents built from
// two characters, invisible characters, odd line breaks. (Typing Indian scripts with an input method is
// left out here on purpose; what is checked is that such text, once in a file, is kept and edited safely.)
import fs from 'node:fs';
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('unusual characters');
const family = '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}'; // one family emoji: 7 code points, 11 UTF-16 units
const flag = '\u{1F1EE}\u{1F1F3}';
const thumb = '\u{1F44D}\u{1F3FD}';
const eNFD = 'é'; // é written as e + accent
const lines = [
  '# Odd ' + family + ' title ' + flag,
  '',
  `Start ${family} middle ${thumb} end.`,
  '',
  `Cafe${'́'} and café are two spellings; math \u{1D49C}\u{1D4B7}; old script \u{10330}.`,
  '',
  'English then שלום עולם then English, and مرحبا بالعالم too.',
  '',
  'తెలుగు వచనం, हिन्दी पाठ, 日本語のテキスト, 한국어 텍스트.',
  '',
  'Invisible: zero​width, no break, word⁠joiner, soft­hyphen, mark‎here.',
  '',
  'Line separator here still the same line and still. Form\ffeed, vertical\vtab.',
  '',
  'Tabs:\tone\t\ttwo\t',
  '',
  `| ${family} | שלום |`,
  '| --- | --- |',
  `| ${thumb} ok | caf${eNFD} |`,
  '',
  '- item ' + flag,
  '- ' + eNFD + 'cole',
  '',
  '```',
  'code ' + family + ' ​ ',
  '```',
  '',
  'Last ' + '\u{1F600}'.repeat(60),
  '',
];
const doc = lines.join('\n');
const bytes = Buffer.from(doc, 'utf8');
// A file with bytes that are not valid UTF-8 in the middle of otherwise fine text.
const broken = Buffer.concat([Buffer.from('# Broken\n\nGood text é ', 'utf8'), Buffer.from([0xc3, 0x28, 0xff, 0xed, 0xa0, 0x80]), Buffer.from(' more.\n', 'utf8')]);
const bomMid = Buffer.from('# BOM\n\nA ﻿ mark in the middle and a NUL \u0000 too.\n', 'utf8');
const h = await launch({ files: { 'u.md': bytes, 'broken.md': broken, 'bommid.md': bomMid }, open: 'u.md', scale: 1.25, settings: { textWidth: 'full', autosave: false } });
const key = (k) => h.page.keyboard.press(k);
const diskBytes = (n) => fs.readFileSync(h.file(n));
const clean = (s) => !/[�]/.test(s) && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
try {
  r.note('the file opens with exactly its text', (await h.text()) === doc, { got: (await h.text()).length, want: doc.length });
  const fid = await h.page.evaluate((fsx) => window.__lampnote.fidelityCheck(fsx), [h.file('u.md'), h.file('broken.md'), h.file('bommid.md')]);
  r.note('all three odd files would be saved back byte for byte (also the one with invalid bytes)', fid.checked === 3 && fid.failed.length === 0, fid);

  // an edit far away must leave every other byte alone
  await h.caret('Tabs:');
  await h.page.keyboard.type('X');
  await key('Control+s');
  await wait(700);
  const want = Buffer.from(doc.replace('Tabs:', 'XTabs:'), 'utf8');
  r.note('after one typed letter the saved file differs by that one letter only', diskBytes('u.md').equals(want), { size: [diskBytes('u.md').length, want.length] });
  await key('Control+z');
  await key('Control+s');
  await wait(600);
  r.note('and after undo it is byte for byte the original (accents not re-composed, odd line breaks kept)', diskBytes('u.md').equals(bytes));

  // moving and deleting across an emoji made of parts
  const at = doc.indexOf(family, doc.indexOf('Start'));
  await h.caret(at);
  await key('ArrowRight');
  let s = await h.sel();
  r.note('Right arrow steps over the whole family emoji at once', s.from === at + family.length, { moved: s.from - at, want: family.length });
  await key('ArrowLeft');
  s = await h.sel();
  r.note('Left arrow steps back over it at once', s.from === at, s.from - at);
  await key('Delete');
  await wait(150);
  let t = await h.text();
  r.note('Delete removes the whole emoji, leaving no half characters', t === doc.replace(`Start ${family} middle`, 'Start  middle') && clean(t), JSON.stringify(t.split('\n')[2]).slice(0, 80));
  await key('Control+z');
  await h.caret(at + family.length);
  await key('Backspace');
  await wait(150);
  t = await h.text();
  r.note('Backspace after it leaves no half characters either', clean(t) && !t.split('\n')[2].includes('‍'), JSON.stringify(t.split('\n')[2]).slice(0, 80));
  await key('Control+z');
  await wait(150);
  r.note('undo restores the text exactly', (await h.text()) === doc);
  // flag and skin tone
  for (const [name, ch] of [['flag', flag], ['thumb with skin tone', thumb], ['e + accent', eNFD]]) {
    const i = doc.indexOf(ch, name === 'e + accent' ? doc.indexOf('Cafe') : doc.indexOf(name === 'flag' ? '- item' : 'middle'));
    await h.caret(i);
    await key('ArrowRight');
    s = await h.sel();
    r.note(`Right arrow steps over a ${name} as one character`, s.from === i + ch.length, { moved: s.from - i, want: ch.length });
  }

  // selecting and formatting around emoji
  const tAt = doc.indexOf(thumb, doc.indexOf('middle'));
  await h.page.evaluate(([a, b]) => { const v = window.__lampnote.active().view; v.dispatch({ selection: { anchor: a, head: b } }); v.focus(); }, [tAt, tAt + thumb.length]);
  await key('Control+b');
  await wait(200);
  t = await h.text();
  r.note('Ctrl+B around an emoji wraps it whole', t.includes(`middle **${thumb}** end.`) && clean(t), JSON.stringify(t.split('\n')[2]).slice(0, 90));
  await key('Control+z');
  await wait(150);

  // double-click on words in other scripts
  for (const [word, name] of [['עולם', 'Hebrew'], ['مرحبا', 'Arabic'], ['café', 'accented'], ['हिन्दी', 'Hindi']]) {
    await h.caret(0);
    await wait(250);
    const box = await h.page.evaluate((word) => {
      const v = window.__lampnote.active().view;
      const i = v.state.doc.toString().indexOf(word);
      const a = v.coordsAtPos(i + 1, 1);
      const b = v.coordsAtPos(i + word.length - 1, -1);
      return a && b ? { x: (a.left + b.left) / 2, y: (a.top + a.bottom) / 2 } : null;
    }, word);
    await h.page.mouse.dblclick(box.x, box.y);
    await wait(400);
    const got = (await h.sel()).text;
    r.note(`double-click selects a whole ${name} word`, got === word, JSON.stringify(got));
  }
  // dragging across right-to-left text gives a selection without holes
  await h.caret(0);
  await wait(250);
  const a = await h.placeOf('English then');
  const b = await h.placeOf('too.', true);
  await h.drag(a, b);
  s = await h.sel();
  r.note('dragging across the line with Hebrew and Arabic selects the whole stretch', s.text === lines[6], JSON.stringify(s.text).slice(0, 60));
  const boxes = await h.page.evaluate(() => { const v = window.__lampnote.active().view; const c = v.contentDOM.getBoundingClientRect(); return [...v.dom.querySelectorAll('.cm-tight-sel')].map((e) => e.getBoundingClientRect()).map((q) => ({ l: Math.round(q.left - c.left), w: Math.round(q.width), h: Math.round(q.height) })); });
  r.note('…and the highlight is drawn over it (info: boxes)', boxes.length > 0, boxes.slice(0, 4));
  await h.shot('p6-rtl-selection');

  // table cell with emoji: edit the neighbour, everything else stays
  const cell = await h.page.evaluate(() => { const td = [...document.querySelectorAll('.cm-table-wrap td')].find((c) => c.textContent.includes('ok')); const q = td?.getBoundingClientRect(); return q ? { x: q.left + q.width - 20, y: q.top + q.height / 2 } : null; });
  await h.page.mouse.click(cell.x, cell.y);
  await wait(400);
  await key('End');
  await h.page.keyboard.type('!');
  await key('Escape').catch(() => {});
  await h.page.evaluate(() => window.__lampnote.active().view.focus());
  await wait(300);
  t = await h.text();
  r.note('typing in a table cell beside emoji and Hebrew leaves the other cells exactly as they were', t === doc || t === doc.replace(`| ${thumb} ok |`, `| ${thumb} ok! |`), JSON.stringify(t.split('\n').slice(16, 19)).slice(0, 160));
  await h.page.evaluate((doc) => { const v = window.__lampnote.active().view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc } }); }, doc);

  // find an emoji
  await h.caret(0);
  await key('Control+f');
  await wait(300);
  await h.page.keyboard.insertText(flag);
  await key('Shift'); // the search box takes its text when a key is released, as after real typing
  await key('Enter');
  await wait(250);
  r.note('Find finds an emoji', (await h.sel()).text === flag, JSON.stringify((await h.sel()).text));
  await key('Escape');

  // the views draw it without errors
  for (const mode of ['read', 'source', 'live']) {
    await h.run('view.mode', mode);
    await wait(500);
  }
  r.note('reading, source and writing views all draw this text without errors', h.errors.length === 0 && (await h.text()) === doc, h.errors.slice(0, 2));
  const outline = await h.page.evaluate(() => window.__lampnote.index && [...document.querySelectorAll('.outline-item, .outline li, .side-outline *')].map((e) => e.textContent).slice(0, 3));
  r.note('heading with emoji (info: outline entries)', null, outline);

  // the file with invalid bytes: typing elsewhere keeps the invalid bytes as they are
  await h.open('broken.md');
  await wait(300);
  await h.caret('Good text');
  await h.page.keyboard.type('Z');
  await key('Control+s');
  await wait(700);
  const after = diskBytes('broken.md');
  const expect = Buffer.concat([Buffer.from('# Broken\n\nZGood text é ', 'utf8'), Buffer.from([0xc3, 0x28, 0xff, 0xed, 0xa0, 0x80]), Buffer.from(' more.\n', 'utf8')]);
  const expectLatin = Buffer.concat([broken.subarray(0, 10), Buffer.from('Z'), broken.subarray(10)]);
  r.note('a file with invalid bytes: after typing one letter, every other byte is unchanged', after.equals(expect) || after.equals(expectLatin), { got: after.toString('hex').slice(0, 80), toasts: await h.page.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent)) });
  r.note('no errors in the console', h.errors.length === 0, h.errors.slice(0, 3));
} catch (e) {
  r.note('probe ran to the end', false, String(e.stack ?? e).slice(0, 500));
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
