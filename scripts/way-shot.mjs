// Pictures of the "never lost" tools, for looking at them.
//   npm run build && node scripts/way-shot.mjs
import { launch, wait } from './lib/launch.mjs';

const para = (s, i) => `${s} paragraph ${i}: the quick brown fox jumps over the lazy dog, and then it rests a while by the river.`;
const md = ['# Guide', '', 'Intro text.', '', '## Alpha', '', ...Array.from({ length: 40 }, (_, i) => para('Alpha', i) + '\n'), '## Beta', '', ...Array.from({ length: 40 }, (_, i) => para('Beta', i) + '\n'), '### Beta details', '', ...Array.from({ length: 30 }, (_, i) => para('Detail', i) + '\n'), '## Gamma', '', ...Array.from({ length: 40 }, (_, i) => para('Gamma', i) + '\n')].join('\n');
const h = await launch({ files: { 'guide.md': md }, open: 'guide.md', scale: 1.25, settings: { textWidth: 'wide', autosave: false } });
try {
  await h.caret('Beta paragraph 3');
  await h.page.keyboard.press('Control+F2');
  await h.caret('fox');
  await h.page.keyboard.press('Control+Alt+h');
  await h.page.evaluate(() => {
    const d = window.__lampnote.active();
    const at = d.view.state.doc.toString().indexOf('Detail paragraph 12');
    d.view.scrollDOM.scrollTop = d.view.lineBlockAt(at).top;
  });
  await wait(800);
  await h.shot('way-markdown');
  await h.page.keyboard.press('Control+Alt+\\');
  await wait(800);
  await h.shot('way-split');
  console.log('errors:', JSON.stringify(h.errors.slice(0, 5)));
} finally {
  await h.close();
}
process.exit(0);
