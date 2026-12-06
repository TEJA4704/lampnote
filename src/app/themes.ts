// The built-in themes, in one list. The colours themselves live in
// styles/themes.css (one block per theme, keyed by `id`); this list is what
// the Themes menu, the command palette and the Settings cards are drawn from.
//
// To add a theme: add a block to themes.css (copy one and change the values),
// then add one line here.

export interface ThemeInfo {
  /** The value of data-theme, and the name of the `.theme-<id>` class. */
  id: string;
  name: string;
  /** A few words shown after the name in menus. */
  blurb: string;
  dark: boolean;
  /** For the small preview card in Settings. */
  bg: string;
  fg: string;
  accent: string;
  font: string;
}

const SANS = 'Segoe UI, sans-serif';
const SERIF = 'Georgia, serif';
const MONO = 'Consolas, monospace';

export const THEMES: ThemeInfo[] = [
  // light
  { id: 'paper', name: 'Paper', blurb: 'warm, serif', dark: false, bg: '#f7f2e8', fg: '#2a2622', accent: '#b0522a', font: SERIF },
  { id: 'mist', name: 'Mist', blurb: 'cool, sans', dark: false, bg: '#f5f8fc', fg: '#14243a', accent: '#1f6fb5', font: SANS },
  { id: 'github', name: 'GitHub', blurb: 'like a README', dark: false, bg: '#ffffff', fg: '#1f2328', accent: '#0969da', font: SANS },
  { id: 'chalk', name: 'Chalk', blurb: 'pure white, light headings', dark: false, bg: '#ffffff', fg: '#33383e', accent: '#2b7499', font: SANS },
  { id: 'journal', name: 'Journal', blurb: 'serif text, bold sans headings', dark: false, bg: '#fffdf9', fg: '#2e2e2e', accent: '#1769c2', font: SERIF },
  { id: 'gazette', name: 'Gazette', blurb: 'newspaper', dark: false, bg: '#f3f1ea', fg: '#1c1b19', accent: '#8a1f1f', font: 'Constantia, Cambria, Georgia, serif' },
  { id: 'sepia', name: 'Sepia', blurb: 'old book', dark: false, bg: '#f3e9d2', fg: '#45372a', accent: '#8a5420', font: "'Palatino Linotype', 'Book Antiqua', Georgia, serif" },
  { id: 'blossom', name: 'Blossom', blurb: 'soft rose', dark: false, bg: '#fcf5f4', fg: '#3a2a30', accent: '#b03561', font: SANS },
  { id: 'typewriter', name: 'Typewriter', blurb: 'one fixed-width font', dark: false, bg: '#f7f6f2', fg: '#2a2a28', accent: '#3d5a80', font: MONO },
  // dark
  { id: 'ink', name: 'Ink', blurb: 'dark, calm', dark: true, bg: '#1d1d1b', fg: '#ebe7dd', accent: '#5dcaa5', font: MONO },
  { id: 'github-dark', name: 'GitHub dark', blurb: 'like a README', dark: true, bg: '#0d1117', fg: '#f0f6fc', accent: '#4493f8', font: SANS },
  { id: 'midnight', name: 'Midnight', blurb: 'deep blue', dark: true, bg: '#0f1628', fg: '#dde5f4', accent: '#7aa7f7', font: SANS },
  { id: 'charcoal', name: 'Charcoal', blurb: 'grey with amber', dark: true, bg: '#26282b', fg: '#d9dbde', accent: '#e3a857', font: SANS },
  { id: 'forest', name: 'Forest', blurb: 'dark green, serif', dark: true, bg: '#121c17', fg: '#dbe8df', accent: '#d9b65c', font: SERIF },
  { id: 'dusk', name: 'Dusk', blurb: 'dark violet', dark: true, bg: '#1c1829', fg: '#e7e2f3', accent: '#c59cf2', font: SANS },
];

/** "github-dark" -> "theme.githubDark": the command that switches to a theme. */
export function themeCommandId(id: string): string {
  return 'theme.' + id.replace(/-(\w)/g, (_m, ch: string) => ch.toUpperCase());
}

export function themeById(id: string): ThemeInfo | undefined {
  return THEMES.find((t) => t.id === id);
}
