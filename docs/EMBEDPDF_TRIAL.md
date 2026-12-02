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
