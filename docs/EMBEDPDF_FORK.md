# EmbedPDF in Lampnote: the fork, the switch, the figures

3 Dec 2026, branch `embedpdf-switch` (from `embedpdf-trial`, with `reader` merged in). Version 1.1.1.

The owner decided that EmbedPDF is Lampnote's PDF engine, asked for its faults to be fixed in its own code (it is Apache-2.0), and for the switch to be made only once tests pass and the figures are better. This is what was done, how to work on it, and what was measured. The earlier reports are [EMBEDPDF_TRIAL.md](EMBEDPDF_TRIAL.md) (four rounds of trying it) and [EMBEDPDF_ENGINE_ANALYSIS.md](EMBEDPDF_ENGINE_ANALYSIS.md) (where its time and memory go).

## Short answer

- Lampnote 1.1.1 shows and changes PDFs with EmbedPDF 3.5.0, built from **Lampnote's own fork** of it. Every tool of the viewer is on.
- The PDF.js view of 1.1.0 is still in the app, for going back: `"pdfEngine": "pdfjs"` in `settings.json`. It can be taken out once 1.1.1 has been used for a while.
- Four faults were fixed in EmbedPDF's source, each with tests. Its own test suites pass with the changes (core 1,446, selection 75, web 473, stage 317, interaction 29).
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

**The packed files are not in Git yet** (`.gitignore`): they change at every rebuild while the fork is worked on. Before a release that others should be able to build, either commit them once (8 MB), or publish the fork on GitHub with the packed files as a release and point `package.json` at those addresses. That is the owner's call (nothing is pushed without his word).

## What was changed in EmbedPDF

| # | Fault | Where | Change |
|---|---|---|---|
| 1 | The text layout of every page ever shown stayed in memory (about 1 MB a page; 319 MB after 315 pages) | `@embedpdf/core` (`page-mirror.ts`), `@embedpdf/plugin-selection`, the selection layer of each framework | A page mirror can say how many loaded pages stay while nothing holds them (`keep`), and what shows a page holds it (`hold`). The selection's text geometry keeps 16; the pages on screen and the pages of the selection are held. Reported upstream as issue 1195 |
| 2 | The engine's worker grew to 411 MB while reading and 685 MB after one find through every page, and never gave it back | `@embedpdf/engine` | The engine host already had budgets for parsed pages (384 MB) and decoded pictures (128 MB); nothing passed them from `localEngine()`. Now `localEngine({ memory })` does, through the worker's first message. Lampnote sets 64 MB and 32 MB |
| 3 | Page Down, Page Up and Space did nothing | `@embedpdf/plugin-stage`, the viewer's commands, `@embedpdf/web`, every language pack | Commands `page:screen-down` and `page:screen-up` (nine tenths of the viewport). Space and Enter on a button are left to the button. Reported upstream as issue 1196 |
| 4 | An error was reported when a document closed with a tool in hand ("a state update after the instance closed") | `@embedpdf/core`, `@embedpdf/plugin-interaction` | `PluginContext.isLive()`; the interaction hub asks it before a late cursor update |

Each is a commit of its own on the fork's branch, with tests added to EmbedPDF's own suites. `git log v3.5.0..lampnote` in the fork lists them.

**Not changed, and why.** Opening a file a piece at a time (tried in the trial: slower, no lighter). Pages in the theme's colours inside the engine (see "What is still open").

## The view in Lampnote

`src/kinds/views/pdfViewEmbed.ts`. EmbedPDF draws its own toolbars and panels; Lampnote keeps what is its own around them.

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

**Not carried over from the PDF.js view:** the map strip beside the pages, marker pens on PDF pages, and "pictures keep their own colours" in the theme's page colours (here the whole page is tinted). The viewer's own thumbnails, search panel and comments stand in for the first two.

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
- The four older PDF probes (`p25` to `p28`) are pinned to the PDF.js view, so the way back stays checked.
- The whole set on 3 Dec 2026, with EmbedPDF as the default: 83 of 83 checks of `npm run test:app` and 1,162 of 1,162 probe checks in 40 probes.
- The packaged 1.1.1 (`release/Lampnote-Setup-1.1.1.exe`, SHA-256 beginning B98DBDCC, 144 MB; 1.1.0 was 139 MB): the 83, `p26` (36), `p29` (69) and `p30` (47) against `release/win-unpacked/Lampnote.exe`. The installers of 0.1.1, 1.0.0 and 1.1.0 are untouched.
- Not checked by a probe, for the owner to try: paper coming out of a real printer (the probe stops at the print dialog), "Open with" from Explorer, and how the viewer's own toolbar feels.

## What is still open

1. **Pictures in the theme's page colours.** "Pages in the theme's colours" tints the whole page picture, photographs too. PDF.js left pictures alone. The engine can do the same: recolour the page's pixels in its worker and leave the rectangles of its picture objects. Planned as a setting of the engine, like the memory budgets; about one working session. Upstream issue 679 asks for the same.
2. **Opening a very large file** is 0.45 s slower than with PDF.js. The file is read whole before the first page; upstream issue 860 asks for reading on demand.
3. **Giving memory back from tabs not looked at** (close the viewer of a PDF tab hidden for some minutes with nothing unsaved; build it again when shown). The only way the engine's memory comes back while the app runs.
4. **Taking PDF.js out** (and `pdfView.ts`, `pdfEdit.ts`, the old probes): about 5 MB smaller. After 1.1.1 has been used for a while.
5. **Publishing the fork** and offering the changes upstream as pull requests (the page-mirror change was offered in issue 1195). The owner's call.
6. **Following EmbedPDF's releases.** The fork is at 3.5.0. To move it: rebase the `lampnote` branch onto the new tag, build, run `p29` and `p30`.
