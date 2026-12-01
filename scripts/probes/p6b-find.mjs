// Probe: Find with an emoji, with accents written two ways, and with right-to-left text.
import { launch, report, wait } from '../lib/launch.mjs';
const r = report('find with unusual characters');
const flag = '\u{1F1EE}\u{1F1F3}';
const doc = `# Find\n\nA flag ${flag} here.\n\nCafé one, café two.\n\nשלום עולם.\n\nతెలుగు వచనం ఇక్కడ.\n`;
const h = await launch({ files: { 'f.md': doc }, open: 'f.md', scale: 1.25 });
const find = async (what) => {
  await h.caret(0);
  await h.page.keyboard.press('Control+f');
  await wait(300);
  const field = await h.page.$('.cm-search input[name="search"], .cm-search input');
  await field.fill(what);
  await h.page.keyboard.press('Shift'); // the search box takes its text when a key is released, as after real typing
  await h.page.keyboard.press('Enter');
  await wait(250);
  const s = await h.sel();
  await h.page.keyboard.press('Escape');
  await wait(200);
  return s.text;
};
try {
  r.note('Find finds an emoji flag', (await find(flag)) === flag);
  r.note('Find finds a Hebrew word', (await find('עולם')) === 'עולם');
  r.note('Find finds a Telugu word', (await find('వచనం')) === 'వచనం');
  const one = await find('café');
  r.note('Find for "café" finds a café, whichever way the accent is written', one.normalize('NFC').toLowerCase() === 'café', JSON.stringify(one) + (one.length === 5 ? ' (the two-character spelling)' : ' (the one-character spelling)'));
  r.note('finding changed nothing', (await h.text()) === doc);
} finally {
  await Promise.race([h.close(), wait(8000)]);
}
r.done();
process.exit(0);
