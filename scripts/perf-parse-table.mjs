// What does one typed letter cost the parser near a large table? Several places, several set-ups.
//   node scripts/perf-parse-table.mjs
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage, commonmarkLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { markdownExtensions } from '../src/editor/mdExtensions.ts';

const rows = Array.from({ length: 3000 }, (_, i) => `| ${i + 1} | name ${i + 1} | ${(i * 37) % 1000} | note for row ${i + 1} |`).join('\n');
const doc = '# Table\n\n| # | Name | Value | Note |\n| --- | --- | --- | --- |\n' + rows + '\n\nAfter the table.\n\nLast paragraph here.\n';
const afterTable = doc.indexOf('After the table.');
const places = {
  'in the heading above the table': () => 4,
  'in the middle of the paragraph right after the table': () => afterTable + 6,
  'at the end of that paragraph': () => afterTable + 'After the table.'.length,
  'in the paragraph after that': () => doc.indexOf('Last paragraph') + 5,
  'at the very end of the document': (len) => len,
  'in the last row of the table': () => afterTable - 12,
  'in the first row of the table': () => doc.indexOf('| 1 | name 1') + 8,
};
const setups = {
  "the app's set-up (tables, the app's extensions, code languages)": [markdown({ base: markdownLanguage, codeLanguages: languages, extensions: markdownExtensions })],
  'the same without code languages': [markdown({ base: markdownLanguage, extensions: markdownExtensions })],
  'plain Markdown with tables only': [markdown({ base: markdownLanguage })],
};
for (const [setup, ext] of Object.entries(setups)) {
  console.log(setup);
  for (const [name, where] of Object.entries(places)) {
    let state = EditorState.create({ doc, extensions: ext });
    ensureSyntaxTree(state, state.doc.length, 1e9);
    const times = [];
    for (let i = 0; i < 6; i++) {
      const t = performance.now();
      state = state.update({ changes: { from: where(state.doc.length), insert: 'x' } }).state;
      ensureSyntaxTree(state, state.doc.length, 1e9);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    console.log(`   ${times[3].toFixed(1).padStart(6)} ms  one letter ${name}`);
  }
}
