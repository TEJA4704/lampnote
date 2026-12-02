# EmbedPDF 3.5 as Lampnote's one PDF engine: the trial

2 Dec 2026, branch `embedpdf-trial` (made from `reader`). The owner asked for one engine with all its features on. EmbedPDF released version 3.5 on 1 Dec 2026 (Apache-2.0): a new engine and a complete viewer, one element (`<embedpdf-viewer>`) with every tool built in. This trial puts that viewer in a PDF's tab, behind the setting `pdfEngine: 'embedpdf'` (`src/kinds/views/pdfViewEmbed.ts`), and measures it in the real app on the owner's 2,288-page, 63.5 MB book with `scripts/bench-pdf/embedpdf-trial.mjs` (a copy of the book; the original is only read). PDF.js's figures are from `scripts/probes/p26-readers-big.mjs`, run the same evening on the `reader` branch.

## What it takes to fit

It went in on the first try: Lampnote's security policy already allows what it needs (`'wasm-unsafe-eval'`, workers from the app), it opens from the bytes Lampnote reads, nothing is fetched from the internet, and a PDF's own scripts are off unless switched on (said again in the config). Wired in the trial: the bytes doorway, saving (Ctrl+S replaces its Download and goes through `pdfAppend`, so the rule "only added to the end" is checked by the shell as before), the tab's unsaved mark, the theme's colours on its bars and behind the pages, the page in the status bar, the trail and pins by page. Not wired: the map beside the pages, "you are here", marker pens, Lampnote's find bar, the AI helper's selected passage, side by side.

## Measured on the 2,288-page book

| | PDF.js 6.5 (1.1 as built) | EmbedPDF 3.5 (trial) |
|---|---|---|
| First page drawn | 0.74 s | 1.4 to 1.7 s (it reads the whole file first) |
| Page 1,500 | 0.21 s | 0.38 to 0.40 s |
| Find "binary search", all pages | 306 hits, 13.2 s | 306 hits, 10.8 to 11.1 s |
| 60 Page Downs | 0.6 s | did nothing (the key did not reach its pages) |
| 60 notches of the wheel | not measured | 21 pages in 3.3 s, each drawn by the time the scroll stopped |
| Memory of the whole app | 393 MB, 1,230 MB after use | 395 MB, 1,005 MB once open, 1,741 MB after use |
| A mark saved | 4 KB added, 0.66 s, every byte kept | 2 KB added, 0.5 s, every byte kept |
| A hostile PDF (opening script, launch and script links) | nothing ran, nothing fetched | nothing ran, nothing fetched |
| Requests to the internet | none | none |
| Pages in the theme's colours | yes (1.1) | no: pages are drawn on white; only its bars take the theme |
| Size added to the app | | 15 MB (about 8 MB net if PDF.js and the old PDFium go) |

## What it would bring

Everything switched on and already drawn by its own toolbar: highlight, underline, strikeout, squiggly, drawing, notes and text boxes, callouts, shapes and arrows, comments with replies, stamps, signatures (drawn, typed, uploaded) and **digital signing and checking** (with a certificate the person holds), filling and **building** forms, blacking out, measuring, a page organiser where every step can be undone, attachments, title and author, editing bookmarks, thumbnails, snapshots, printing. Saving adds to the end by default, as Lampnote requires.

## What it would cost

- **Opening and memory.** It needs the whole file before the first page shows, and keeps it in memory: about twice PDF.js's time to the first page, and about 0.5 GB more after use, on this book. A scan of several hundred megabytes would wait for all of it. (Its native Windows build reads from disk in pieces, but that is native PDFium with the app's rights, outside the browser's sandbox.)
- **Pages in the theme's colours** are lost (a colour filter over the page could come close, but would tint photographs too).
- **Lampnote's own tools** have to be wired again through its plugins: the map, "you are here", marker pens, find, the AI helper's selected passage, side by side. Its toolbar is its own, not Lampnote's quiet one (its colours follow the theme).
- **Page Down** did nothing in its viewer in this trial; to be checked before any switch.
- **Version 3.5 is a day old.** The probes (`p25` to `p28`) would need writing again for it.

## Recommendation

Release 1.1 on PDF.js and PDFium as built and checked (1,046 probe checks, pages in the theme's colours, every Lampnote tool). Move to EmbedPDF 3.5 as the one engine in 1.2, after: Page Down works in it; Lampnote's tools are wired through its plugins; the reader probes are rewritten for it and pass; and 3.5 has had a few weeks of fixes. That move is about two working sessions. If the owner wants it in 1.1 anyway, the same list applies before release.
