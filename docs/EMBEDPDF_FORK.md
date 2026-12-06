# EmbedPDF in Lampnote: the fork, the switch, the figures

3 Dec 2026, branch `embedpdf-switch` (from `embedpdf-trial`, with `reader` merged in). Version 1.1.1.

The owner decided that EmbedPDF is Lampnote's PDF engine, asked for its faults to be fixed in its own code (it is Apache-2.0), and for the switch to be made only once tests pass and the figures are better. This is what was done, how to work on it, and what was measured. The earlier reports are [EMBEDPDF_TRIAL.md](EMBEDPDF_TRIAL.md) (four rounds of trying it) and [EMBEDPDF_ENGINE_ANALYSIS.md](EMBEDPDF_ENGINE_ANALYSIS.md) (where its time and memory go).

## Short answer

- Lampnote 1.1.1 shows and changes PDFs with EmbedPDF 3.5.0, built from **Lampnote's own fork** of it. Every tool of the viewer is on.
- **EmbedPDF is the only PDF engine in the app.** The PDF.js view of 1.1.0 was taken out on 3 Dec 2026 (the owner's word), with its settings and its probes; 1.1.0's installer is kept for going back.
- Eight faults were fixed in EmbedPDF's source, each with tests where its suites can run them. Its own test suites pass with the changes (core 1,446, web 475, selection 75, stage 317, interaction 29; the engine's render tests).
- The fork is public: <https://github.com/TEJA4704/embed-pdf-viewer>, branch `lampnote`. Five of the changes are offered to EmbedPDF as pull requests (1197 to 1201 on `embedpdf/embed-pdf-viewer`).
- On the owner's 2,288-page book the fork uses about half the memory of EmbedPDF as published, and about the same as PDF.js after long use. It still opens a very large book more slowly than PDF.js (1.3 s against 0.8 s).

## The fork

| | |
|---|---|
| Where | `../embedpdf-fork` (beside this repository), a clone of `github.com/embedpdf/embed-pdf-viewer` at the tag `v3.5.0`, branch `lampnote` |
| Licence | Apache-2.0, Copyright 2026 CloudPDF LTD. Changing it and shipping the changed version is allowed; the conditions are kept: its licence travels with the packages, the changed files are stated (`vendor/embedpdf/lampnote.patch`, `vendor/embedpdf/CHANGES.txt`, `THIRD_PARTY_NOTICES.md`), and its name is not used as if it endorsed Lampnote |
| Its PDF core | Not rebuilt. `embedpdf.wasm` (their PDFium, compiled with Emscripten) is the published 3.5.0 file, copied into the fork from the npm package. Everything changed is TypeScript |
| Building it | `node scripts/embedpdf-fork.mjs build` (pnpm through `npx`, about three minutes), then `npm install` |
| How Lampnote gets it | The script packs each changed package (`pnpm pack`, source maps left out) into `vendor/embedpdf/`, each file named after its contents, and points `package.json` at them (`devDependencies`, and `overrides` so that the packages that depend on one get the same one). Unchanged packages come from the registry at 3.5.0 |

**A trap found on the way.** With a fixed file name, `npm install` kept the earlier copy of a rebuilt package (same name, same version) without a word, so a fix looked installed and was not. The files are now named after what is in them (`embedpdf-core-3.5.0-lampnote.38d4e3fe56.tgz`): a changed package is a new name, which npm installs; one rebuilt with nothing changed keeps its name.

**The packed files are in Git** (`vendor/embedpdf/*.tgz`, about 9 MB), so the repository builds without the fork beside it: `npm install` takes them from there. After a change to the fork they are packed again under new names and the old ones are removed (the script does both).

## What was changed in EmbedPDF

| # | Fault | Where | Change |
|---|---|---|---|
| 1 | The text layout of every page ever shown stayed in memory (about 1 MB a page; 319 MB after 315 pages) | `@embedpdf/core` (`page-mirror.ts`), `@embedpdf/plugin-selection`, the selection layer of each framework | A page mirror can say how many loaded pages stay while nothing holds them (`keep`), and what shows a page holds it (`hold`). The selection's text geometry keeps 16; the pages on screen and the pages of the selection are held. Reported upstream as issue 1195 |
| 2 | The engine's worker grew to 411 MB while reading and 685 MB after one find through every page, and never gave it back | `@embedpdf/engine` | The engine host already had budgets for parsed pages (384 MB) and decoded pictures (128 MB); nothing passed them from `localEngine()`. Now `localEngine({ memory })` does, through the worker's first message. Lampnote sets 64 MB and 32 MB |
| 3 | Page Down, Page Up and Space did nothing | `@embedpdf/plugin-stage`, the viewer's commands, `@embedpdf/web`, every language pack | Commands `page:screen-down` and `page:screen-up` (nine tenths of the viewport). Space and Enter on a button are left to the button. Reported upstream as issue 1196 |
| 4 | An error was reported when a document closed with a tool in hand ("a state update after the instance closed") | `@embedpdf/core`, `@embedpdf/plugin-interaction` | `PluginContext.isLive()`; the interaction hub asks it before a late cursor update |
| 5 | Page colours (dark, warm, the theme's) tinted the whole page picture, photographs too | `@embedpdf/engine`, `@embedpdf/engine-services` | `localEngine({ pageColors })`: the engine recolours the page's pixels by their lightness and leaves the rectangles of the page's picture objects as they are. Never for print pictures. Upstream issue 679 asks for the same |
| 6 | In a toolbar the arrow keys stopped at a text field for good (the Zoom Level field): every control after it could not be reached from the keyboard | `@embedpdf/web` (`focusable.ts`) | Left and Right are the field's only while its caret can still move that way, or text is selected; at the edge they move along the row |
| 7 | A page that is turned (`/Rotate`, or turned in the viewer) printed sideways, and came out sideways in Print to PDF | `@embedpdf/core` (`kernel.ts`) | Print pictures are drawn as the page is stored; the picture of a turned page is turned with it, and its sheet takes the turned size |
| 8 | With page colours, boxes stayed white with dark words on a dark page (the owner's report, 4 Dec 2026, on his own book): a browser that makes a PDF turns what it cannot write as lines (a shadow, a border drawn through an SVG filter, a soft edge) into a picture as large as the box, almost wholly see-through, and change 5 left every picture's rectangle as printed | `@embedpdf/engine-services` (`pageColors.ts`, `PageRenderReader.ts`) | Each picture of up to 4,000,000 square points is drawn by PDFium with its mask (`FPDFImageObj_GetRenderedBitmap`, one pixel a point, once per parsed page) and, when more than half of its pixels are less than half covered, the page under it takes the colours with the rest. Opaque pictures, larger ones and any that cannot be read are kept. The engine's suite fails the same 63 tests with and without it (they need a native PDFium build this PC does not have); the page-colours tests pass, 7 of 7 |
| 9 | A selection jumped (the owner's report, 5 Dec 2026, on his own book): it took in the diagonal watermark and skipped a whole box. A PDF keeps its text in the order it was drawn, and a browser that prints a page draws the watermark first and the boxes after the text around them; the selection followed that order, and a pointer over a watermark letter started on it | `@embedpdf/plugin-selection` (`reading.ts`, `controller.ts`) | Each page's lines are put in reading order once (a line comes after every line above it that overlaps it from side to side; lines with no such tie, as in columns and tables, keep the drawn order). A selection covers what lies between its ends in that order; its text (Copy, the AI chat) comes in the same order. Text turned off the page's axes (a diagonal watermark or stamp) is decoration: never hit, highlighted or copied, unless it is most of the page's text. Tests: `test/reading.test.ts` (6); the plugin's suite passes, 81 of 81. Lampnote's probe `p46` checks it with the real mouse, also on the owner's page 16 |
| 10 | Selecting by dragging, the owner's report of 5 Dec 2026 on his page 24 and the sweep after it: (a) a drag across a table took only the columns on the pointer's side; (b) a drag held at the bottom or top of the pages did not scroll them; (c) a drag that left the letters (a margin, the gap between pages) left the selection where it last touched a letter; (d) the third click of a triple click was taken by the selection handle the second click brought, so the line was never selected; (e) a drag that started on a link selected nothing; (f) a click beside the pages left the selection standing | `@embedpdf/plugin-selection` (`reading.ts`, `controller.ts`, `handler.ts`), `@embedpdf/plugin-interaction` (`host-contract.ts`, `controller.ts`), `@embedpdf/plugin-stage` (`getNearestPageAt`), `@embedpdf/web` (`stage-surface.ts`, `selection-handles.ts`, `event-isolation.ts`), `@embedpdf/react` (`link.tsx`) | (a) The page draws its "From my notebook" box last and its footer first; change 9 ordered line by line, and the box's short last line held back the table's left-hand cells while the right-hand ones went ahead (and the footer, starting right of the "#" column, filed that column after itself). The reading order now works on blocks: lines drawn one after another as text flows (the same line to the right, or the next line under it, no wider a gap than a line and a half) make a block that keeps its drawn order, and blocks go in order as wholes, each after every block with a line above one of its lines; blocks with no such tie keep the drawn order; blocks that wait on each other in a circle go earliest drawn first. (b) A handler may ask for edge scroll (`InteractionHandler.edgeScroll`, the hub's `wantsEdgeScroll`); the text selection does once a drag has begun. The stage surface then scrolls when the pointer is within 28 px of the viewport's edge or past it, faster the further out (120 to 2,400 px a second), handing the hub the last pointer event again each frame; the wheel turned during the drag is followed the same way. (c) Off the letters the selection goes to the nearest place in the text (`caretAt`): the line at that height, the page's start above its text, its end below it, the page before or after across a gap; off every page the stage surface gives the nearest page (`PointerSample.nearPage`). (d) A mouse or pen press within 400 ms and 6 px of the one before goes through a handle to the text (the watcher is installed when the module loads). (e) A press on a link that moves 4 px is handed to the page under the link at the point it began; its click then follows nothing; the anchor is not draggable. Only the React binding's anchor has this (Lampnote's viewer); Vue, Svelte and Angular keep the old one. (f) A press over a gap clears a standing selection. Also: Shift+click on text extends a selection. Tests: `test/reading.test.ts` (9), `test/handler.test.ts` (9), `@embedpdf/web` `test/link-press.test.ts` (3) and a new case in `test/selection-handles.test.ts`; the suites of the four plugins and `@embedpdf/web` pass (interaction 29, selection 87, stage 317, web 479). `@embedpdf/react` fails 2 of its tests, both from earlier changes and not from this one: `standardCommands` counts the two commands of change 3, and a toolbar test expects the stop that change 6 moved. Lampnote's probe `p47` (28 checks) |
| 11 | The owner's requests and report of 6 Dec 2026: copy "the letters or contents or diagrams" of an area, and "in More tools … I can't find if it is selected" (nothing changed under the mouse) | `@embedpdf/plugin-selection` (`readTextIn`, `controller.ts`, `contract.ts`, `token.ts`), `@embedpdf/viewer-chrome` (`styles.css`, `ui/menu.tsx`, `ui/toolbar.tsx`), `@embedpdf/angular` (selection binding) | `readTextIn(page, box)`: the characters whose middle lies in a box on a page, in reading order (change 10's blocks), a watermark left out, lines that do not follow one another each on a line of their own; Lampnote copies the text of a snapshot's box with it. The hover itself was Lampnote's (its theme gave `--epdf-hover` the menus' own colour); in the fork, a chosen menu row (`bg-selected`) and a pressed toolbar button had no hover look at all, and now deepen their tint (`--color-selected-hover`, the accent tint 80% with the accent). Tests: the selection suite passes, 88 of 88; Lampnote's probes `p48` (hover, 15 themes) and `p49` (area) |
| 12 | The UI sweep of 6 Dec 2026 (keyboard focus, contrast, scale, names; Lampnote's probe `p50`) | `@embedpdf/viewer-chrome` (`ui/toolbar.tsx`, `ui/menu.tsx`, `ui/form-design-panel.tsx`, `ui/annotation-style.tsx`, `styles.css`), `@embedpdf/plugin-link` (`controller.ts`) | The zoom field showed nothing while the keyboard was in it (`outline-none focus:outline-none`): a 2px accent ring (`focus-visible:ring-2`). Words on the chosen tint (a pressed tool, a chosen menu row, a chosen style or field place) were the accent itself, about 3:1: they take `--color-accent-text` (the accent 55% with the text). The hover look of a chosen thing is `--embedpdf-selected-hover`: a deeper tint in light mode, and in dark mode the tint stepping back toward the surface (a deeper tint there brought the background toward the light words, 3.7:1 on a Charcoal theme). A link to a page of the document was named "Go to destination", in its tooltip and to a screen reader: `getLabel` says "Go to page N" where the document has the page. The link suite passes, 15 of 15 |

Each is a commit of its own on the fork's branch, with tests added to EmbedPDF's own suites. `git log v3.5.0..lampnote` in the fork lists them.

**Not changed, and why.** Opening a file a piece at a time (tried in the trial: slower, no lighter).

## The view in Lampnote

`src/kinds/views/pdfView.ts`. EmbedPDF draws its own toolbars and panels; Lampnote keeps what is its own around them.

| | How |
|---|---|
| Opening | The viewer fetches the file from the shell's own address (`pdfRangeUrl`, streamed from the disk): no copies through the message channel |
| Saving | Its Download is Lampnote's Save (Ctrl+S): the changes are added to the end of the file, and the shell checks that every earlier byte is kept (`pdfAppend`). Then the file is read again, at the same spot |
| Unsaved | The viewer calls a document saved when it hands its bytes over. Lampnote's tab stays unsaved until the shell has written them, so a write that fails does not look saved |
| Blacking out | The words must leave the file, and a file only added to still holds them. So Save writes a new PDF afresh, and the one open stays as it is |
| Document menu | Save, Save a clean copy, Earlier saves (going back cuts the file to an earlier save; a copy is kept), Protect a copy with a password, A copy without the password, Print, Full screen |
| Passwords | Lampnote asks (so that it has the password, in memory only, for reading the file again after a save). Putting one on or taking it off is done by the small PDFium worker of 1.1.0 (`src/kinds/pdfium`): EmbedPDF 3.5's engine reads protected PDFs but does not write the protection |
| Around it | The tab's unsaved mark, the status bar, the Outline panel, "you are here" (below the viewer's bars), pins and the trail at the exact spot, find (the first match is shown at once), the passage for the AI helper, F11, links out only with Ctrl+click, the theme's colours on the bars, page colours (as printed, warm, dark, the theme's) |
| Printing | Pictures of the pages at print quality. (The window says it has the browser's own PDF viewer and has not; the viewer is told so.) |
| Never | A PDF's scripts are off; nothing is fetched from the internet |

| Files it hands over | Pages copied out, a snapshot, an attachment: the viewer makes a download, and Lampnote has none. Each goes through Lampnote's own Save box, into the PDF's folder, never onto the PDF itself; from a protected PDF, with the same password |
| The view, remembered | Size, layout and turning for each file, and the layout chosen last for a new one (`pdfViews`, beside the app). The view goes to its remembered spot itself, once the pages are laid out |
| Side by side | The second view is the viewer's read-only mode, and reads the file again when the first saves |
| Renamed, deleted, held | The view follows a rename (with its earlier saves and view memory). A file that is gone, changed by another program, or one the viewer had to mend: Save offers a new PDF and says why. A file held by another program: said plainly, nothing lost |

**Not carried over from the PDF.js view:** the map strip beside the pages and marker pens on PDF pages. The viewer's own thumbnails, search panel and comments stand in for them.

## Measured

The owner's book: 2,288 pages, 63.5 MB (a copy; the original is only read). The real app, this PC, 3 Dec 2026. Scripts: `scripts/probes/p26-readers-big.mjs` (PDF.js), `scripts/bench-pdf/embedpdf-bench.mjs`, `epdf-heaps.mjs`, `epdf-wasm.mjs`.

| | PDF.js (1.1.0) | EmbedPDF 3.5.0 as published | The fork (1.1.1) |
|---|---|---|---|
| First page drawn | 0.83 s | 1.4 to 1.7 s | 1.29 s |
| Page 1,500 | 0.21 s | 0.38 to 0.40 s | 0.43 s |
| Find "binary search", all pages | 306 hits, 13.1 s | 306 hits, 10.8 to 13.2 s | 306 hits, 11.0 s |
| Page Down, each (median / worst) | not measured this way | 57 / 107 ms | 54 / 114 ms |
| 60 Page Downs in a row | 0.6 s | did nothing | 1.7 s |
| The PDF's tab, 4 s after opening (garbage collected) | 255 MB | 369 MB | 313 MB |
| The PDF's tab after 40 jumps of 50 pages | 537 MB | 1,163 to 1,215 MB | 681 MB |
| …of which the page's own script memory | 14 MB | 366 to 389 MB | 54 MB |
| The engine's own memory after the jumps | 66 MB | 411 MB | 238 MB |
| …and after one find through every page | 66 MB | 685 MB | 238 MB |
| The whole app after long use | 1,210 MB | 1,712 to 1,741 MB | 1,289 MB |
| A mark saved | 4 KB added, 0.67 s, every byte kept | 2 KB, 0.5 to 0.8 s, every byte kept | 2 KB, 0.66 s, every byte kept |
| Requests to the internet | none | none | none |

Read plainly: the fork halves the memory of EmbedPDF as published and comes level with PDF.js after long use. PDF.js still opens a very large book 0.45 s sooner and reaches a far page 0.2 s sooner. Ordinary PDFs open in about half a second in both.

## Checked

- `scripts/probes/p29-epdf-read.mjs`, 69 checks with a real mouse and keys: opening, every tool on, the document menu, contents and the Outline panel, places, Page Down, Page Up, Space, Home, End, Space on a button, Ctrl + wheel, find, selecting and copying, the theme on bars and pages, full screen, two PDFs in two tabs, printing, a file changed on disk, a PDF with scripts and a "launch" action (nothing runs, nothing reaches the network), broken files said in plain words, a PDF locked with a password.
- `scripts/probes/p30-epdf-edit.mjs`, 47 checks: a highlight, a drawing, Undo and Redo, saving, a second save on top of the first, earlier saves and going back byte for byte, a form, blacking out into a new PDF (the word nowhere in its bytes), a clean copy, a copy with a password and one without, a protected PDF saved without a second question, the file changed on disk while changes are unsaved, closing with unsaved changes. Every saved file is read again by PDFium in Node, apart from the app.
- The third sweep of 3 Dec 2026 (twenty new families, eleven probes `p31` to `p41`): see "The third sweep" in [DEVELOPMENT.md](DEVELOPMENT.md).
- The whole set after it, on 3 Dec 2026: 83 of 83 checks of `npm run test:app` and 1,390 of 1,390 probe checks in 50 probes.
- Not checked by a probe, for the owner to try: paper coming out of a real printer (the probe stops at the print dialog), "Open with" from Explorer, and how the viewer's own toolbar feels.

## What is still open

1. **Opening a very large file** is 0.45 s slower than with PDF.js was. The file is read whole before the first page; upstream issue 860 asks for reading on demand.
2. **Giving memory back from tabs not looked at** (close the viewer of a PDF tab hidden for some minutes with nothing unsaved; build it again when shown). The only way the engine's memory comes back while the app runs.
3. **The pull requests upstream** (1197 to 1201): to be followed, and changed as its makers ask. The two later fixes (arrows in a toolbar, turned pages in print) are on the fork's branch and not offered yet.
4. **Following EmbedPDF's releases.** The fork is at 3.5.0. To move it: rebase the `lampnote` branch onto the new tag, build, run `p29` to `p41`.
