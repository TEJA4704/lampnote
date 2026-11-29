// Shared editor configuration: which view mode is active, how visible the
// Markdown symbols are, and what the editor needs to know about its document.

import { EditorState, Facet, StateEffect } from '@codemirror/state';
import type { Text } from '@codemirror/state';
import type { SyntaxLevel } from '../app/settings';
import { scan, type ScanResult } from '../core/scan';
import type { AssetResolver } from '../render/blocks';

export type PreviewMode = 'live' | 'read' | 'source';

export const previewMode = Facet.define<PreviewMode, PreviewMode>({
  combine: (v) => (v.length ? v[0] : 'live'),
});

export const syntaxLevel = Facet.define<SyntaxLevel, SyntaxLevel>({
  combine: (v) => (v.length ? v[0] : 'hidden'),
});

export interface DocContext {
  path: string | null;
  resolveAsset: AssetResolver;
  openLink(href: string): void;
  openWiki(target: string): void;
  /** Bumped when the theme changes so diagrams re-render with new colours. */
  themeKey(): string;
}

const emptyContext: DocContext = {
  path: null,
  resolveAsset: () => null,
  openLink: () => {},
  openWiki: () => {},
  themeKey: () => '',
};

export const docContext = Facet.define<DocContext, DocContext>({
  combine: (v) => (v.length ? v[0] : emptyContext),
});

/** Ask the preview layers to rebuild (after a theme or setting change). */
export const refreshPreview = StateEffect.define<null>();

const scanCache = new WeakMap<Text, ScanResult>();

/** Structure of the document (headings, links, sections). Cached per text. */
export function scanOf(state: EditorState): ScanResult {
  let r = scanCache.get(state.doc);
  if (!r) {
    r = scan(state.doc.toString());
    scanCache.set(state.doc, r);
  }
  return r;
}

export function selTouches(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) {
    if (r.from <= to && r.to >= from) return true;
  }
  return false;
}
