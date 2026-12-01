// How long does the Markdown parser need after one typed letter in a large document?
// Runs the editor's own parser set-up outside the app, so that the parser can be timed alone.
//   node scripts/perf-parse.mjs
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, syntaxTree, forceParsing } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { markdownExtensions } from '../src/editor/mdExtensions.ts';

const para = 'Lorem ipsum dolor sit amet, **consectetur** adipiscing elit, sed do [eiusmod](https://example.com) tempor incididunt ut labore et dolore magna aliqua. ';
const book = '# Book\n\n' + Array.from({ length: 900 }, (_, s) => `## Section ${s + 1}\n\n` + Array.from({ length: 12 }, (_, p) => para.repeat(3) + `(${s + 1}.${p + 1})`).join('\n\n')).join('\n\n') + '\n';

function run(label, extensions) {
  let state = EditorState.create({ doc: book, extensions: [markdown({ base: markdownLanguage, extensions })] });
  let t = performance.now();
  ensureSyntaxTree(state, state.doc.length, 1e9);
  const first = performance.now() - t;
  const out = [];
  for (const where of [0.5, 0.5, 0.02, 0.98]) {
    const pos = Math.floor(state.doc.length * where);
    state = state.update({ changes: { from: pos, insert: 'x' } }).state;
    const partial = syntaxTree(state).length;
    t = performance.now();
    const tree = ensureSyntaxTree(state, state.doc.length, 1e9);
    out.push(`${Math.round(where * 100)}%: ${(performance.now() - t).toFixed(0)} ms (tree had ${Math.round((partial / state.doc.length) * 100)}% right after the edit, ${tree.length === state.doc.length ? 'complete' : 'NOT complete'} now)`);
  }
  console.log(`${label}\n  first full parse ${first.toFixed(0)} ms\n  after one letter at  ${out.join('\n  after one letter at  ')}`);
}
run('with the app\'s own Markdown extensions', markdownExtensions);
run('plain Markdown, no extensions', []);
for (const ext of markdownExtensions) run('only: ' + (ext.defineNodes?.map((n) => (typeof n === 'string' ? n : n.name)).join(',') ?? '?'), [ext]);
