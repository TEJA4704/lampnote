# Lampnote's UI: calm by default (proposal, 4 December 2026)

The owner's brief: "This session we fully focus on the UI and UX: simple, pleasant, attractive to eye and mind, and not disturbing to eye and mind. Design it and tell me."

Read from screenshots of every main screen as they are today (Markdown, a table, a JSON tree, a log, a book, a PDF, Settings, the command palette), and from the UI sweep of the same morning ([UI_SWEEP_2026-12-04.md](UI_SWEEP_2026-12-04.md)).

## Six rules for every screen

1. **The content gets the room.** Chrome (bars, rails, status) is thin, quiet and the same height everywhere; what is not needed now is not on screen.
2. **One icon family.** Today the app draws Lucide icons and the PDF bar draws EmbedPDF's own (Tabler-like): two line weights and two styles side by side.
3. **One place for each thing.** Started in the sweep (Settings once, and the rest); kept as a rule.
4. **Quiet until needed.** Technical facts (line endings, encoding, line and column) are there on hover, not always. Colour (the accent) marks only what is current or chosen.
5. **Motion that explains, never decorates.** 160 to 220 ms, ease-out, no bounce; things slide from where they live; reduced motion gets a fade.
6. **Same sizes everywhere.** An 8 px grid; UI text at 12, 13 and 14 px; corners of 6 px on controls and 10 px on panels; hairline borders.

## Built (5 December 2026, on the owner's word: "Yes to all and Lucide + icon packs")

- **One icon family.** `src/ui/icons.ts` knows Lampnote's 160 icon names and draws them from the pack in use; Lucide is built in. The PDF viewer's 113 icons are given to it from the same pack (`viewerIcons()`, its `icons` setting), so its bar and the app look alike.
- **Icon packs.** Settings → Look → Icons: the pack, a preview, who made it and its licence; "Add from a file…", "Add from a link…" (https only; a GitHub page address of the file is read as the file), "Remove this pack". A pack is checked before use (path data only, at most 1,000 icons, 2 MB); one that fails is refused with the reason. Format, names and a generator for SVG folders: [ICON_PACKS.md](ICON_PACKS.md), `scripts/make-icon-pack.mjs`. Built-in Fluent and Phosphor packs wait for the owner's go-ahead to download their icon sets (Phosphor 6.5 MB, Fluent 12.9 MB, both MIT), from which the two packs would be made.
- **The sidebar's rail** (44 px, left edge): the sections one under another, the one shown marked; a click on it folds the sidebar, the rail stays; without a folder, only the sections that work without one. The panel's name is at its top.
- **A quiet status bar**: words, reading time, the page, Saved; the details while the pointer is on it, or always (Settings → File details in the status bar).
- **The chrome**: the tab row 3 px lower, the view switch (Write, Read, Source…) on it.
- **The smaller things**: the log's date chip below the value bar; the command palette with the last six commands first and groups in a quieter colour; Settings with its sections listed and a search; the reading-mode and full-screen hints said once; the table's row in hand in a quiet grey.
- Checked by `p45-calm-ui` (20 checks).

## Done on 4 December

- **The PDF's tools in the main bar itself**, no Edit button (as asked).
- **Reading mode and full screen: the bar glides** over the pages (in 160 to 180 ms, and the pages never move or redraw).

## Proposed (each needs the owner's yes)

### 1. Icons: one family, and icon packs

- **Default: Lucide everywhere** (recommended). It is already the app's family (soft, rounded 2 px lines, 1,600+ icons, ISC licence). The PDF viewer takes icons of ours as 24 × 24 path data (`icons` in its config: how Default size got its icon today), so its ~60 icons can be redrawn from Lucide and the two styles become one.
- **Icon packs, chosen in Settings → Look** (optional). Built in: Lucide (soft lines, the default), Fluent (Microsoft's Windows 11 icons, line and filled, MIT: looks native on Windows), Phosphor (six weights from thin to duotone, MIT). Each pack is one small file mapping Lampnote's ~120 icon names to path data, with its name, author and licence; Settings shows a preview and the licence. Packs can be added by the person: a file dropped in the themes folder, or "Install from a link" (a GitHub address), the same way as themes. A pack is drawings only (no code), so it cannot do harm; a pack missing an icon falls back to Lucide's.
- **Not possible:** Apple's SF Symbols and iOS icons. Apple licenses them for apps on Apple's own platforms only, so a Windows app may not ship them. Remix Icon changed to its own licence in January 2026 (to be read before any use).
- **"Glass"** is a look (see-through, blurred bars and menus), not an icon set. It could be an optional theme effect, off by default: blur behind text is the opposite of calm for many eyes.

### 2. The sidebar: a slim vertical rail

Today nine small icons sit in a row at the top of the sidebar (folder, outline, sync, search, links, tags, history, pages, Git): hard to hit, harder to tell apart. Proposed: a **rail 44 px wide on the left edge**, icons one under another with their name on hover, the current one marked; the panel opens beside it and closes when its icon is clicked again. With no folder open the rail shows only what works without one, and the start screen offers "Open a folder". (This answers the open question "sidebar icons vertical or horizontal": vertical.)

### 3. The status bar: what a person needs

Today: `Markdown · 45 words · 1 min read · Line 1, column 1 … Saved · LF · 100% · UTF-8`. Proposed, by default: `45 words · 1 min read … Saved` (a PDF: `Page 9 of 42 … Saved`). The kind of file, line and column, line endings, encoding and window zoom appear when the pointer rests on the status bar, or always with "Show file details" in Settings.

### 4. The three rows of chrome

Title bar (menus, file name, view switch, three icons), tab row, then the file's own bar: three rows, about 150 px. Proposed: the same three rows, each a little lower (40, 34 and 44 px), one background for the title bar and the tabs (no line between them), hairline borders, and the view switch (Write, Read, Source) moved onto the tab row beside the file it belongs to.

### 5. Smaller things the screenshots show

- **The log's date chip lies over the value bar's text** (on the right of the value bar). To fix with the next change.
- **Command palette:** the most recently used commands first, group names in a quieter colour, an icon beside each.
- **Settings:** a list of its sections on the left (Look, Writing, Files, PDFs, AI, Keys) and a search box; a theme previewed by resting the pointer on it.
- **Messages (toasts):** shorter, shown once per session for hints such as "Reading mode: only the pages…".
- **Tables:** a selected row tinted more lightly (the rose tint reads as an error on some themes).

## Decisions for the owner

1. The icon direction: Lucide everywhere (recommended), Fluent everywhere, or icon packs with Lucide as the default.
2. The sidebar rail: yes or no.
3. The quiet status bar: yes or no.
4. The order of the work, if all are yes: icons, then sidebar, status bar and chrome, then the smaller things; each checked with the real mouse as in the sweep, and shown in screenshots before anything is published.

## Sources on licences

- Remix Icon's new licence from v4.9.0, January 2026: <https://github.com/Remix-Design/remixicon>
- SF Symbols for Apple platforms only (Apple Developer Forums): <https://developer.apple.com/forums/thread/757407>
- Fluent system icons, MIT: <https://github.com/microsoft/fluentui-system-icons> and <https://fluent2.microsoft.design/iconography>
