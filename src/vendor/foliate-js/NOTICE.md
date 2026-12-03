# Foliate.js, as used by Lampnote

- **What:** the e-book part of Foliate.js by John Factotum: EPUB, FB2, MOBI, AZW3 and CBZ.
- **Where from:** <https://github.com/johnfactotum/foliate-js>, commit
  `78914aef4466eb960965702401634c2cb348e9b1` (1 May 2026), taken on 2 Dec 2026. Not from npm: the
  package called `foliate-js` there is published by someone other than the author.
- **Licence:** MIT (`LICENSE` beside this file).
- **Taken:** `view.js`, `epub.js`, `epubcfi.js`, `mobi.js`, `fb2.js`, `comic-book.js`,
  `paginator.js`, `fixed-layout.js`, `overlayer.js`, `progress.js`, `search.js`,
  `text-walker.js`, `footnotes.js`.
- **Not taken:** its PDF support (Lampnote has its own PDF view), reading aloud, OPDS catalogues,
  dictionaries, its demo reader. `pdf.js` and `tts.js` here are two-line stand-ins that only say so,
  because `view.js` names them.
- **`vendor/zip.js` and `vendor/fflate.js`** re-export zip.js (BSD-3-Clause) and fflate (MIT) from
  their npm packages, with the same names as Foliate.js's own `rollup/` entries, instead of the
  minified copies in its repository.

## Changes made here

1. `paginator.js` and `fixed-layout.js`: the frames a book's pages are drawn in are sandboxed
   with `allow-same-origin` only. Upstream also allows scripts, for a WebKit bug that does not
   apply to Chromium. Together with Lampnote's content security policy and the main process
   cutting every network request from these frames, nothing in a book runs or reaches the
   internet (`scripts/probes/p25-readers-hostile.mjs` checks it).
2. `epub.js`: a book whose text or pictures are locked with an unknown key (DRM, such as Adobe's)
   stops with "protected against copying" instead of showing scrambled pages. Upstream warns in
   the console and shows the locked bytes as they are.
3. `comic-book.js`: a comic's pages are found whatever the capitals of their endings (`.JPG`,
   `.PNG`), and what macOS leaves in archives (`__MACOSX/`, names beginning with a dot) is not
   counted as pages. Upstream matches lower-case endings only and counts `__MACOSX/._page.png`
   (`scripts/probes/p36-books-comics-pictures.mjs` checks it).

To update: take a newer commit the same way, compare, and carry the changes above over.
