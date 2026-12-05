// Probe (5 Dec 2026, the owner's yes to the calm design: "Yes to all and Lucide + icon packs").
// Done as a person does it, with the real mouse where a person would use it:
// - one icon family: the PDF bar draws Lucide (as the app does), not the viewer's own;
// - icon packs: added from a file (Windows' Open box), used at once in the app and the PDF bar,
//   a pack that is not plain drawings refused with the reason, an address that is not https
//   refused, the pack removed (Lucide again);
// - the sidebar's rail: its sections one under another, a click on the one shown folds the
//   sidebar and the rail stays, the sections that need a folder absent without one;
// - a quiet status bar: words, reading time and Saved; the details while the pointer is on it,
//   or always with the setting;
// - the view switch on the tab row; the log's date chip below the value bar; the command
//   palette with the last commands first and groups apart; Settings with its sections and a
//   search; the reading-mode hint said once; the table's row in hand in a quiet grey.
import fs from 'node:fs';
import path from 'node:path';
import { launch, report, wait } from '../lib/launch.mjs';
import { pdf } from '../lib/readerFixtures.mjs';
import { epdf } from '../lib/epdf.mjs';

const r = report('the calm UI of 5 Dec 2026');
const files = {
  'note.md': '# A note\n\nSome words to count here.\n',
  'data.csv': 'name,city\nAsha,Pune\nBen,Leeds\n',
  'app.log': '2026-12-04 09:00:01 INFO start\n2026-12-04 09:00:02 WARN slow disk\n2026-12-04 09:00:03 ERROR failed\n',
  'doc.pdf': pdf({ pages: [['A PDF page', 'alpha beta gamma'], ['Page two']] }),
};
const h = await launch({ files, open: 'note.md', scale: 1.25, settings: { autosave: false, sidebar: true, sidebarTab: 'files' } });
const L = (fn, a) => h.page.evaluate(fn, a);
const E = epdf(h);
const toasts = () => L(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const clearToasts = () => L(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const calm = async () => {
  for (let i = 0; i < 4; i++) {
    await h.page.keyboard.press('Escape');
    await wait(60);
  }
};
/** The drawing of an icon in the app (its paths), by Lampnote's name, from a button on screen. */
const appIcon = (name) => L((n) => [...document.querySelectorAll(`svg[data-icon="${n}"]`)].find((s) => s.getBoundingClientRect().width > 0)?.innerHTML ?? null, name);
/** The PDF bar's drawing of an icon, by the button's name. */
const barIcon = (label) => E.SR(`const b = [...sr.querySelectorAll('[data-bar="main"] button')].find((x) => (x.getAttribute('aria-label') || x.title || x.textContent.trim()) === ${JSON.stringify(label)}); return b?.querySelector('svg')?.innerHTML ?? null`);

try {
  await wait(800);

  // ================= the rail
  const rail = () => L(() => [...document.querySelectorAll('.rail .icon-btn')].map((b) => ({ name: b.title, on: b.classList.contains('on') })));
  const r0 = await rail();
  r.note('the sidebar\'s sections are a rail down the left edge, the one shown marked', r0.length >= 3 && r0.some((x) => x.name === 'Files' && x.on) && (await L(() => { const a = document.querySelector('.rail'); const b = a?.getBoundingClientRect(); return !!b && b.width < 60 && b.height > 300; })), r0);
  r.note('…with no folder open, the sections that need one are not on it (Files stays: it opens one)', !r0.some((x) => /Search the folder|Links|Tags|Changed since|Git/.test(x.name)), r0.map((x) => x.name));
  r.note('…and the panel says its name at its top', /files/i.test(await L(() => document.querySelector('.side-head')?.textContent ?? '')));
  const clickRail = async (name) => {
    const p = await L((n) => { const b = [...document.querySelectorAll('.rail .icon-btn')].find((x) => x.title === n); const q = b?.getBoundingClientRect(); return q && { x: q.left + q.width / 2, y: q.top + q.height / 2 }; }, name);
    await h.page.mouse.click(p.x, p.y);
    await wait(350);
  };
  await clickRail('Outline');
  const outlineShown = await L(() => window.__lampnote.settings.sidebarTab === 'outline' && !document.querySelector('.app').classList.contains('no-sidebar'));
  await clickRail('Outline');
  const folded = await L(() => document.querySelector('.app').classList.contains('no-sidebar') && !!document.querySelector('.rail')?.getBoundingClientRect().width);
  await clickRail('Outline');
  const back = await L(() => !document.querySelector('.app').classList.contains('no-sidebar'));
  r.note('a section\'s icon shows it; a click on the one shown folds the sidebar (the rail stays); again, it comes back', outlineShown && folded && back, { outlineShown, folded, back });

  // ================= a quiet status bar
  await h.page.mouse.move(700, 400);
  await wait(300);
  const visibleStatus = () => L(() => [...document.querySelectorAll('footer.status > span')].filter((s) => s.getBoundingClientRect().width > 0).map((s) => s.textContent.trim()).filter(Boolean));
  const quiet = await visibleStatus();
  r.note('the status bar shows what a person needs: words, reading time, Saved; no line endings, encoding, kind or line', quiet.some((t) => /words/.test(t)) && quiet.some((t) => /Saved/.test(t)) && !quiet.some((t) => /^(LF|CRLF|UTF-8|Markdown)$|Line \d/.test(t)), quiet);
  await h.page.hover('footer.status');
  await wait(300);
  const hovered = await visibleStatus();
  r.note('…the details come while the pointer is on the status bar', hovered.some((t) => /UTF-8/.test(t)) && hovered.some((t) => /^Markdown$/.test(t)), hovered);
  await h.page.mouse.move(700, 400);
  await L(() => window.__lampnote.setSetting('statusDetails', true));
  await wait(300);
  r.note('…and always, with Settings → File details in the status bar', (await visibleStatus()).some((t) => /UTF-8/.test(t)));
  await L(() => window.__lampnote.setSetting('statusDetails', false));

  // ================= the view switch on the tab row
  r.note('the view switch (Write, Read, Source) is on the tab row, not the title bar', await L(() => !!document.querySelector('.tabbar .seg') && !document.querySelector('.titlebar .seg')));

  // ================= the command palette
  await L(() => void window.__lampnote.run('palette.commands'));
  await wait(400);
  const rowsBefore = await L(() => [...document.querySelectorAll('.palette-item')].slice(0, 3).map((x) => ({ group: x.querySelector('.palette-group')?.textContent ?? '', label: x.querySelector('.label')?.textContent ?? '' })));
  // a command chosen by typing, as a person does: "word goal"
  await h.page.keyboard.type('word goal');
  await wait(300);
  const ran = await L(() => document.querySelector('.palette-item .label')?.textContent ?? '');
  await h.page.keyboard.press('Enter');
  await wait(300);
  await calm();
  await wait(400);
  await L(() => void window.__lampnote.run('palette.commands'));
  await wait(400);
  const firstNow = await L(() => { const x = document.querySelector('.palette-item'); return { label: x?.querySelector('.label')?.textContent ?? '', clock: !!x?.querySelector('svg[data-icon="clock"]') }; });
  // (Every name starts at the same place, the clock's row and the rest alike: a screenshot showed
  // them out of line, 5 Dec.)
  const lefts = await L(() => [...new Set([...document.querySelectorAll('.palette-item .label')].slice(0, 30).map((x) => Math.round(x.getBoundingClientRect().left)))]);
  const groupless = await L(() => [...document.querySelectorAll('.palette-item')].filter((x) => !x.querySelector('.palette-group')?.textContent).map((x) => x.querySelector('.label')?.textContent));
  await calm();
  r.note('the command palette: groups apart in a quieter colour, and the command used last comes first (with a clock)', rowsBefore.some((x) => x.group) && !!ran && firstNow.label === ran && firstNow.clock, { rowsBefore, ran, firstNow });
  r.note('…every name in one column, and every command in a group', lefts.length === 1 && groupless.length === 0, { lefts, groupless: groupless.slice(0, 5) });

  // ================= Settings: its sections and a search
  await L(() => void window.__lampnote.run('app.settings'));
  await wait(600);
  const links = await L(() => [...document.querySelectorAll('.settings-link')].map((b) => b.textContent));
  await h.page.keyboard.type('encoding');
  await wait(300);
  const found = await L(() => [...document.querySelectorAll('.settings-content > .form-row')].filter((r) => r.style.display !== 'none').map((r) => r.querySelector('.lbl')?.textContent));
  r.note('Settings lists its sections on the left, and its search shows only the settings with those words', links.includes('Look') && links.includes('PDF') && found.length >= 1 && found.length <= 3, { links, found });
  await calm();

  // ================= one icon family: the PDF bar draws Lucide
  await h.open('doc.pdf');
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(500);
  // (Lucide's magnifier: its handle "m21 21-4.34-4.34" and its round glass; the viewer's own is another
  // drawing. The app's magnifier is compared too when one is on screen: the rail hides folder search
  // without a folder, and the title bar's All commands is the ⌘.)
  const appSearch = await appIcon('search');
  const pdfSearch = await barIcon('Search');
  const sameD = (a, b) => !!a && !!b && (a.match(/d="[^"]+"/g) ?? []).join() === (b.match(/d="[^"]+"/g) ?? []).join();
  r.note('one icon family: the PDF bar\'s Search is drawn by Lucide, as the app\'s icons are, not in the viewer\'s style', /m21 21-4\.34-4\.34/.test(pdfSearch ?? '') && (!appSearch || sameD(appSearch, pdfSearch)), { app: appSearch?.slice(0, 60), pdf: pdfSearch?.slice(0, 80) });

  // ================= icon packs
  const packFile = path.join(h.work, 'squares.json');
  fs.writeFileSync(packFile, JSON.stringify({ 'lampnote-icon-pack': 1, name: 'Test Squares', author: 'The probe', license: 'MIT', style: 'fill', icons: { search: ['M4 4h16v16H4z'], settings: ['M5 5h14v14H5z'], folder: ['M3 6h18v14H3z'] } }));
  const badFile = path.join(h.work, 'bad.json');
  fs.writeFileSync(badFile, JSON.stringify({ 'lampnote-icon-pack': 1, name: 'Bad pack', icons: { search: ['<script>alert(1)</script>'] } }));
  const pick = (f) => h.app.evaluate((_e, f) => (globalThis.__pick = f), f);
  const openSettingsLook = async () => {
    await calm();
    await L(() => void window.__lampnote.run('app.settings'));
    await wait(700);
  };
  const press = (text) => L((t) => { const b = [...document.querySelectorAll('.modal button')].find((x) => x.textContent.trim() === t && x.offsetParent); b?.click(); return !!b; }, text);
  // a pack that is not plain drawings: refused, with the reason
  await openSettingsLook();
  await clearToasts();
  await pick(badFile);
  await press('Add from a file…');
  await E.until(async () => (await toasts()).length > 0, 4000);
  const refusal = (await toasts()).join(' ');
  r.note('a pack whose drawings are not plain path data is refused, saying why, and Lucide stays', /not plain path data|not added/.test(refusal) && (await L(() => window.__lampnote.settings.iconPack)) === 'lucide', refusal.slice(0, 160));
  // an address that is not https: refused
  await clearToasts();
  await L(() => void 0);
  const httpRefused = await L(async () => (await window.__lampnote.backend.installIconPackUrl('http://example.com/pack.json')).error ?? '');
  r.note('an address that is not https is refused', /https/.test(httpRefused), httpRefused);
  // a good pack from a file: used at once, in the app and the PDF bar
  await clearToasts();
  await pick(packFile);
  await press('Add from a file…');
  await E.until(async () => (await L(() => window.__lampnote.settings.iconPack)) === 'test-squares', 4000);
  await wait(400);
  const chosen = await L(() => document.querySelector('.modal select[aria-label="Icon pack"]')?.selectedOptions[0]?.textContent ?? '');
  await calm();
  await wait(1500);
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]')`), 8000);
  await wait(500);
  // (The title bar's gear is always on screen: the app's own icons are seen there.)
  const appNow = await appIcon('settings');
  const pdfNow = await barIcon('Search');
  r.note('a pack added from a file is chosen at once, and both the app and the PDF bar draw from it', chosen === 'Test Squares' && /M5 5h14v14H5z/.test(appNow ?? '') && /M4 4h16v16H4z/.test(pdfNow ?? ''), { chosen, app: appNow?.slice(0, 60), pdf: pdfNow?.slice(0, 60) });
  const unpacked = (await appIcon('command')) ?? '';
  r.note('…an icon the pack does not draw is still drawn (by Lucide)', /d="/.test(unpacked) && !/M4 4h16|M5 5h14/.test(unpacked), unpacked.slice(0, 60));
  // removed: Lucide again
  await openSettingsLook();
  await press('Remove this pack');
  await E.until(async () => (await L(() => window.__lampnote.settings.iconPack)) === 'lucide', 4000);
  await calm();
  await wait(1200);
  const gearAgain = (await appIcon('settings')) ?? '';
  r.note('the pack removed: Lucide draws everything again', /d="/.test(gearAgain) && !/M5 5h14v14H5z/.test(gearAgain) && !fs.existsSync(path.join(h.userData, 'icon-packs', 'test-squares.json')), gearAgain.slice(0, 60));

  // ================= the built-in packs: Fluent and Phosphor, chosen in Settings as a person does
  const builtIns = { fluent: JSON.parse(fs.readFileSync(new URL('../../src/ui/packs/fluent.json', import.meta.url), 'utf8')), phosphor: JSON.parse(fs.readFileSync(new URL('../../src/ui/packs/phosphor.json', import.meta.url), 'utf8')) };
  const choosePack = async (id) => {
    await openSettingsLook();
    await L((v) => { const s = document.querySelector('.modal select[aria-label="Icon pack"]'); s.value = v; s.dispatchEvent(new Event('change')); }, id);
    await E.until(async () => (await L(() => window.__lampnote.settings.iconPack)) === id, 4000);
    await wait(500);
  };
  const listed = await (async () => { await openSettingsLook(); return L(() => [...document.querySelectorAll('.modal select[aria-label="Icon pack"] option')].map((o) => o.textContent)); })();
  r.note('Settings offers Lucide, Fluent and Phosphor, all built in', ['Lucide (built in)', 'Fluent (built in)', 'Phosphor (built in)'].every((x) => listed.includes(x)), listed);
  for (const id of ['fluent', 'phosphor']) {
    await choosePack(id);
    const info = await L(() => ({ info: document.querySelector('.pack-info')?.textContent ?? '', remove: [...document.querySelectorAll('.modal button')].some((b) => b.textContent.trim() === 'Remove this pack' && b.offsetParent) }));
    await calm();
    await wait(1500);
    await E.ready();
    await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]') && !!sr.querySelector('[data-bar="main"] button')`), 10000);
    await wait(500);
    const gear = (await appIcon('settings')) ?? '';
    const glass = (await barIcon('Search')) ?? '';
    const want = (n) => builtIns[id].icons[n][0].slice(0, 24);
    r.note(`${builtIns[id].name} chosen: the app and the PDF bar draw it (its maker and licence shown; a built-in pack cannot be removed)`, gear.includes(want('settings')) && glass.includes(want('search')) && /fill="currentColor"/.test(glass) && new RegExp(`${builtIns[id].author}.*MIT`).test(info.info) && !info.remove, { info, gear: gear.slice(0, 50), glass: glass.slice(0, 50) });
  }
  // a pack of one's own may not take a built-in pack's name
  const fakeFluent = path.join(h.work, 'fake-fluent.json');
  fs.writeFileSync(fakeFluent, JSON.stringify({ 'lampnote-icon-pack': 1, name: 'Fluent', icons: { search: ['M4 4h16v16H4z'] } }));
  await openSettingsLook();
  await clearToasts();
  await pick(fakeFluent);
  await press('Add from a file…');
  await E.until(async () => (await toasts()).length > 0, 4000);
  const nameRefused = (await toasts()).join(' ');
  r.note('…and a pack of one\'s own named "Fluent" is refused (the built-in one stays)', /built in/.test(nameRefused) && !fs.existsSync(path.join(h.userData, 'icon-packs', 'fluent.json')), nameRefused.slice(0, 140));
  await choosePack('lucide');
  await calm();
  await wait(1500);
  if (!process.env.LAMPNOTE_EXE) r.note('the licences of the Fluent and Phosphor icons ship with the app', ['fluent-icons.txt', 'phosphor-icons.txt'].every((f) => /MIT License/.test(fs.readFileSync(new URL(`../../dist/licenses/${f}`, import.meta.url), 'utf8'))));

  // ================= the reading-mode hint, once
  // (Removing the pack made the viewer again: its bar is waited for, as a person sees it come.)
  await E.ready();
  await E.until(() => E.SR(`return !!sr.querySelector('img[src^="blob:"]') && !!sr.querySelector('[data-bar="main"] button')`), 10000);
  await wait(800);
  await clearToasts();
  // (Through the view, as Alt+R does: the button itself is checked by p42 and p44.)
  const clicked = !!(await E.view('v.readingMode?.(); return true'));
  await wait(600);
  const first = (await toasts()).some((t) => /Reading mode/.test(t));
  const inReading = await L(() => !!document.querySelector('.editor-host.active .epdf-view.reading'));
  await E.view('v.readingMode?.()');
  await wait(400);
  await clearToasts();
  await E.view('v.readingMode?.()');
  await wait(600);
  const second = (await toasts()).some((t) => /Reading mode/.test(t));
  await E.view('v.readingMode?.()');
  r.note('the reading-mode hint is said the first time only', first && !second, { clicked, inReading, first, second });

  // ================= the log's date chip below the value bar; the table's row in a quiet grey
  await h.open('app.log');
  await wait(1200);
  const chipClear = await L(() => {
    const chip = document.querySelector('.editor-host.active .way-here:not([hidden])');
    const vb = document.querySelector('.editor-host.active .vb:not([hidden])');
    if (!chip || !vb) return { chip: !!chip, vb: !!vb };
    const a = chip.getBoundingClientRect(), b = vb.getBoundingClientRect();
    return { overlap: a.top < b.bottom - 1 && b.top < a.bottom - 1 && a.left < b.right && b.left < a.right };
  });
  r.note('the log: the date chip lies below the value bar, not over it', chipClear.overlap === false || chipClear.chip === false, chipClear);
  await h.open('data.csv');
  await wait(1200);
  const tint = await L(() => {
    const row = document.querySelector('.editor-host.active .tv-row.here');
    const bg = row ? getComputedStyle(row).backgroundColor : '';
    const m = bg.match(/[\d.]+/g)?.map(Number) ?? [];
    return { bg, spread: m.length >= 3 ? Math.max(m[0], m[1], m[2]) - Math.min(m[0], m[1], m[2]) : -1 };
  });
  r.note('the table: the row in hand is a quiet grey, not a coloured tint', tint.spread >= 0 && tint.spread < 24, tint);

  r.note('no errors in the window', h.errors.length === 0, h.errors.slice(0, 4));
} catch (err) {
  r.note('the probe ran to its end', false, String(err?.stack ?? err).slice(0, 500));
} finally {
  await h.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
process.exit(r.done() ? 1 : 0);
