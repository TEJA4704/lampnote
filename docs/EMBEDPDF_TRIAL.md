# EmbedPDF 3.5 as Lampnote's one PDF engine: the trial

2 Dec 2026, branch `embedpdf-trial` (made from `reader`). The owner asked for one engine with all its features on. EmbedPDF released version 3.5 on 1 Dec 2026 (Apache-2.0): a new engine and a complete viewer, one element (`<embedpdf-viewer>`) with every tool built in. This trial puts that viewer in a PDF's tab, behind the setting `pdfEngine: 'embedpdf'` (`src/kinds/views/pdfViewEmbed.ts`), and measures it in the real app on the owner's 2,288-page, 63.5 MB book with `scripts/bench-pdf/embedpdf-trial.mjs` (a copy of the book; the original is only read). PDF.js's figures are from `scripts/probes/p26-readers-big.mjs`, run the same evening on the `reader` branch.

**Second round, the same night:** the owner asked whether EmbedPDF is good apart from its weak points, and how those can be solved. Each one was looked up in EmbedPDF's own documentation and code, and two were fixed in the trial and checked. See "How each weak point can be solved".

## Short answer

Yes: apart from opening very large files and memory, EmbedPDF 3.5 is a good fit. It has every PDF feature Lampnote could want, saves by adding to the end (Lampnote's rule), fetches nothing, keeps a PDF's scripts off, and runs the engine sealed in a worker. Of its weak points, two are now fixed in the trial (Page Down; the theme's colours on pages), one is a matter of wiring with interfaces it already has (Lampnote's own tools), and two (opening speed and memory on very large files) are part of how its engine works and can only be lessened, not removed, from Lampnote's side.

## What it takes to fit

It went in on the first try: Lampnote's security policy already allows what it needs (`'wasm-unsafe-eval'`, workers from the app), it opens from the bytes Lampnote reads, nothing is fetched from the internet, and a PDF's own scripts are off unless switched on (said again in the config). Wired in the trial: the bytes doorway, saving (Ctrl+S replaces its Download and goes through `pdfAppend`, so the rule "only added to the end" is checked by the shell as before), the tab's unsaved mark, the theme's colours on its bars and behind the pages and (second round) on the pages, Page Down, Page Up and Space, the page in the status bar, the trail and pins by page. Not wired yet: the map beside the pages, "you are here", marker pens, Lampnote's find bar, the AI helper's selected passage, side by side.

## Measured on the 2,288-page book

| | PDF.js 6.5 (1.1 as built) | EmbedPDF 3.5 (trial) |
|---|---|---|
| First page drawn | 0.74 s | 1.4 to 1.7 s: reading the file 0.3 s, the engine preparing every page 0.8 s, the first picture 0.6 s |
| A small PDF (3 pages) | | 0.43 s |
| Page 1,500 | 0.21 s | 0.38 to 0.40 s |
| Find "binary search", all pages | 306 hits, 13.2 s | 306 hits, 10.8 to 13.2 s |
| 60 Page Downs | 0.6 s | did nothing at first (not one of its keys); **after the fix** 32 pages in 2.0 s |
| 60 notches of the wheel | | 21 to 53 pages in 3.3 s, each drawn by the time the scroll stopped |
| Memory of the whole app | 393 MB, 1,230 MB after use | 395 MB, 1,005 MB once open, 1,712 to 1,741 MB after use |
| A mark saved | 4 KB added, 0.66 s, every byte kept | 2 KB added, 0.5 to 0.8 s, every byte kept |
| A hostile PDF (opening script, launch and script links) | nothing ran, nothing fetched | nothing ran, nothing fetched |
| Requests to the internet | none | none |
| Pages in the theme's colours | yes; pictures keep their colours | **after the fix** yes: Midnight's #0f1628 and Sepia's #f3e9d2 read off the screen; pictures are tinted too |
| Size added to the app | | 15 MB (about 8 MB net if PDF.js and the old PDFium go) |

## What it would bring

Everything switched on and already drawn by its own toolbar: highlight, underline, strikeout, squiggly, drawing, notes and text boxes, callouts, shapes and arrows, comments with replies, stamps, signatures (drawn, typed, uploaded) and **digital signing and checking** (with a certificate the person holds), filling and **building** forms, blacking out, measuring, a page organiser where every step can be undone, attachments, title and author, editing bookmarks, thumbnails, snapshots, printing. Saving adds to the end by default, as Lampnote requires.

## How each weak point can be solved

| Weak point | Cause (found in its docs and code) | What can be done | State |
|---|---|---|---|
| Page Down did nothing | Its page keys are only →, ←, Home and End | Lampnote adds its own commands: Page Down, Page Up, Space, Shift+Space scroll a screen (`stage.scrollBy`) | **Fixed in the trial**, checked |
| Pages not in the theme's colours | Its rendering has no colour option. Its own PDFium build does contain PDFium's colour-scheme drawing (`FPDF_RenderPageBitmapWithColorScheme_Start`), but its API does not offer it | Now: a duotone filter on the page pictures (the page's lightness mapped onto the theme's text colour and background), put inside the viewer's open shadow root. Exact like PDF.js (pictures untouched) only if EmbedPDF exposes the colour-scheme drawing: a feature request to its makers, or a small change carried by Lampnote | **Fixed in the trial** with the filter; pictures in a page are tinted too |
| Lampnote's own tools | Not wired yet | Its plugins have what is needed: the map (`useScrollMetrics`/`scrollTo`), "you are here" (outline items and the current page), trail and pins at the exact spot (`getViewpoint`, `goToPage(page, { viewpoint })`), the AI helper's passage (selection plugin), side by side (two viewers on a page are supported), find (its own search panel, or Lampnote's find bar driving its search plugin), marker pens (its search highlights, or Lampnote's own layer placed with `pageRectToViewport`; the hardest of these) | About 1.5 to 2 working sessions with the probes |
| Opening very large files is slower | The browser build reads the whole file and prepares every page before the first one shows ("the local engine needs the whole file before the first page shows") | Lessen: the bytes now go to the engine without a copy (no measurable gain: the time is in the engine). Its native Windows build can open a file from disk in pieces (`layerFile`), but it runs outside the browser's sandbox, in a Node process, and would need a bridge to the viewer: not advised. Ask its makers for loading in pieces in the browser build. Small and ordinary PDFs open in under half a second | Not solved; small PDFs unaffected |
| Memory on very large files | The engine keeps the whole file and its prepared pages in its worker until the document closes | Freed when the tab closes. Same routes as above (native build; ask its makers) | Not solved |
| Its own toolbar style | Its viewer draws its own bars | Its layout and theme options: colours already follow Lampnote's theme; bars can move, shrink or lose buttons | A matter of taste |
| Version 3.5 is one day old | | Pin the exact version (done: 3.5.0); wait a few weeks for fixes before a release built on it | Time |
| Size | | +15 MB, about +8 MB net once PDF.js and the old PDFium go | Accept |

## Recommendation

Release 1.1 on PDF.js and PDFium as built and checked (1,046 probe checks, pages in the theme's colours, every Lampnote tool). Move to EmbedPDF 3.5 as the one engine in 1.2: wire Lampnote's tools through its plugins, rewrite the reader probes for it (`p25` to `p28`), keep the two fixes above, and give 3.5 a few weeks of fixes. About two working sessions. Opening very large files will stay slower than with PDF.js (about 1.6 s against 0.7 s on a 2,288-page book) unless EmbedPDF adds loading in pieces; it is worth asking its makers for that and for page colours (posting the request is the owner's call).

## Third round: changing EmbedPDF's own code (same night)

The owner's idea: EmbedPDF is open source, so change its code to fix memory and paging.

**The licence allows it.** EmbedPDF 3.5's engine and viewer are Apache-2.0 (45 packages; 3 are MIT, the fonts are OFL-1.1; "Copyright 2026 CloudPDF LTD"; its PDFium runtime notes "Derived from PDFium"). Apache-2.0 lets anyone change the code and ship the changed version, with three conditions: keep its licence and notice files with the app, say plainly which files were changed, and do not use the EmbedPDF name as if they endorse Lampnote. Lampnote's changes would live in one script in its open repository.

**Page Down and Page Up were never slow.** Measured key by key on the book (from the key to every page on screen drawn): median 57 to 64 ms, worst about 0.1 s. Sixty presses in a row take about 2 s because each press waits for its picture; a person does not notice 60 ms. Nothing to fix in its code (the keys themselves were added in the second round).

**Memory: a change to its engine was made and measured, and it did not help.** The idea was that the engine holds the whole file in memory. EmbedPDF's browser engine has the hooks for reading a file a piece at a time (its native build uses them; in the browser build they only threw "only available on the native Node runtime"), and its WebAssembly already contains PDFium's reading-on-demand calls. `scripts/patch-embedpdf.mjs` filled those hooks in: the engine's worker reads 256 KB pieces from Lampnote's own address (`app://bundle/__pdfrange/<token>`, served by the shell from the file on disk) when PDFium asks for them. It worked, and showed the cause is elsewhere:

| On the 2,288-page book | Whole file (EmbedPDF as it is) | A piece at a time (changed) | A piece at a time, pictures as BMP |
|---|---|---|---|
| First page | 1.6 s | 5.5 s | 3.9 s |
| Memory just after opening | 866 MB | 941 MB | 937 MB |
| Memory after use | 1,693 MB | 1,824 MB | 2,210 MB |
| Page Down, each (median / worst) | 57 / 107 ms | 64 / 692 ms | 63 / 798 ms |
| Find, all pages | 11.3 s | 13.1 s | 12.7 s |
| A mark saved | 2 KB added, every byte kept | the same | the same |

Turning features off (comments, forms, signatures; then almost everything) changed nothing either: about 1.0 GB every time. Measured the same way right after opening, the whole app uses **615 MB with PDF.js and 970 MB with EmbedPDF**, the difference almost all inside EmbedPDF's engine worker. So the memory, and the slower opening, come from what EmbedPDF's engine builds for the whole document when it opens it (it walks every page; reading a piece at a time made that walk fetch nearly the whole file in small pieces, hence slower), not from the file's bytes.

**What a real fix would take.** Profiling EmbedPDF's engine while it opens a document, finding which per-page work it does up front and keeps, and changing that in its engine code (TypeScript, in its open-source repository `embedpdf/embed-pdf-viewer`), perhaps also in its PDFium build (C++ compiled to WebAssembly with Emscripten, a heavy tool chain). Then carrying that change through every EmbedPDF release, in a project that ships often. Estimate: a working session to find the cause with certainty, then one to three to change it, with no promise of the outcome; and a standing cost after.

**Recommendation.** Do not fork EmbedPDF's engine. Use EmbedPDF 3.5 as it is, with Lampnote's own fixes around it (Page Down; the theme's colours on pages), and accept about +0.35 GB and about 1 s more to open on a book of 2,000 pages (ordinary PDFs are not affected in any way a person notices). Send EmbedPDF's makers these measurements and ask for lazy page preparation on large documents (posting that is the owner's call). The piece-at-a-time change stays on this branch as a recorded experiment, switched off (`window.__lampnoteEmbedLazy`).

## Fourth round: the engine profiled (3 Dec 2026), and a correction

The owner decided: EmbedPDF becomes Lampnote's only PDF engine (for 1.2; 1.1 ships on PDF.js), with all its features on and Lampnote's fixes around it. He asked for a deep look at its engine: that is [EMBEDPDF_ENGINE_ANALYSIS.md](EMBEDPDF_ENGINE_ANALYSIS.md).

It corrects the third round above. The engine does **not** prepare every page when it opens (listing all 2,288 pages takes 0.07 s). What grows while reading is the viewer's own script memory: `@embedpdf/core`'s page mirrors keep the text layout of every page visited and never drop one (about 1 MB a page; 319 MB after 315 pages, shown by Chrome's sampling heap profiler). A 20-line cap in that code (now in `scripts/patch-embedpdf.mjs`) brings the page's script memory after the same use from 389 MB to 33–76 MB. So changing EmbedPDF's code did pay, in a different place from the one first tried. The engine's WebAssembly memory (95 MB after opening, 411 MB after long use) is the part that stays.

Also found: a quarter of the opening time and 220 MB of short-lived memory were Lampnote's own way of handing the file over; letting the viewer fetch the file from Lampnote's address opens the book in 1.3 to 1.4 s instead of 1.5 to 2.0 s.

## Fifth round: the fork and the switch (3 Dec 2026)

The owner asked for EmbedPDF's faults to be fixed in its own code and for the switch to be made once the figures were better. Both are done, as version 1.1.1: see [EMBEDPDF_FORK.md](EMBEDPDF_FORK.md). The recommendation of the third round above ("do not fork") was overtaken by the fourth round's finding that the large fault was in a few lines of the viewer's own code, not deep in the engine.
