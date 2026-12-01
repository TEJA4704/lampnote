// Builds one editor (CodeMirror 6) for one document and exposes the handful
// of switches the app needs: view mode, settings, review mode.

import { Compartment, EditorState, Extension, StateEffect } from '@codemirror/state';
import {
  EditorView, crosshairCursor, drawSelection, dropCursor, keymap, lineNumbers, placeholder, rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo } from '@codemirror/commands';
import {
  HighlightStyle, bracketMatching, codeFolding, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting,
} from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { search, searchKeymap } from '@codemirror/search';
import { unifiedMergeView } from '@codemirror/merge';
import { tags as t } from '@lezer/highlight';
import { settings } from '../app/settings';
import type { EolInfo } from '../core/fidelity';
import { markdownExtensions } from './mdExtensions';
import { DocContext, PreviewMode, docContext, previewMode, refreshPreview, syntaxLevel } from './context';
import { livePreview } from './livePreview';
import { tightSelection } from './selectionLayer';
import { anchorField, eolField, eolStateFor, focusMode, freshField, narrowField, originField, sectionNumbers, typewriterMode } from './extras';
import { completionSources } from './complete';
import { pasteAndDrop } from './paste';
import {
  insertCodeBlock, insertLink, insertMathBlock, insertTable, setHeading, shiftHeading, toggleLinePrefix, toggleTaskDone, toggleWrap,
} from './format';

const codeHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: 'var(--code-string)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: 'var(--code-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: 'var(--code-function)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--code-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--code-property)' },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: 'var(--code-punct)' },
  { tag: [t.meta, t.annotation, t.processingInstruction], color: 'var(--code-comment)' },
  { tag: t.invalid, color: 'var(--danger)' },
]);

const sourceHighlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: '600', color: 'var(--text)' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: t.monospace, color: 'var(--code-string)' },
  { tag: t.quote, color: 'var(--muted)' },
  { tag: [t.contentSeparator, t.labelName], color: 'var(--muted)' },
]);

export interface EditorOptions {
  parent: HTMLElement;
  text: string; // already normalised to "\n"
  eol: EolInfo;
  mode: PreviewMode;
  context: DocContext;
  onUpdate(update: { docChanged: boolean; selectionSet: boolean; focusChanged: boolean; userEdit: boolean }): void;
}

export interface EditorHandle {
  view: EditorView;
  mode: PreviewMode;
  setMode(mode: PreviewMode): void;
  applySettings(): void;
  setContext(ctx: DocContext): void;
  refresh(): void;
  startReview(original: string): void;
  stopReview(): void;
  reviewing: boolean;
  /** A named place where a feature can plug in its own editor extension. */
  setSlot(name: string, ext: Extension): void;
  destroy(): void;
}

let vimLoader: Promise<Extension> | null = null;

export function createEditor(opts: EditorOptions): EditorHandle {
  const comp = {
    mode: new Compartment(),
    syntax: new Compartment(),
    ctx: new Compartment(),
    vim: new Compartment(),
    focus: new Compartment(),
    typewriter: new Compartment(),
    numbers: new Compartment(),
    spell: new Compartment(),
    gutter: new Compartment(),
    review: new Compartment(),
  };

  const modeExt = (mode: PreviewMode): Extension => [
    previewMode.of(mode),
    EditorState.readOnly.of(mode === 'read'),
    EditorView.editable.of(mode !== 'read'),
    mode === 'source' ? syntaxHighlighting(sourceHighlight) : [],
    EditorView.editorAttributes.of({ class: `mode-${mode}` }),
  ];
  const gutterExt = (mode: PreviewMode): Extension => (mode === 'source' && settings.lineNumbersInSource ? [lineNumbers(), foldGutter()] : []);

  const formatKeys = keymap.of([
    { key: 'Mod-b', run: toggleWrap('**') },
    { key: 'Mod-i', run: toggleWrap('*') },
    { key: 'Mod-u', run: toggleWrap('<u>', '</u>') },
    { key: 'Alt-Shift-5', run: toggleWrap('~~') },
    { key: 'Mod-Shift-`', run: toggleWrap('`') },
    { key: 'Mod-Shift-h', run: toggleWrap('==') },
    { key: 'Mod-k', run: insertLink },
    { key: 'Mod-0', run: setHeading(0) },
    { key: 'Mod-1', run: setHeading(1) },
    { key: 'Mod-2', run: setHeading(2) },
    { key: 'Mod-3', run: setHeading(3) },
    { key: 'Mod-4', run: setHeading(4) },
    { key: 'Mod-5', run: setHeading(5) },
    { key: 'Mod-6', run: setHeading(6) },
    { key: 'Mod-=', run: shiftHeading(-1) },
    { key: 'Mod--', run: shiftHeading(1) },
    { key: 'Mod-Shift-k', run: insertCodeBlock },
    { key: 'Mod-Shift-m', run: insertMathBlock },
    { key: 'Mod-Shift-q', run: toggleLinePrefix('quote') },
    { key: 'Mod-Shift-[', run: toggleLinePrefix('number') },
    { key: 'Mod-Shift-]', run: toggleLinePrefix('bullet') },
    { key: 'Mod-Shift-x', run: toggleLinePrefix('task') },
    { key: 'Mod-Enter', run: toggleTaskDone },
    { key: 'Mod-t', run: insertTable },
    // Redo is Ctrl+Y on Windows; many people's fingers know Ctrl+Shift+Z from other programs.
    { key: 'Mod-Shift-z', run: redo, preventDefault: true },
  ]);

  let handle: EditorHandle;

  const state = EditorState.create({
    doc: opts.text,
    extensions: [
      comp.vim.of([]),
      history(),
      drawSelection(),
      tightSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      rectangularSelection(),
      crosshairCursor(),
      indentOnInput(),
      indentUnit.of('  '),
      bracketMatching(),
      closeBrackets(),
      autocompletion({ override: completionSources, icons: false, activateOnTyping: true, maxRenderedOptions: 40 }),
      search({ top: true }),
      codeFolding(),
      markdown({ base: markdownLanguage, codeLanguages: languages, extensions: markdownExtensions, addKeymap: true }),
      syntaxHighlighting(codeHighlight),
      EditorView.lineWrapping,
      eolField.init((s) => eolStateFor(s.doc, opts.eol)),
      originField,
      freshField,
      narrowField,
      anchorField,
      comp.mode.of(modeExt(opts.mode)),
      comp.syntax.of(syntaxLevel.of(settings.syntax)),
      comp.ctx.of(docContext.of(opts.context)),
      livePreview(),
      comp.focus.of(settings.focusMode ? focusMode : []),
      comp.typewriter.of(settings.typewriter ? typewriterMode : []),
      comp.numbers.of(settings.sectionNumbers ? sectionNumbers : []),
      comp.spell.of(EditorView.contentAttributes.of({ spellcheck: String(settings.spellcheck), autocapitalize: 'sentences' })),
      comp.gutter.of(gutterExt(opts.mode)),
      comp.review.of([]),
      formatKeys,
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
      pasteAndDrop(),
      placeholder('Start writing…'),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged && !u.selectionSet && !u.focusChanged) return;
        const userEdit = u.transactions.some((tr) => tr.docChanged && !tr.isUserEvent('external') && !tr.isUserEvent('load'));
        opts.onUpdate({ docChanged: u.docChanged, selectionSet: u.selectionSet, focusChanged: u.focusChanged, userEdit });
      }),
    ],
  });

  const view = new EditorView({ state, parent: opts.parent });

  const applyVim = () => {
    if (!settings.vim) {
      view.dispatch({ effects: comp.vim.reconfigure([]) });
      return;
    }
    vimLoader ??= import('@replit/codemirror-vim').then((m) => m.vim());
    vimLoader.then((ext) => {
      if (settings.vim) view.dispatch({ effects: comp.vim.reconfigure(ext) });
    });
  };

  let modeBeforeReview: PreviewMode | null = null;
  const slots = new Map<string, Compartment>();

  handle = {
    view,
    mode: opts.mode,
    reviewing: false,
    setMode(mode) {
      if (handle.reviewing) return;
      handle.mode = mode;
      view.dispatch({ effects: [comp.mode.reconfigure(modeExt(mode)), comp.gutter.reconfigure(gutterExt(mode))] });
    },
    applySettings() {
      view.dispatch({
        effects: [
          comp.syntax.reconfigure(syntaxLevel.of(settings.syntax)),
          comp.focus.reconfigure(settings.focusMode ? focusMode : []),
          comp.typewriter.reconfigure(settings.typewriter ? typewriterMode : []),
          comp.numbers.reconfigure(settings.sectionNumbers ? sectionNumbers : []),
          comp.spell.reconfigure(EditorView.contentAttributes.of({ spellcheck: String(settings.spellcheck), autocapitalize: 'sentences' })),
          comp.gutter.reconfigure(gutterExt(handle.mode)),
          refreshPreview.of(null),
        ],
      });
      applyVim();
    },
    setContext(ctx) {
      view.dispatch({ effects: comp.ctx.reconfigure(docContext.of(ctx)) });
    },
    refresh() {
      view.dispatch({ effects: refreshPreview.of(null) });
    },
    startReview(original) {
      if (!handle.reviewing) modeBeforeReview = handle.mode;
      handle.reviewing = true;
      handle.mode = 'source';
      view.dispatch({
        effects: [
          comp.mode.reconfigure(modeExt('source')),
          comp.gutter.reconfigure([]),
          comp.review.reconfigure(unifiedMergeView({ original, mergeControls: true, highlightChanges: true, gutter: true })),
        ],
      });
    },
    stopReview() {
      if (!handle.reviewing) return;
      handle.reviewing = false;
      const back = modeBeforeReview ?? 'live';
      modeBeforeReview = null;
      handle.mode = back;
      view.dispatch({ effects: [comp.review.reconfigure([]), comp.mode.reconfigure(modeExt(back)), comp.gutter.reconfigure(gutterExt(back))] });
    },
    setSlot(name, ext) {
      const existing = slots.get(name);
      if (existing) {
        view.dispatch({ effects: existing.reconfigure(ext) });
        return;
      }
      const c = new Compartment();
      slots.set(name, c);
      view.dispatch({ effects: StateEffect.appendConfig.of(c.of(ext)) });
    },
    destroy() {
      view.destroy();
    },
  };

  if (settings.vim) applyVim();
  return handle;
}
