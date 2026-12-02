# EmbedPDF 3.5's engine, looked at closely

2 to 3 Dec 2026, branch `embedpdf-trial`. The owner decided to make EmbedPDF the only PDF engine of Lampnote (for 1.2, after 1.1 ships on PDF.js) and asked for a deep look at its engine, with suggestions. Everything below was measured on this PC in the real app or in Node, on the owner's 2,288-page, 63.5 MB book (a copy), or read in EmbedPDF 3.5.0's published code. The scripts are named at the end.

**A correction first.** The trial report said that EmbedPDF's engine "prepares all 2,288 pages up front" and that this is where its memory goes. That was a guess from totals, and the profile shows it was wrong. Opening is a row of small costs, a quarter of them Lampnote's own; and the memory that grows while reading is not in the engine's opening at all. The real causes, and what fixes them, are in sections 3 and 4.

## 1. How it is built

| Layer | Package | What it is |
|---|---|---|
| PDF core | `@embedpdf/engine-runtime-wasm32` (7.9 MB WebAssembly), `-win32-x64` (11 MB DLL) | A fork of PDFium (the engine in Chrome), C++, with EmbedPDF's own additions (`EPDF_…`): a base document that is never changed with a layer of changes on top, saving by adding to the end, true redaction, passwords, signature digests, reading on demand |
| Runtime glue | `@embedpdf/engine-runtime` | Memory, callbacks and file access for the WebAssembly or the native build |
| PDF logic | `@embedpdf/engine-services` | About 25,000 lines of TypeScript: sessions, layers, savers, fonts, writers for every kind of annotation and form field. The same code in the browser's worker, in Node and on their server |
| Transport | `@embedpdf/engine` | Starts the worker, sends typed requests, cancels them; two more workers encode page pictures |
| Contract | `@embedpdf/engine-core` | Types, errors, permissions ("scope") |
| Kernel | `@embedpdf/core` | Plugins, their state, per-page data kept current ("page mirrors"), the queue of changes with undo |
| Features | `@embedpdf/plugin-*` (24) | stage (scroll, zoom), render, selection, search, annotation, form, signature, redaction, page-edit, outline, attachment, metadata, actions, stamps, history, commands… |
| Interface | `@embedpdf/viewer-chrome`, `@embedpdf/viewer` | The toolbars and panels (React inside a shadow root), wrapped as one element, `<embedpdf-viewer>` |

Good signs: one typed interface over all of it; every call can be cancelled; a PDF's scripts are off unless switched on; it runs under a strict security policy; nothing is fetched from the internet; saving adds to the end by default and refuses a rewrite of a signed file; the code is commented with care. It is active: 4,700 stars, a release on 1 Dec 2026, an issue answered on 2 Dec. Weak signs: 3.x is weeks old and moves fast (3.1 to 3.5 within a month); its built files have changing names, so a change carried by Lampnote must be re-checked at every update; priority support is tied to sponsorship.

One design point matters for Lampnote: the **base and layer** model. The engine keeps the file as opened and the person's changes beside it, and can hand out only the changes (`downloadLayer()`), a file of a few kilobytes. That is a ready-made safety copy for unsaved PDF marks after a crash, which Lampnote's PDF.js view does not have.

## 2. Opening: where the 1.4 to 2.0 seconds go

Every request the viewer sends its engine was logged in the app (first PDF of a session):

| When | What | Whose |
|---|---|---|
| 0 to 0.25 s | the 63.5 MB read through the shell's message channel, in the page | Lampnote |
| to 0.6–0.7 s | the viewer's code loaded and started | EmbedPDF, once per session |
| 0.34 s | the engine's worker starts and compiles its WebAssembly | EmbedPDF, once per session |
| 0.33 s | `open` (63.5 MB handed to the worker, PDFium opens it) | EmbedPDF |
| 0.07 s | `pages.list`: the size of all 2,288 pages | EmbedPDF |
| 0.3 s | annotations, form, signatures, outline, attachments of the document | EmbedPDF |
| 0.4–0.5 s | the first pictures drawn, then encoded as PNG in the encoder workers | EmbedPDF |

The engine alone, in Node: start 0.51 s, open 0.55 s, list pages 0.14 s, first page 0.20 s as PNG (0.06 s the second time, 0.018 s as BMP: **most of a picture's time is PNG encoding, not drawing**), page 1,500 in 0.13 s, the text of a page in 8 ms.

So nothing in opening is tied to the 2,288 pages except 0.07 s. About 0.7 s of it is paid once per session, and 0.25 s is Lampnote's.

**Tried:** letting the viewer fetch the file itself from Lampnote's own address (one buffer, no copies through the message channel): first page **1.3 to 1.4 s instead of 1.5 to 2.0 s**.

**Tried and dropped:** reading the file a piece at a time inside the engine (Lampnote's change to its file hooks): 3.9 to 5.5 s. Opening reads the whole file anyway (a pass over it is part of opening), so pieces only made that pass slow.

## 3. Memory: three separate things

Measured per process, and inside the tab per page and worker, after forcing a collection of garbage.

**(a) Right after opening, EmbedPDF is close to PDF.js.**

| Whole tab, 4 s after opening | MB |
|---|---|
| PDF.js | 247 |
| EmbedPDF, bytes handed over by Lampnote | 369 (588 before the garbage is collected) |
| EmbedPDF, fetching the file itself | 300 |

The 220 MB of garbage in the first figure is Lampnote's own hand-over: the file arrives through the message channel and is copied once more before it goes to the engine. PDF.js, for its part, also ends up holding the whole file (66 MB in its worker).

**(b) While reading, the viewer's own script memory grows without limit. This is the large one, and it is fixable.**

After 40 jumps of 50 pages each: the tab is 1,163 to 1,215 MB with EmbedPDF, 527 MB with PDF.js. Inside the tab the *page's* script memory is 366 to 389 MB (PDF.js: 14 MB). Chrome's sampling heap profiler, asked which code made what is still alive:

| Still alive after the 40 jumps (319 MB) | MB |
|---|---|
| answers from the engine, kept (`handleMessage`) | 137 |
| page text layouts built from them (`createTextLayout`, `mirroredRun`, `buildPageTextLayout`) | 174 |

That is the **text layout of every page visited** (each glyph's box, twice: as read, and as laid out), about 1 MB a page on this book, for 315 pages. The cause is in `@embedpdf/core`, `src/page-mirror.ts`: a "page mirror" loads a page's data when the page comes into view and, in its own words, "once loaded it stays current"; only a deleted page is ever dropped. The selection plugin's mirror (`geometry`) is loaded for every page on screen, selecting or not. Switching features off (`text: false`, then almost everything) changes nothing: the features hide tools, the plugins still load.

**Fixed in the trial, in EmbedPDF's code:** `scripts/patch-embedpdf.mjs` gives the page mirror a cap, the 48 pages loaded last (20 lines), and Lampnote's view asks again for the pages on screen after every move. Result after the same 40 jumps: **the page's script memory 33 to 76 MB instead of 389 MB; the tab about 800 MB instead of 1,200 MB.** A page come back to has its text layout again after about 0.4 s. Open point for the switch: in one run the layout of the current page was missing again a second later; the cap must be proven with a real drag-select probe before release.

**(c) The engine's own WebAssembly memory grows and is never given back.**

| Engine's WebAssembly memory | MB |
|---|---|
| after opening | 95 (the 63.5 MB file is inside it) |
| after 10, 20, 30, 40 jumps | 285, 342, 411, 411 |
| after one find through all 2,288 pages | 685 |

PDFium keeps what it has parsed of a document (objects, fonts, pictures) until the document is closed, and WebAssembly memory can grow but not shrink: in Node, after closing the document, the process still held 672 MB. Only ending the worker returns it. PDF.js in the same use stays near 66 MB in its worker (it lets go of pages it is not showing). This part cannot be fixed from outside without working inside the PDF core; it can be managed (suggestion 5).

**The traffic.** During the 40 jumps: 599 page pictures drawn (15 per jump: whole pages, tiles, neighbours; 331 requests cancelled), 625 MB of raw pixels sent from the engine to the page, 545 MB of them on to the encoder workers, 43 MB of PNG back. It works, and every picture was on screen within about 60 ms of a Page Down, but it is the reason for much short-lived garbage.

## 4. Suggestions for the switch, in order of worth

1. **Let the viewer fetch the file from Lampnote's own address** (`app://bundle/__pdfrange/<token>`), streamed from disk by the shell. No copies through the message channel: about 0.3 s sooner, 220 MB less garbage at opening. Tried; the shell's side should stream instead of reading the file whole (it held 330 MB for a moment).
2. **Keep the cap on kept text layouts** (the change to `@embedpdf/core`) until EmbedPDF has its own, and report it to its makers with the measurements (the post is written, see `apps/LAMPNOTE_EMBEDPDF_POSTS.md`). Prove it with a probe that drags a selection on a page come back to.
3. **Start the engine while Lampnote is idle** (`engine.warmup()`), or share one engine between all PDF tabs (the viewer's `engine` setting takes one): the 0.34 s start and about 100 MB are then paid once, not per tab.
4. **Keep PNG (or try WebP) for page pictures.** BMP draws faster (no encoding) but the same use ended at 2,210 MB instead of 1,693 MB.
5. **Give memory back from tabs not looked at.** A PDF tab hidden for some minutes, with nothing unsaved: close its viewer and engine, and build it again at the same place when the tab is shown (about 1.3 s). That is the only way the engine's WebAssembly memory comes back.
6. **Use its layer of changes as the crash safety copy** for unsaved PDF marks (`downloadLayer()`, a few KB), written beside Lampnote's other safety copies.
7. **Do not carry the "piece at a time" change.** It stays on the branch, switched off, as a record.
8. **Pin the version exactly (3.5.0)** and run the patch script at every build; it stops the build if a new EmbedPDF version no longer matches, so a change is never applied blindly.

With 1, 2 and 5, EmbedPDF on this book would open in about 1.3 s (PDF.js: 0.7 s) and sit near 0.8 GB after long use instead of 1.2 GB (PDF.js: 0.5 GB), returning to about 0.3 GB when the tab has been out of sight. Ordinary PDFs of tens of pages show none of this.

## 5. What to ask EmbedPDF's makers

Their GitHub issues are where they answer (no Reddit community exists for it; there is a Discord for chat). Three open requests there already match Lampnote's needs, and one finding is new:

| | Where | State there |
|---|---|---|
| Kept text layouts never dropped (section 3b), with the 20-line cap | new issue | not reported yet |
| Page colours (dark, sepia, a theme's two colours) through PDFium's colour-scheme drawing | issue #679 | open since June, no answer |
| File reading on demand in the browser build; lazy opening; render cache size | issue #860 (an Electron app, like Lampnote), #540 | open |
| Page Down, Page Up and Space | new, small | |

The texts to post are in `apps/LAMPNOTE_EMBEDPDF_POSTS.md` (outside this repository), with the steps.

## 6. Not looked at

The native Windows build did not start in Node on this PC ("the last-resort font did not register"), so reading from disk in pieces through it was not measured. Digital signing, form building and the comment panel were not exercised, only seen in the interface. Memory was measured on one text-heavy book; a scanned book (pictures, no text) will differ: less text layout, more picture memory in the engine.

## The scripts

All in `scripts/bench-pdf/`, each takes the path of a large PDF (which is copied, never written):

| Script | What it measures |
|---|---|
| `engine-profile.mjs <pdf> wasm` | the engine alone in Node: start, open, list, draw, text, save, memory |
| `epdf-wire.mjs <pdf> [use]` | every request the viewer sends its engine in the app: count, time, bytes |
| `epdf-heaps.mjs <pdf> pdfjs|embedpdf [bytes|url|lazy] [use]` | memory per process, and per page and worker inside the tab |
| `epdf-alloc.mjs <pdf>` | Chrome's sampling heap profile after 40 jumps (build with `npx vite build --minify false` first, for readable names) |
| `epdf-wasm.mjs <pdf>` | the engine's WebAssembly memory as it grows; text layout and selection after the cap |
| `embedpdf-trial.mjs [pdf]` | the trial's own figures (`MODE=url`, `MODE=lazy`, `FORMAT=bmp`, `QUICK=1`) |

`scripts/patch-embedpdf.mjs` holds Lampnote's two changes to EmbedPDF 3.5.0 (the file hooks, switched off; the cap on kept text layouts) and runs before every build.
