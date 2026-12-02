// Probe: changing a PDF as a person does, with a real mouse and keys. Drawing, typed text,
// highlights, a signature, a picture, Undo and Redo, saving; a form filled in; turning, removing,
// moving, adding and copying pages; going back to an earlier save; blacking out words and an area
// (in a new PDF, the words gone from it for good); a copy with a password and one without; a
// clean copy; the PDF changed on disk while marks are unsaved; closing with unsaved marks.
//
// The rule checked after every change written in place: the file still starts with every byte it
// had before (the change is only added to its end). Every saved file is read again by PDFium in
// Node, apart from the app, to see what is really in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf, png } from '../lib/readerFixtures.mjs';
import { keeps, pdfInfo } from '../lib/pdfiumCheck.mjs';
import { rich } from '../lib/rich.mjs';

const r = report('changing a PDF');
const PASS = 'Lamp-Copy-Pass-77';
const files = {
  'mark.pdf': pdf({ pages: [['alpha beta gamma delta', 'The SECRET number is 4417 here.', 'last line on the page'], ['Page two words'], ['Page three words']] }),
  'form.pdf': pdf({ pages: [['Your name:']], fields: [{ page: 0, name: 'name', rect: [160, 728, 420, 752] }] }),
  'other.pdf': pdf({ pages: [['Other A'], ['Other B']] }),
  'upright.pdf': pdf({ pages: [['Call PRIVATE on Monday']] }),
  'pic.png': png(160, 100, [40, 120, 200], 2),
};
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pdfedit-data-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lampnote-pdfedit-work-'));
const h = await launch({ files, open: 'mark.pdf', scale: 1.25, userData, work, settings: { autosave: false, sidebar: false, pdfEngine: 'pdfjs' }, keep: true });
const R = rich(h);
const L = (fn, a) => h.page.evaluate(fn, a);
const F = (name) => path.join(work, name);
const bytes = (name) => fs.readFileSync(F(name));
const st = () => L(() => window.__lampnote.places.richViewOf(window.__lampnote.active())?.status?.() ?? '');
const dirty = () => L(() => !!window.__lampnote.active()?.dirty);
const count = (sel) => L((sel) => document.querySelectorAll('.editor-host.active ' + sel).length, sel);
async function until(fn, limit = 10000) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return Date.now() - t0;
    if (Date.now() - t0 > limit) return -1;
    await wait(100);
  }
}
const ready = () => until(async () => /^Page /.test(await st()), 15000);
const pageBox = (n) =>
  L((n) => {
    const d = document.querySelector(`.editor-host.active .page[data-page-number="${n}"] .canvasWrapper`);
    if (!d) return null;
    const b = d.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  }, n);
/** Where a word is drawn on page n (its letters in the text layer), on the screen. */
const wordBox = (word, n = 1) =>
  L(
    ([word, n]) => {
      const layer = document.querySelector(`.editor-host.active .page[data-page-number="${n}"] .textLayer`);
      if (!layer) return null;
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const i = t.textContent.indexOf(word);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(t, i);
        range.setEnd(t, i + word.length);
        const b = range.getBoundingClientRect();
        return { x: b.left, y: b.top, w: b.width, h: b.height };
      }
      return null;
    },
    [word, n],
  );
const tool = async (name) => {
  await h.page.click(`.editor-host.active .pdf-tool[data-tool="${name}"]`);
  await wait(350);
};
const modal = () => L(() => !!document.querySelector('.modal'));
async function modalFill(...values) {
  const inputs = await h.page.$$('.modal-body input');
  for (const [i, v] of values.entries()) await inputs[i].fill(v);
  await wait(100);
}
async function modalOk(label = null) {
  await until(modal, 4000);
  if (label) await h.page.click(`.modal-foot button:has-text("${label}")`);
  else await h.page.click('.modal-foot .btn.primary');
  await wait(300);
}
const pick = (file) => h.app.evaluate((_e, f) => (globalThis.__pick = f), file);
async function menuFrom(button, label) {
  await h.page.click(`.editor-host.active .pdf-tools button:has-text("${button}")`);
  await wait(250);
  return R.menu(label);
}
const save = async () => {
  await L(() => window.__lampnote.run('file.save'));
  return until(async () => !(await dirty()), 15000);
};
const grew = (name, size) => until(async () => fs.statSync(F(name)).size !== size, 15000);

await ready();
const original = bytes('mark.pdf');

// ================= the Edit button and its tools
r.note('a PDF has an Edit button; its tools are hidden until it is pressed', (await count('.pdf-edit-toggle')) === 1 && (await L(() => document.querySelector('.editor-host.active .pdf-tools')?.hidden)) === true);
await h.page.click('.editor-host.active .pdf-edit-toggle');
await wait(300);
r.note('…pressed, the tools show', (await L(() => document.querySelector('.editor-host.active .pdf-tools')?.hidden)) === false);

// ================= a tool in hand is put down by a second click
const pressed = () => L(() => [...document.querySelectorAll('.editor-host.active .pdf-tool[aria-pressed="true"]')].map((b) => b.dataset.tool));
await tool('draw');
const drawOn = (await pressed()).join();
await tool('draw');
r.note('a second click on the tool in hand puts it down (back to Select)', drawOn === 'draw' && (await pressed()).join() === 'select', `${drawOn} → ${(await pressed()).join()}`);

// ================= drawing, Undo, Redo
await tool('draw');
let p = await pageBox(1);
await h.drag({ x: p.x + p.w * 0.3, y: p.y + 240 }, { x: p.x + p.w * 0.6, y: p.y + 290 }, 12);
await until(async () => (await count('.inkEditor')) > 0, 3000);
r.note('Draw: a line drawn with the mouse is on the page', (await count('.inkEditor')) === 1);
r.note('…and the tab says it has unsaved changes', await dirty());
await h.page.keyboard.press('Control+z');
await wait(400);
r.note('Ctrl+Z takes it away', (await count('.inkEditor')) === 0, `${await count('.inkEditor')} drawings`);
await h.page.keyboard.press('Control+y');
await wait(400);
r.note('Ctrl+Y brings it back', (await count('.inkEditor')) === 1, `${await count('.inkEditor')} drawings`);

// ================= typed text
await tool('text');
p = await pageBox(1);
await h.page.mouse.click(p.x + p.w * 0.25, p.y + 340);
await wait(400);
await h.page.keyboard.type('Hello marks');
await wait(200);
await tool('select');
r.note('Text: a click, then typing, puts words on the page', (await L(() => [...document.querySelectorAll('.editor-host.active .freeTextEditor')].map((e) => e.textContent).join('|'))).includes('Hello marks'));

// ================= highlight by selecting words
await tool('highlight');
const beta = await wordBox('beta');
const gamma = await wordBox('gamma');
await h.drag({ x: beta.x + 1, y: beta.y + beta.h / 2 }, { x: gamma.x + gamma.w - 1, y: gamma.y + gamma.h / 2 }, 10);
await until(async () => (await count('.highlightEditor')) > 0, 3000);
r.note('Highlight: words dragged over are highlighted', (await count('.highlightEditor')) >= 1, `${await count('.highlightEditor')} highlights`);
await tool('select');

// ================= a signature
await h.page.click(`.editor-host.active .pdf-tool[data-tool="signature"]`);
await until(async () => (await count('.sig-pad')) + (await L(() => document.querySelectorAll('.sig-pad').length)) > 0, 3000);
const pad = await L(() => {
  const b = document.querySelector('.sig-pad').getBoundingClientRect();
  return { x: b.left, y: b.top, w: b.width, h: b.height };
});
await h.drag({ x: pad.x + 40, y: pad.y + 120 }, { x: pad.x + 260, y: pad.y + 70 }, 10);
await h.drag({ x: pad.x + 260, y: pad.y + 70 }, { x: pad.x + 420, y: pad.y + 130 }, 10);
await modalOk('Place it on the page');
await until(async () => (await count('.stampEditor')) > 0, 5000);
r.note('Sign: a signature drawn in the box is placed on the page', (await count('.stampEditor')) === 1);

// ================= a picture from a file
const chooser = h.page.waitForEvent('filechooser', { timeout: 6000 }).catch(() => null);
await h.page.click(`.editor-host.active .pdf-tool[data-tool="picture"]`);
const fc = await chooser;
if (fc) await fc.setFiles(F('pic.png'));
await until(async () => (await count('.stampEditor')) > 1, 6000);
r.note('Picture: Windows is asked for a picture, and it is placed on the page', !!fc && (await count('.stampEditor')) === 2, `${await count('.stampEditor')} pictures`);
await tool('select');

// ================= saving: only added to the end
const before1 = bytes('mark.pdf');
const saved = await save();
await ready();
const after1 = bytes('mark.pdf');
r.note('Ctrl+S saves the marks', saved >= 0 && after1.length > before1.length, `${before1.length} → ${after1.length} bytes`);
r.note('…and the file still starts with every byte it had: the marks are added to its end', keeps(original, after1));
let info = await pdfInfo(after1);
const types = info.pages?.[0]?.annots ?? [];
r.note('PDFium, reading the saved file on its own, finds the drawing, the text, the highlight and the two pictures', [15, 3, 9].every((t) => types.includes(t)) && types.filter((t) => t === 13).length === 2, JSON.stringify(types));
r.note('…and the words of the page are all still there', info.pages[0].text.includes('SECRET number is 4417'));

// ================= a form
await h.open('form.pdf');
await ready();
const formBefore = bytes('form.pdf');
const field = await h.page.$('.editor-host.active .annotationLayer input');
r.note('a form field can be typed into', !!field);
if (field) {
  await field.click();
  await h.page.keyboard.type('Test Person');
  await h.page.keyboard.press('Tab');
  await wait(300);
}
r.note('…which leaves the tab with unsaved changes', await dirty());
await save();
await ready();
const formAfter = bytes('form.pdf');
info = await pdfInfo(formAfter);
r.note('saved, the field holds what was typed (read by PDFium)', info.pages?.[0]?.fields?.name === 'Test Person', JSON.stringify(info.pages?.[0]?.fields));
r.note('…and the form file still starts with every byte it had', keeps(formBefore, formAfter));
r.note('…and the field’s script never ran (no dialog)', (await h.asked()).length === 0);
r.note('after reading it again, the field shows the value', (await L(() => document.querySelector('.editor-host.active .annotationLayer input')?.value)) === 'Test Person');

// ================= the page tools
await h.open('mark.pdf');
await ready();
await L(() => document.querySelector('.editor-host.active .pdf-container')?.scrollTo(0, 0));
await wait(300);
let prev = bytes('mark.pdf');
await menuFrom('Pages', 'Turn page 1 to the right');
await grew('mark.pdf', prev.length);
await ready();
let now = bytes('mark.pdf');
info = await pdfInfo(now);
r.note('Pages → Turn page 1: saved turned (PDFium sees it turned a quarter)', info.pages?.[0]?.rotation === 1, `rotation ${info.pages?.[0]?.rotation}`);
r.note('…added to the end; the PDF as it was is still its first bytes', keeps(prev, now));

prev = now;
await menuFrom('Pages', 'Remove pages…');
await until(modal, 3000);
await modalFill('3');
await modalOk();
await modalOk('Remove');
await grew('mark.pdf', prev.length);
await ready();
now = bytes('mark.pdf');
r.note('Pages → Remove page 3: the PDF has two pages', (await pdfInfo(now)).pageCount === 2 && /of 2/.test(await st()), await st());
r.note('…added to the end', keeps(prev, now));

prev = now;
await menuFrom('Pages', 'Move pages…');
await modalFill('2');
await modalOk();
await modalFill('1');
await modalOk();
await grew('mark.pdf', prev.length);
await ready();
now = bytes('mark.pdf');
info = await pdfInfo(now);
r.note('Pages → Move page 2 before page 1', /Page two/.test(info.pages?.[0]?.text ?? '') && /alpha/.test(info.pages?.[1]?.text ?? ''), info.pages?.map((x) => x.text.slice(0, 14)));
r.note('…added to the end', keeps(prev, now));

prev = now;
await pick(F('other.pdf'));
await menuFrom('Pages', 'Add pages from another PDF…');
await modalFill('end');
await modalOk();
await grew('mark.pdf', prev.length);
await ready();
now = bytes('mark.pdf');
info = await pdfInfo(now);
r.note('Pages → Add pages from another PDF, at the end', info.pageCount === 4 && /Other B/.test(info.pages?.[3]?.text ?? ''), info.pages?.map((x) => x.text.slice(0, 12)));
r.note('…added to the end', keeps(prev, now));

prev = now;
await pick(F('two pages.pdf'));
await menuFrom('Pages', 'Copy pages into a new PDF…');
await modalFill('3-4');
await modalOk();
await until(() => fs.existsSync(F('two pages.pdf')), 10000);
info = fs.existsSync(F('two pages.pdf')) ? await pdfInfo(bytes('two pages.pdf')) : {};
r.note('Pages → Copy pages 3-4 into a new PDF', info.pageCount === 2 && /Other A/.test(info.pages?.[0]?.text ?? ''), info.pages?.map((x) => x.text.slice(0, 12)));
r.note('…opened in a tab of its own, and the PDF it came from is unchanged', (await L(() => window.__lampnote.active()?.title)) === 'two pages.pdf' && bytes('mark.pdf').equals(prev));

// ================= earlier saves
await h.open('mark.pdf');
await ready();
prev = bytes('mark.pdf');
await menuFrom('More', 'Earlier saves…');
await until(() => L(() => !!document.querySelector('.palette')), 3000);
const entries = await L(() => [...document.querySelectorAll('.palette-list > *')].map((e) => e.textContent.trim()));
r.note('More → Earlier saves lists each change, newest first', entries.length >= 5 && /Added the pages/.test(entries[0]), entries.map((e) => e.slice(0, 40)));
const target = entries.findIndex((e) => /Removed page 3/.test(e));
await h.page.click(`.palette-list > *:nth-child(${target + 1})`);
await modalOk('Go back');
await until(async () => fs.statSync(F('mark.pdf')).size < prev.length, 10000);
await ready();
now = bytes('mark.pdf');
info = await pdfInfo(now);
r.note('going back to before "Removed page 3" gives three pages again, turned page 1 and all', info.pageCount === 3 && info.pages?.[0]?.rotation === 1 && /of 3/.test(await st()), `${info.pageCount} pages, ${await st()}`);
r.note('…and it is exactly the PDF as it was then (its first bytes)', keeps(now, prev) && now.equals(prev.subarray(0, now.length)));
const kept = fs.existsSync(path.join(userData, 'pdf-earlier')) ? fs.readdirSync(path.join(userData, 'pdf-earlier')) : [];
r.note('…with a copy of the PDF as it was a moment ago kept in the data folder', kept.length === 1 && fs.statSync(path.join(userData, 'pdf-earlier', kept[0])).size === prev.length, kept);

// ================= blacking out on an upright page: selected words
await h.open('upright.pdf');
await ready();
await h.page.click('.editor-host.active .pdf-edit-toggle');
await wait(300);
const up = await wordBox('PRIVATE');
await h.drag({ x: up.x + 1, y: up.y + up.h / 2 }, { x: up.x + up.w - 1, y: up.y + up.h / 2 }, 8);
await tool('blackout');
r.note('Black out (an upright page): words selected before become a box', (await count('.pdf-black-box')) === 1, `${await count('.pdf-black-box')} boxes`);
await pick(F('upright blacked.pdf'));
await h.page.click('.editor-host.active .pdf-black-bar button:has-text("Black out in a new PDF")');
await modalOk('Make the new PDF');
await until(() => fs.existsSync(F('upright blacked.pdf')), 15000);
const upInfo = fs.existsSync(F('upright blacked.pdf')) ? await pdfInfo(bytes('upright blacked.pdf')) : {};
r.note('…and the new PDF has the words before and after, but not those', /Call\s+on Monday/.test(upInfo.pages?.[0]?.text ?? '') && !/PRIVATE/.test(upInfo.pages?.[0]?.text ?? ''), upInfo.pages?.[0]?.text);

// ================= blacking out on a page turned a quarter: selected words, and an area
await h.open('mark.pdf');
await ready();
await L(() => document.querySelector('.editor-host.active .pdf-container')?.scrollTo(0, 0));
await wait(300);
await tool('select');
const secret = await wordBox('SECRET');
// Page 1 is turned a quarter (Pages → Turn, above): its lines run down the screen.
if (secret.h > secret.w) await h.drag({ x: secret.x + secret.w / 2, y: secret.y + 1 }, { x: secret.x + secret.w / 2, y: secret.y + secret.h - 1 }, 8);
else await h.drag({ x: secret.x + 1, y: secret.y + secret.h / 2 }, { x: secret.x + secret.w - 1, y: secret.y + secret.h / 2 }, 8);
await tool('blackout');
r.note('Black out (a turned page): words selected before become a box', (await count('.pdf-black-box')) === 1, `${await count('.pdf-black-box')} boxes`);
const num = await wordBox('4417');
await h.drag({ x: num.x - 3, y: num.y - 3 }, { x: num.x + num.w + 3, y: num.y + num.h + 3 }, 8);
r.note('…and an area dragged over becomes another', (await count('.pdf-black-box')) === 2);
const markBefore = bytes('mark.pdf');
await pick(F('blacked.pdf'));
await h.page.click('.editor-host.active .pdf-black-bar button:has-text("Black out in a new PDF")');
await modalOk('Make the new PDF');
await until(() => fs.existsSync(F('blacked.pdf')), 15000);
const blacked = fs.existsSync(F('blacked.pdf')) ? bytes('blacked.pdf') : Buffer.alloc(0);
info = await pdfInfo(blacked);
const line = info.pages?.find((x) => /number is/.test(x.text))?.text ?? '';
r.note('the new PDF no longer has the words under the boxes: not in its text', !!line && !/SECRET/.test(line) && !/4417/.test(line), line);
r.note('…and not anywhere in its bytes (no earlier save keeps them)', blacked.length > 0 && !blacked.includes('SECRET') && !blacked.includes('4417'));
r.note('…while the PDF it came from is unchanged and still has them', bytes('mark.pdf').equals(markBefore) && /SECRET/.test((await pdfInfo(markBefore)).pages.map((x) => x.text).join(' ')));

// ================= a password, and a copy without it
await h.open('mark.pdf');
await ready();
await pick(F('locked.pdf'));
await menuFrom('More', 'Protect a copy with a password…');
await modalFill(PASS, PASS);
await modalOk();
await until(() => fs.existsSync(F('locked.pdf')), 15000);
const lockedNo = await pdfInfo(bytes('locked.pdf'));
const lockedYes = await pdfInfo(bytes('locked.pdf'), PASS);
r.note('More → Protect a copy: the new PDF does not open without the password', !!lockedNo.error && lockedYes.pageCount === 3, `${lockedNo.error ?? 'opened'} / ${lockedYes.pageCount} pages with it`);
await until(async () => (await L(() => window.__lampnote.active()?.title)) === 'locked.pdf', 5000);
await until(modal, 5000);
await modalFill(PASS);
await modalOk('Open');
await ready();
r.note('…opened in Lampnote, it asks for the password and opens with it', /of 3/.test(await st()), await st());
await pick(F('unlocked.pdf'));
await h.page.click('.editor-host.active .pdf-edit-toggle');
await wait(250);
await menuFrom('More', 'A copy without the password…');
await until(() => fs.existsSync(F('unlocked.pdf')), 15000);
const unlocked = fs.existsSync(F('unlocked.pdf')) ? await pdfInfo(bytes('unlocked.pdf')) : {};
r.note('More → A copy without the password opens without one', unlocked.pageCount === 3 && !unlocked.error, unlocked.error ?? `${unlocked.pageCount} pages`);
const leaks = [];
const scan = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) scan(f);
    else {
      try {
        if (fs.readFileSync(f).includes(PASS)) leaks.push(e.name);
      } catch {
        /* in use */
      }
    }
  }
};
scan(userData);
r.note('the password is nowhere in Lampnote’s data folder', !leaks.length, leaks);

// ================= a clean copy
await h.open('mark.pdf');
await ready();
await pick(F('clean.pdf'));
await menuFrom('More', 'Save a clean copy…');
await modalOk('Make the copy');
await until(() => fs.existsSync(F('clean.pdf')), 15000);
const eofs = (b) => b.toString('latin1').split('%%EOF').length - 1;
const clean = fs.existsSync(F('clean.pdf')) ? bytes('clean.pdf') : Buffer.alloc(0);
r.note('More → Save a clean copy: one revision only, the earlier saves left out', eofs(clean) === 1 && eofs(bytes('mark.pdf')) > 1 && (await pdfInfo(clean)).pageCount === 3, `${eofs(clean)} vs ${eofs(bytes('mark.pdf'))} revisions`);

// ================= the PDF changed on disk while marks are unsaved
await h.open('mark.pdf');
await ready();
await tool('draw');
p = await pageBox(1);
await h.drag({ x: p.x + p.w * 0.2, y: p.y + 300 }, { x: p.x + p.w * 0.5, y: p.y + 330 }, 10);
await wait(300);
const outside = pdf({ pages: [['Written by another program']] });
fs.writeFileSync(F('mark.pdf'), outside);
await wait(1500);
r.note('written by another program while marks are unsaved: the marks stay on screen', (await dirty()) && (await count('.inkEditor')) >= 1);
await pick(F('marks rescued.pdf'));
await L(() => window.__lampnote.run('file.save'));
await modalOk('Save as a new PDF…');
await until(() => fs.existsSync(F('marks rescued.pdf')), 15000);
const rescued = fs.existsSync(F('marks rescued.pdf')) ? await pdfInfo(bytes('marks rescued.pdf')) : {};
r.note('saving them offers a new PDF, which has the marks', (rescued.pages?.[0]?.annots ?? []).filter((t) => t === 15).length >= 2, JSON.stringify(rescued.pages?.[0]?.annots));
r.note('…and the other program’s file is left exactly as it wrote it', bytes('mark.pdf').equals(outside));
await h.open('mark.pdf');
await until(async () => /of 1/.test(await st()), 8000);
r.note('…and the tab shows the file as it now is, with nothing left unsaved', /of 1/.test(await st()) && !(await dirty()), await st());

// ================= full screen shows the pages (it went blank: the pages were drawn 3 pixels tall)
await h.page.click('.editor-host.active .tv-bar button:has-text("Full screen")');
await wait(1500);
const full = await L(() => {
  const c = document.querySelector('.editor-host.active .pdf-container').getBoundingClientRect();
  const p = document.querySelector('.editor-host.active .page[data-page-number="1"] canvas')?.getBoundingClientRect();
  return { container: Math.round(c.height), window: innerHeight, page: Math.round(p?.height ?? 0), titlebar: getComputedStyle(document.querySelector('.titlebar')).display };
});
r.note('Full screen: the pages fill the window, nothing else on it', full.container > full.window * 0.9 && full.page > 300 && full.titlebar === 'none', full);
await L(() => document.querySelector('.editor-host.active .pdf-container')?.focus());
await h.page.keyboard.press('Escape');
await wait(1200);
const back = await L(() => ({ titlebar: getComputedStyle(document.querySelector('.titlebar')).display, container: Math.round(document.querySelector('.editor-host.active .pdf-container').getBoundingClientRect().height) }));
r.note('…and Esc brings the window back as it was', back.titlebar !== 'none' && back.container > 300, back);

// ================= pages in the theme's colours
/** The colour of the page's top-left corner (paper, no text there), as #rrggbb. */
const corner = () =>
  L(() => {
    const c = document.querySelector('.editor-host.active .page[data-page-number="1"] canvas');
    if (!c) return null;
    const d = c.getContext('2d').getImageData(4, 4, 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  });
const near = (a, b) => !!a && !!b && [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 6);
const drawnAgain = async () => {
  await wait(400);
  await ready();
  await until(async () => !!(await corner()), 6000);
  await wait(500);
};
// (Lampnote's theme is the dark or the light one, by `appearance`.)
await L(() => window.__lampnote.setSetting('darkTheme', 'midnight'));
await L(() => window.__lampnote.setSetting('appearance', 'dark'));
await L(() => window.__lampnote.setSetting('pdfTint', 'theme'));
await drawnAgain();
const mid = await corner();
await h.shot('pdf-theme-midnight');
r.note("Pages in the theme's colours: a dark theme's background on the page (Midnight)", near(mid, '#0f1628'), mid);
await L(() => window.__lampnote.setSetting('lightTheme', 'sepia'));
await L(() => window.__lampnote.setSetting('appearance', 'light'));
await drawnAgain();
const sep = await corner();
r.note('…and another theme, chosen while the PDF is open, follows (Sepia)', near(sep, '#f3e9d2'), sep);
await L(() => window.__lampnote.setSetting('pdfTint', 'paper'));
await drawnAgain();
r.note('…and "as printed" gives white paper again', near(await corner(), '#ffffff'), await corner());

// ================= the shell refuses a save that would not keep the file
const refused = await L(async (f) => {
  try {
    const st = await window.__lampnote.backend.readerOpen(f);
    await window.__lampnote.backend.pdfAppend(f, new Uint8Array([37, 80, 68, 70, 45]), st);
    return 'written';
  } catch (e) {
    return String(e.message);
  }
}, h.file('mark.pdf'));
r.note('the shell refuses bytes that do not start with the file as it is', /EREWRITE/.test(refused) && bytes('mark.pdf').equals(outside), refused.slice(0, 80));

// ================= a save that cannot be written (the file is read-only) leaves the marks unsaved
await h.open('form.pdf');
await ready();
const formNow = bytes('form.pdf');
const f2 = await h.page.$('.editor-host.active .annotationLayer input');
await f2.click();
await h.page.keyboard.type(' again');
await h.page.keyboard.press('Tab');
await wait(300);
fs.chmodSync(F('form.pdf'), 0o444);
await L(() => window.__lampnote.run('file.save'));
await wait(2500);
const toastNow = await L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
r.note('saving into a read-only PDF says so, and the tab still has unsaved changes', (await dirty()) && /read-only/i.test(toastNow) && bytes('form.pdf').equals(formNow), toastNow.slice(0, 120));
fs.chmodSync(F('form.pdf'), 0o666);

// ================= closing with unsaved marks
await L(() => window.__lampnote.run('file.close'));
await until(modal, 4000);
r.note('closing with unsaved changes asks first', await modal());
await modalOk("Don't save");
await wait(500);
const stillOpen = await L(() => window.__lampnote.docs.some((d) => d.title === 'form.pdf'));
r.note("…and Don't save closes it without writing", !stillOpen && bytes('form.pdf').equals(formNow), `open: ${stillOpen}, file unchanged: ${bytes('form.pdf').equals(formNow)}, modal: ${await modal()}`);

const errs = h.errors.filter((e) => !/Content Security Policy|ERR_BLOCKED_BY_CLIENT|frame is sandboxed/.test(e));
r.note('no unexpected errors in the page', !errs.length, errs.slice(0, 3));
await h.close();
fs.rmSync(userData, { recursive: true, force: true });
fs.rmSync(work, { recursive: true, force: true });
process.exit(r.done() ? 1 : 0);
