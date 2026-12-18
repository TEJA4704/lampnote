# Developer notes

How Lampnote is put together, what is checked, and what is not. This is also the handover document: someone picking the project up should be able to continue from here.

The app was called "Patram" until 28 Nov 2026. Everything the user sees says Lampnote. The name was checked that day against web search, the `.com`, `.app`, `.io` and `.dev` addresses, GitHub and npm; nothing with that name turned up. No trademark search was done.

## Run it

| What | How |
|---|---|
| Develop (browser, sample folder) | `npm run dev`, then open http://localhost:5195 |
| Develop (desktop window) | `npm run dev`, then in a second terminal `npm run app:dev` |
| Run the built app | `npm run build`, then `npm run app:run` |
| Open a file from a terminal | `Lampnote.exe "C:\path\file.md"` or `"C:\path\file.md:120"` (jumps to line 120) |
| Start without plugins, theme files or your own CSS | `Lampnote.exe --safe` |
| Build the installer | `npm run dist` (writes `release/Lampnote-Setup-x.y.z.exe` and `release/win-unpacked/Lampnote.exe`) |
| Run the checks | `npm run build`, then `npm run test:app`. Set `LAMPNOTE_EXE` to test the packaged app. Set `LAMPNOTE_SAMPLE_DIR` to a folder of your own Markdown to check many more files (read only). |
| Run the probes | `npm run build`, then `npm run test:probes` (about 30 minutes; `npm run test:probes -- p3 p7` for some). `LAMPNOTE_EXE` works here too. Keep the mouse off the test windows. |
| Build the large-file core alone | `npm run native` (needs Rust from https://rustup.rs; `npm run build` and `npm run dist` run it first). `LAMPNOTE_SKIP_NATIVE=1` builds the app without it: very large files then say they cannot be opened. |
| Measure PDF engines on one PDF | `node scripts/bench-pdf/run.mjs "C:\path\book.pdf"` (PDF.js and EmbedPDF in the same window, read only; prints the times and memory) |
| Probe the readers on a very large PDF | `npm run build`, then `node scripts/probes/run-all.mjs p26` (uses the owner's 2,288-page book if it is there; `LAMPNOTE_BIG_PDF` names another; the PDF is copied first and never written) |
| Measure a real very large file | `npm run build`, then `node scripts/real-bigfile.mjs "C:\path\big.csv" Miller` (opens it in the app, reads only, checks the file is untouched) or `node scripts/native-try.mjs "C:\path\big.csv"` (the core alone) |
| Typing speed in big files that are not Markdown | `npm run build`, then `node scripts/perf-text.mjs` (a 22 MB text file, a 21 MB CSV in Source, a 17 MB log in Text: open time, time per letter in a burst and at a person's pace, longest freeze after a pause) |
| Pictures of every kind of file | `npm run build`, then `node scripts/kinds-shot.mjs` and `node scripts/way-shot.mjs` (into `scripts/out/`) |
| Regenerate the notices | `npm run notices` |
| Retake the README pictures | `npm run build`, then `node scripts/readme-shots.mjs` |

Settings, versions, private notes, the reading record and saved keys live in `%APPDATA%\Lampnote`, never in the user's folders. The window's size and place are kept there too (`window.json`); the first start opens maximized.

## The three rules it is built on

1. **The file is the truth.** The editor only decorates the text. Lines the user does not touch never change: line endings (LF, CRLF, mixed), byte-order mark, encoding and the final newline are all kept. A file in an old one-byte encoding is never written with characters it cannot hold; the app stops and offers UTF-8.
2. **Quiet screen.** Text fills the window by default. Settings → Text width (or `Ctrl+Alt+W`) steps through three layouts: fill the window, a wide column in the centre (1140 px of text on a 1920 screen), and a narrow reading column. Controls fade while typing and return when the mouse moves. Everything is reachable from the menu bar and from the command palette (`Ctrl+Shift+P`).
3. **Documents cannot run code.** A document cannot run scripts or load code from the internet, and pictures from the internet stay off until allowed. This is about documents. A plugin that is switched on is ordinary code with the same reach as the app, so plugins are off until each one is turned on in Settings.

## Where things are

```
electron/        desktop shell: main.cjs (files, watching, versions, Git, PDF), preload.cjs,
                 ai.cjs (Ollama and Claude), ai-compat.cjs (every other AI service)
src/core/        fidelity.ts (line endings), scan.ts (headings, links), path.ts, chartLink.ts
src/editor/      CodeMirror 6 setup, livePreview.ts, tableWidget.ts, widgets.ts, extras.ts, format.ts,
                 selectionLayer.ts (the highlight, drawn over the selected words only)
src/render/      markdown.ts (export HTML), blocks.ts (maths, Mermaid, charts, Graphviz, sanitiser)
src/app/         docs.ts (open/save/outside changes), index.ts (folder index), commands.ts,
                 settings.ts, name.ts, themes.ts
src/features/    review, notes, unread (changed since last read), readAloud, mindmap, share (export),
                 charts, visuals (diagram and picture tools), ai, refactor, compat, extras
src/ui/          shell (frame and tab row), menubar, editorMenu (right-click in the document), zoom,
                 panels, overlays (palette, dialogs), settings screen
src/styles/      themes.css (the fifteen themes), editor.css, app.css, content.css
src/kinds/       kinds.ts (what kind a file is, its views), host.ts (puts a view in place), large.ts (very
                 large files: edits kept until saved), places.ts + wayfinding.ts ("never lost"), csv.ts,
                 sourceLook.ts, views/ (table, tree, settings sheet, log, web page, SVG, changes, map strip),
                 tablePrefs.ts (what the person said a table's first row is), findBar.ts (Find in the page
                 and changes views), highlightStyles.ts (lit-up words' colours, in the page only while in
                 use), exportText.ts (any kind as Markdown, for export), secrets.ts;
                 the reading kinds (1.1): views/pdfView.ts, views/pdfEdit.ts (changing a PDF),
                 pdfium/ (PDFium in a worker: page tools, black out, passwords), views/bookView.ts,
                 views/pictureView.ts, views/readerDialogs.ts (passwords, the signature pad),
                 archives.ts and archives7z.ts (comics)
src/vendor/      foliate-js/ (the book engine, one pinned commit, kept in the repository; NOTICE.md
                 lists the two changes made to it)
native/          the large-file core in Rust (napi-rs): src/lib.rs (open, rows, filter, sort, statistics,
                 save), src/scan.rs (CSV rows, quotes), src/seven.rs (.cb7 comics, pictures only);
                 built into native/lampnote-native.node
electron/text-kinds.json   the endings and names of text files, read by the page and the shell alike
src/backend/     api.ts (the one doorway to the computer), electron.ts, web.ts (in-memory test folder)
scripts/         app-smoke.mjs (the automated checks, on the real app), open-probe.mjs (open time),
                 build-native.mjs (builds native/), native-try.mjs and real-bigfile.mjs (measure a very large
                 file, read only), kinds-shot.mjs and way-shot.mjs (pictures of the kinds and of "never lost"),
                 probes/ (thirty-eight longer probes, run-all.mjs runs them), lib/launch.mjs (starts the app
                 for a probe), lib/rich.mjs (helpers for probes of tables, trees, sheets and logs),
                 lib/readerFixtures.mjs (PDFs, books and comics made for the reader probes),
                 lib/pdfiumCheck.mjs (reads a saved PDF with PDFium in Node, apart from the app),
                 bench-pdf/ (PDF.js against EmbedPDF on one PDF; see "Reading kinds"),
                 sel-shot.mjs (pictures of the selection highlight),
                 layout-shot, menu-shot, theme-shot, settings-shot, readme-shots (pictures),
                 notices.mjs, make-icon.cjs, perf-profile.mjs (where the time goes while typing; see its first lines),
                 perf-parse.mjs and perf-parse-table.mjs (the parser timed alone)
docs/            this file, SIGNING.md, demo/ (the document in the README pictures), screenshots/
.github/         ci.yml (checks on every push, with the very-large-file, "never lost" and reader probes;
                 the password checks of p25 run only where Python has pypdf, and p26 only beside the
                 owner's large PDF),
                 release.yml (installer on every v* tag), store.yml (Store package); all three install
                 the newest stable Rust first
```

Every action in the app is a named command in `src/app/commands.ts`. The menu bar, the command palette and the keyboard shortcuts all run commands from that one list.

## Menu bar

Eight menus in the title bar: File, Edit, Paragraph, Format, View, Themes, Tools, Help (`src/ui/menubar.ts`).

- Mouse: click a menu, move across to switch, click an entry. A tick marks what is switched on.
- Keyboard: `Alt` lights the bar, `Alt+F` (E, P, O, V, T, S, H) opens a menu, arrows move, `Enter` runs, `Esc` closes. The text cursor stays in the document the whole time.
- View → "Menu bar as one button" folds the eight words into one button. The same happens by itself below 1040 px of window width.
- An entry whose command cannot run right now is greyed. An entry whose command does not exist is left out, and the automated run fails if that ever happens.

## Tabs

Open documents have a row of their own under the title bar (`renderTabs` in `src/ui/shell.ts`); the title bar shows the name of the document in front. Until 0.1.1 the tabs sat in the title bar beside the menus.

- A tab is as wide as its name needs, up to a limit, and is never squeezed: with too many, the row scrolls (the mouse wheel moves it) and the tab in front is brought into view.
- A dot stands where the close button is while a document is not saved. Two files of the same name also show their folder.
- Drag a tab to put the documents in another order; the order is kept with the session. Middle-click closes. With a tab focused, Left, Right, Home and End walk the row and Delete closes.
- Right-click: Close, Close the others, Close tabs to the right, Close saved tabs, Close all, Save, Copy path, Show in folder. The button at the end of the row lists every open document; the + starts a new one.

## Zoom

`src/ui/zoom.ts`. 25% to 300%, from View → Zoom, the percentage in the status bar, Ctrl+Shift+= and Ctrl+Shift+- (Ctrl+Shift+9 for 100%), or Ctrl + mouse wheel. It scales the whole window through Electron's zoom factor and is kept in the settings. 100% is the size Windows asks for on that screen: Windows' own display scale (125% on the owner's laptop) is applied before the app's zoom, not instead of it. "Larger text" and "Smaller text" are a different thing and change only the document's text size.

## Themes

Fifteen built-in themes, all original to this app.

| Light | | Dark | |
|---|---|---|---|
| Paper | warm, serif (the default) | Ink | dark, calm (the default dark) |
| Mist | cool, sans | GitHub dark | like a README |
| GitHub | like a README | Midnight | deep blue |
| Chalk | pure white, light headings | Charcoal | grey with amber |
| Journal | serif text, bold sans headings | Forest | dark green, serif |
| Gazette | newspaper | Dusk | dark violet |
| Sepia | old book | | |
| Blossom | soft rose | | |
| Typewriter | one fixed-width font | | |

- A theme is one block of colour and font values in `src/styles/themes.css` plus one line in `src/app/themes.ts`. The menu, the palette commands (`theme.<id>`) and the Settings cards are all drawn from that list.
- In every theme the body text is at least 9.5:1 against the page, the muted text at least 5:1 and the link colour at least 4.5:1. Code comments are fainter on purpose, about 3:1 in the light themes.
- A user's own theme: a `.css` file in `%APPDATA%\Lampnote\themes` that sets the same variables.

Tables are boxed and as wide as the text by default (Settings → Tables switches to thin lines that are only as wide as the content). Exports follow the table setting. The empty room under the last line of a document is 12% of the window height (at least 88 px); typewriter mode keeps 45%, because it holds the cursor in the middle of the window.

## Nothing is thrown away

Every one of these leaves a copy under Versions (sidebar, clock icon): opening, saving and closing a document; a change made by another program, before it is applied; unsaved edits in a tab that is closed, deleted, or replaced by Save As; a file that Save As is about to overwrite; a file as it was before being converted to UTF-8.

## Charts

A chart made from a table is linked to that exact table by name. Two comment lines carry the link and are ignored by every other Markdown program:

```
<!-- lampnote:table t4k2x -->
| Item | Value |
...
<!-- lampnote:chart {"source":"table:t4k2x", ...} -->
```

The chart follows its own table and never switches to another one. If the table is removed, the chart keeps its last numbers and says so. A row with no number is left out; it is never drawn as zero unless chosen. Documents written under the old name say `patram:` instead; both spellings are read and `lampnote:` is written.

## AI helper

- **A model on the PC (Ollama):** private and free; slow when memory is short.
- **Claude:** the official Anthropic SDK in `electron/ai.cjs`. Default model `claude-opus-5-5`. On the newest models a request declined by a safety check is retried on a fallback model.
- **Every other service:** `electron/ai-compat.cjs`, one client for the OpenAI-compatible chat format. Built in: Gemini, Groq, OpenRouter, Mistral, Cerebras (free tier), OpenAI and xAI (paid), plus "another service" with an address the user types. To add one, add an entry to `PROVIDERS` in that file; the Settings screen is drawn from the list.
- **Keys:** one encrypted file per service in `%APPDATA%\Lampnote\keys` (Claude's is `anthropic.key`), written with Electron's `safeStorage`. A built-in service's key can only be sent to that service's fixed address. For "another service", plain `http://` is accepted only for an address on the same computer.
- **Models:** the list is fetched from the service, never hard-coded, because model names change. For a cloud service nothing is picked automatically, since prices differ a lot between models.
- **Free tiers:** the notes in `PROVIDERS` say which services have one. They name no numbers because the limits change often; they were last checked in November 2026.
- **The panel** (`src/features/ai.ts`, switcher in `src/features/aiPicker.ts`): under the message box sit two buttons. One opens the switcher: services on the left (this computer, free to start, paid, other), that service's models on the right, the last five choices on top. The other sets what goes with each question: the open document, only the selection, or nothing. The document is sent at the start of a chat and again only when it has changed. Each answer names the model that wrote it.
- **Earlier chats:** the clock button beside "New chat" lists the last 50 chats, newest first. A chat is kept after its first answer, in `store/chats.json` in the data folder. What is kept is what the panel shows (questions and answers), not the document text that went along; when an earlier chat is continued, the document is sent afresh. A row can be deleted, and "Delete all" asks first.
- AI text is marked as AI-written; "Compare" shows exactly what changed. The passage being changed is tracked while a dialog is open, so the result goes to the right words even if the document changes meanwhile.

## Kinds of text file (the text formats work, 2 Dec 2026)

The plan is `apps/LAMPNOTE_TEXT_FORMATS_PLAN.md` (outside this repository). Lampnote opens text files only, and shows each kind in a view made for it. The text in the editor stays the truth: every view reads it and makes each change as the smallest change to the text, so saving, versions, undo, notes and outside changes work the same for all kinds.

| Kind | Endings (all in `electron/text-kinds.json`) | Views |
|---|---|---|
| Markdown | md, markdown… | Write, Read, Source (as before) |
| Plain text | txt, and files with no known ending that read as text | Text (no Markdown work at all: fast on big files) |
| Table | csv, tsv, tab, psv | Table, Source |
| JSON / JSON lines | json / jsonl, ndjson | Tree, Source / Table, Source |
| Settings | yaml, toml, ini, cfg, conf, properties, .env… | Sheet (switches for yes/no, secrets hidden until asked), Source |
| XML, SVG, web page | xml…, svg, html | Tree / Picture / Page (drawn safely: nothing runs, nothing loads), Source |
| Log | log, out, err, app.log.1… | Log (levels in colour, stack traces folded, repeats counted, quiet gaps marked), Text |
| Changes | diff, patch | old and new side by side, Source |
| Code | about 70 endings | coloured text with line numbers |

- **Show as…** (View menu, or click the kind's name in the status bar): see a file as another kind, for example `notes.txt` as Markdown. Only the view changes; the choice is kept per file in the private store (`kinds`).
- Format and Insert menus are Markdown only and are greyed for other kinds (`setCommandGate` in `src/main.ts`).
- A file that is not text (it holds NUL bytes or many control characters) is not opened, and the toast says so. Under a name that says "table" or "JSON" it is shown as plain text, byte for byte.
- **The value bar** (`src/kinds/views/valueBar.ts`; View → Value bar, on by default): one line above a table, a tree, a settings sheet and a log, asked for by the owner on 2 Dec 2026 ("like the formula bar in Excel"). Left: where the thing in hand is (row and column, the path in a tree, section and key, line and time); in a table a click there takes a row number to go to. Middle: the whole value, however long, to be changed there (Enter stores, Esc leaves; several lines open the view's larger box). "As written" shows the value exactly as the file has it (quotes, escapes) with a mark for each character nobody sees: a space at an edge, a tab, a no-break space. Right: what it reads as and how long it is. Each view hands the bar the way to store (`commit`), made when the value is shown, so the typing goes to the cell or key that was in hand when it began (`cellRef` in `tableView.ts` is shared with the box in the cell). A secret is not shown in the bar either. `scripts/probes/p24-value-bar.mjs`, 28 checks.
- Typing in big files just under the 24 MB line, measured 2 Dec 2026 (`scripts/perf-text.mjs`; two screen frames, about 16 to 33 ms, are part of every figure): a 22 MB text file 24 ms per letter (worst 34 ms), a 21 MB CSV in Source 24 ms (worst 34 ms), a 17 MB log in Text 23 ms (worst 27 ms; it was 390 ms before the fix under "Things that bit once"). The longest the window stood still after a pause in typing: 33 ms.

### Very large files (over 24 MB): the Rust core

`native/` is a Node add-on in Rust (napi-rs 3, rayon, memchr; newest stable Rust, edition 2024), loaded by the shell (`electron/main.cjs`) and reached through `largeOpen`, `largeRows`, `largeFilter`, `largeSort`, `largeStats`, `largeSave`… in `src/backend/api.ts`. The page holds only the rows on screen.

- **Reading.** The file is read in 16 MB pieces on all cores. A CSV piece is read twice at once, as if it started outside a quote and as if inside one; the pieces are then joined in order, each taking the reading that fits how the piece before it ended. Positions are read with positional reads; the file is never mapped into memory (a mapped file on Windows blocks other programs from writing it).
- **Rows whose end is not known yet are not counted.** While the file is being read, the last row found may run on past what has been read. `known_rows` leaves it out until the next row is found (see "Things that bit once").
- **Edits** (a cell, a whole line of a log, a new row, a removed row) are kept in the page (`src/kinds/large.ts`) with their own undo, and written only on Ctrl+S: the core copies the file through to `.name.xxxxxxxx.lampnote-tmp` with only those rows changed, checks that no other program has written the file since, and puts it in place. Byte-order mark, CRLF and untouched rows stay byte for byte. There is no autosave for these files.
- **Another program** adding rows at the end (a log being written): the new rows appear. Rewriting the file: it is read again and the unsaved edits are dropped, with a message saying how many.
- Filter, sort and statistics run in the core with a progress bar and a Stop button. A filter's or sort's rows can be few and far apart: gaps over 256 KB between them are not read.
- Measured on the owner's 11.2 GB CSV (10,145,044 rows, 36 columns), in the app, read only: first rows 0.65 s; every row found in 13.1 s (index 145 MB); Ctrl+End 0.25 s; a click in the middle of the map 0.14 s; a wheel step drawn in 39 ms; filter "Miller" over every row 10.8 s (262,697 rows); sort of the 51,062 rows with "Miller" in one column 6.4 s (9.5 s before the gap rule); sort of all ten million rows by a number 11.2 s; memory of the whole app about 0.55 GB.

### Never lost in a file

`src/kinds/places.ts` keeps the places; `src/kinds/wayfinding.ts` draws and drives them.

- **The map** beside every view is also its scroll bar: the file's sections as soft bands, the window you are looking at, and marks for pins (green), the trail (dots), marker-pen words, unsaved changes, errors and warnings in a log. Click to go there, drag the window, hover to see what is there.
- **You are here**: a small chip at the top names the headings (Markdown), the functions (code), the keys (YAML, JSON, XML), the section (settings) or the day (logs) you are in, once its own line has scrolled out of sight. Each part goes back to where it starts.
- **The trail**: a place you stay at for two seconds is kept. Back and Forward (Alt+Left, Alt+Right) walk it; arriving where Back took you is not a new step, so Forward still works.
- **Pins** (Ctrl+F2 on or off) and **Where was that?** (Ctrl+Alt+L): the pins and the last places you stopped at in this file, each with its section and a line of its text. Kept in the private store (`places`), never in the file, found again by their line's text if the file changed meanwhile.
- **Marker pens** (Ctrl+Alt+H): a word in one of six colours, lit up wherever it is on screen in any view (the browser's Custom Highlight API, so nothing in the page changes) and marked on the map. The words in use sit in the status bar; a click puts one away.
- **Side by side** (Ctrl+Alt+\\): the same file twice. A second text view types into the same document and its undo; a table, tree or log gets a second view of its own. Not for very large files.
- **Same place next time**: text as before; a table, tree or log opens at the last place on its trail.

## Reading kinds: PDFs, books, comics, pictures (1.1, 2 Dec 2026)

The plan is `apps/LAMPNOTE_READER_PLAN.md` (outside this repository). The owner asked for PDFs and books "just for viewing like Sumatra", with Sumatra's tools and Lampnote's own on top; the same evening he asked for PDF editing in 1.1 too (see "Changing a PDF" below). Books, comics and pictures are only read: they have no text, no Save, no versions and no autosave (`Kind.reader`, `isReader(doc)`), and the shell has no call that writes them. A PDF is changed only through its own view and only by adding to the end of the file. Format, Insert and the text editing commands are greyed for all four (`setCommandGate` in `src/main.ts`); Undo and Redo act on a PDF's marks; the AI panel stays.

| Kind | Endings (`readers` in `electron/text-kinds.json`) | Drawn by | What it has |
|---|---|---|---|
| PDF | pdf | PDF.js 6.5.438 (`pdfjs-dist`, Apache-2.0), in a worker | pages one after another, one at a time, two side by side (with or without a cover alone), as many as fit; fit width (no larger than 125%, the default), fit width however large, fit page, actual size, any zoom (Ctrl+wheel, the − and + buttons, Ctrl+0 back to the default); turning; contents in the Outline panel; find in the whole PDF; select and copy; links (inside the PDF at once, outside only with Ctrl+click); go to page (Ctrl+G); full screen (F11); print (Ctrl+P, the pages asked for, up to 400 at once); paper, sepia, dark or theme-coloured pages; a password asked each time, kept in memory only while the tab is open; forms filled in; Edit (below) |
| Book | epub, fb2, fbz, mobi, azw, azw3, kf8, prc | Foliate.js (MIT), pinned in `src/vendor/foliate-js` | the theme's colours and type, larger and smaller type (A+ and A−), pages or one long scroll, contents, find through the whole book, select and copy, links inside the book; a book with copy protection (DRM) is refused with a plain sentence |
| Comic | cbz, cbt, cb7 | Foliate.js; zip.js (BSD-3-Clause) for zip, fflate (MIT) for tar, `sevenz-rust2` (Apache-2.0) in the native core for 7z | one page or two pages side by side |
| Picture | png, jpg, jpeg, jfif, gif, webp, avif, bmp, ico | the browser | fit or any size (+, −, 0 to fit, 1 for actual size), turning (R), the next and previous picture of the folder in the same tab (Right and Left, Page Down and Page Up) |

All four have the "never lost" tools of the text kinds: the map (chapters or pages as bands, pins, the trail), "you are here", the trail with Back and Forward, pins, "Where was that?", marker pens (in PDFs and books), the same file side by side, the same place next time, and reading again when the file changes on disk (the place is kept; a file that turns bad says so and comes back when mended).

- **Places.** Every place in Lampnote is one number, so the readers make one: a PDF place is (page − 1) × 1000 + how far down the page in thousandths; a book place is how far into the book, as a fraction × 10,000,000; a comic or picture uses the book rule or its page. Pins and the trail are kept in the private store as for text. A move inside a book's own page (keys, wheel, a click) is passed out as a scroll event, so the trail sees it.
- **Bytes, a piece at a time.** `readerOpen`, `readBytes` (at most 256 MB per call), `readerSiblings`, `sevenOpen`/`sevenRead`/`sevenClose` in `src/backend/api.ts`; each refuses a file whose ending is not a reading kind. PDF.js asks only for the pieces it needs, so a large PDF is not read whole. A 7z comic is unpacked by the native core into memory, pictures only, never to disk.
- **Sealed.** A PDF runs nothing (no scripts, not even a form field's; no launch actions). A book's pages are in frames with `sandbox="allow-same-origin"` only (no scripts) and `frame-src blob:` in the page's policy; the shell cancels every request to the internet from any frame that is not the app's own (`onBeforeRequest` in `electron/main.cjs`), pictures included. A web or mail link in a PDF opens in the browser only with Ctrl+click (a plain click says so); a link out of a book asks first. `javascript:` and `file:` links do nothing.
- **The AI helper on a reader** sends only the passage selected in it (at most 20,000 characters), and only when a message is sent; never the whole PDF or book (`selectedInReader` in `src/features/ai.ts`).
- **"Open with", never the default.** The installer adds Lampnote to each reading type's "Open with" list (`OpenWithProgids`, ProgID `Lampnote.Reader`) and leaves the type's default program alone (`build/installer.nsh`, included through `build.nsis.include`); uninstalling removes them. The Store package does the same through `build/appx-extensions.xml` (`build.appx.customExtensionsPath`); a Store app cannot make itself the default anyway. Markdown is unchanged: Lampnote registers itself for `.md` and `.markdown` as an editor.
- **Loaded only when needed.** PDF.js, Foliate.js and the archive readers are separate pieces of the build, fetched the first time such a file is opened; opening a note is as quick as before.

### Choosing the PDF engine (stage 0)

`scripts/bench-pdf` opened the owner's 2,288-page, 63.5 MB book through PDF.js and through EmbedPDF (PDFium in WebAssembly), each in a fresh window of the same Electron, on 2 Dec 2026. Times in milliseconds:

| | read the file | open | first page | a middle page | last page | ten pages, each | text of a page | contents | find "binary search" in all pages | hits | memory |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PDF.js | 310 | 181 | 79 | 82 | 29 | 36 | 13 | 9 | 9,270 | 306 | 408 MB |
| EmbedPDF | 412 | 161 | 58 | 81 | 28 | 52 | 39 | 18 | 8,612 | 306 | 434 MB |

The two drew the same page alike to the eye. They were as fast as each other; PDF.js was chosen because it reads only the parts of the file it needs (EmbedPDF holds the whole file in memory), gives real text in the page (so selecting, copying, find and the marker pens work as in the other views), and is one well-known library. EmbedPDF also fetches fallback fonts from jsDelivr unless told not to (Lampnote turns that off). Its PDFium came back into the app the same evening for the PDF tools that PDF.js does not have (see "Changing a PDF").

### The reader probes

On 2 Dec 2026 the three reader probes passed together, 155 checks:

- `p25-readers-hostile` (70): a hostile EPUB (scripts in several forms, remote pictures, fonts and styles, a form, links out, `javascript:` and `file:` links) and a hostile PDF (a script that runs on opening, links of every kind, a launch action): nothing ran and nothing reached the network. A book with copy protection; 19 broken files (empty, cut short, wrong inside, a zip that is not a book, a comic with no pictures…), each with a plain sentence and with a good comic opening after them; a PDF with a password (the password is never in the settings folder afterwards); every file unchanged byte for byte.
- `p26-readers-big` (32): a copy of the owner's 2,288-page PDF. First page in 0.77 s; page 1,500 in 0.27 s; 497 entries in the contents; find "binary search": 306 hits in 13.7 s; zoom; select and copy; 60 Page Downs in 0.58 s; a pin; Back and Forward; memory from 380 to 1,173 MB after paging through; after a restart the PDF reopens at page 1,777 with its pin; the file never written.
- `p27-readers-use` (53): a 40-chapter EPUB through keys (inside the page too, Ctrl+Tab included), wheel, End and Home, the contents, the map, dark and light themes, A+ and A−, pages and scroll, find, a pin, Back and Forward, a marker pen on a selected word, the AI helper with a selected passage (to a stand-in service on this computer: only the passage was sent), Save greyed; the EPUB and a PDF changed on disk (more pages, broken, mended); pictures next and previous, turning and zoom keys, a picture changed on disk; a comic paged through, one and two pages; the app closed and started again: tabs, places and pins back.

Then the whole set, the same evening: 83 of 83 checks of `npm run test:app` and 979 of 980 probe checks in 37 probes. The one that failed was real: stepping to the next picture showed the size of the picture before under the new name until the new one was drawn. It is fixed, and `p27` now fails if the old size is ever seen (`p27` then 54 of 54, `p25` 70 of 70). The packaged 1.1.0 (`release/win-unpacked`) then passed the 83 and `p3`, `p13`, `p18`, `p25`, `p26` and `p27` (292 checks): the PDF worker, the book engine and the 7-Zip reader all load from inside the package. The installer's "Open with" entries were compiled into it but not yet seen in Explorer after an install.

Faults these found and fixed on the way: the AI and Search panels took the keyboard from the page at every tab switch (they now take it only when first opened); a place moved to just before closing the window was lost (the places are now written before the window closes, `keepPlacesBeforeClose`); a PDF reopened in a tab that was not in front was laid out at zero width (the place is now kept until the tab is first seen); page turns inside a book did not reach the trail; raw library messages ("End of central directory not found") shown to the person.

Known and left as they are:

- PDF find reads every page's text the first time; on 2,288 pages that is 9 to 14 s, and the count of hits grows while it goes. Later finds are quick.
- Memory grows while paging through a very large PDF (about 1.2 GB for the whole app after jumping across 1,500 pages).
- Printing goes to the Windows print dialog; only a real printer can show how the pages come out, and that has not been tried.
- DjVu, CBR (RAR comics), TIFF, `.xlsx` and very large PDFs through native PDFium are not in 1.1 (see the plan).

### Changing a PDF (1.1, 2 Dec 2026, the owner's word: "add the pdf editing in this version itself")

`src/kinds/views/pdfEdit.ts` (the Edit button and its row of tools), `src/kinds/pdfium/` (PDFium in a worker), `src/kinds/views/readerDialogs.ts` (password, new password, signature pad), `pdfAppend`, `pdfWriteNew`, `pdfGoBack`, `pickPdf` in `electron/main.cjs`.

**The rule.** A PDF is only ever changed by adding to its end. A PDF reader shows the last revision of a file; each save adds a revision after the last byte (an "incremental update"), and every earlier byte stays where it was. `pdfAppend` in the shell refuses any save whose bytes do not start with every byte of the file as it is on disk ("EREWRITE"), or when the file has changed since it was read ("ECHANGED"). So "never changes what you did not touch" holds for PDFs too, and going back is exact: an earlier save is literally the file's first N bytes (More → Earlier saves; `pdfGoBack` keeps a copy of the file as it was in `%APPDATA%\Lampnote\pdf-earlier` first, and checks that N ends at a `%%EOF`). Three things cannot be added to the end and so always make a **new** file, never touching the one open: blacking out (the text under a box must be gone from every revision, so the file is written anew), a copy with a password and a copy without, and a clean copy. `pdfWriteNew` refuses the source's own path ("ESAME").

| Tool | Done by | Saved |
|---|---|---|
| Highlight (select words, or drag anywhere), Text, Draw, Picture (from a file), Sign (drawn or typed, placed as a picture) | PDF.js's own editor (`annotationEditorMode`, the `switchannotationeditorparams` and `editingaction` events) | added to the end, on Ctrl+S |
| Filling in a form | PDF.js (`AnnotationMode.ENABLE_FORMS`; no script ever runs) | added to the end, on Ctrl+S |
| Pages: turn (kept in the file), remove, move, add from another PDF | PDFium (`FPDFPage_SetRotation`, `FPDFPage_Delete`, `FPDF_MovePages`, `importPages`) | added to the end, at once |
| Copy pages into a new PDF | PDFium `extractPages` | a new file |
| Black out (selected words, or areas dragged over) | PDFium redaction (EmbedPDF's own additions to PDFium: a redact annotation, then `applyAllRedactions`, which takes out the text, pictures and drawing under it) | a new file, written whole |
| A copy with a password, a copy without, a clean copy | PDFium (`setDocumentEncryption`, `removeEncryption`, a whole save) | a new file |

- **Which PDFium.** EmbedPDF's WebAssembly build of PDFium, run in a worker of its own (`src/kinds/pdfium/worker.ts`, loaded the first time a tool is used; 4.6 MB). Compared on 2 Dec 2026 with PDFium through Rust (`pdfium-render` and a `pdfium.dll`) and with plain native PDFium: (1) it is the same engine, but EmbedPDF's build adds about 140 functions plain PDFium does not have, among them true redaction, setting and removing a password, and editing bookmarks, which a Rust or native build would have to write by hand; (2) a hostile PDF can only break the worker, while native PDFium (whether called from Rust or not: Rust does not make the C++ inside it safe) would run with the app's rights, in the main process where a crash takes every tab with it; (3) it needs no DLL shipped. Its price: it holds the whole file in memory while a tool runs (fine for an action a person asks for; reading still goes through PDF.js a piece at a time).
- **Two engines, one file.** PDF.js draws and makes the marks; PDFium changes pages. They never hold changes at the same time: a page tool first asks to save unsaved marks, then works on the file as it is on disk, and the view reads the file again after every write (a document PDF.js has open must not be saved twice: its second save would be built on the file as it was first read).
- **What PDFium's save does by default.** EmbedPDF's own `saveAsCopy` writes the whole file anew: measured on the owner's book, a save with no change at all kept only the first 8 bytes the same and changed the size from 66,555,705 to 66,312,937 bytes. Lampnote calls PDFium's `FPDF_SaveAsCopy` itself, with the flag for an incremental save (1), and the flag for a whole one (2) only when making a new file. On the owner's book one change adds about 1 MB; a mark drawn and saved through PDF.js adds about 4 KB, in 0.8 s.
- **Black out on a turned page.** PDFium counts a box in points from the top-left corner of the page as shown (turned by the page's own /Rotate, at 100%), which is PDF.js's `getViewport({ scale: 1 })` of the page. Taking the page's unturned corners instead left the words in place; `p28` blacks out on an upright and on a turned page.
- **Dirty means not yet written.** PDF.js counts marks as saved as soon as it has made the bytes; Lampnote keeps the tab marked as unsaved until the shell has written them, so a write that fails (a read-only file) leaves the marks unsaved and closing still asks. A drawing is put in after each stroke (PDF.js would hold it open until the tool is left, and closing the tab would not have asked).
- **The PDF changed on disk while marks are unsaved:** the marks stay on screen; saving offers a new PDF (the file as Lampnote read it, with the marks), after which the tab shows the file as the other program left it.
- **Passwords** are kept in memory only while the PDF's tab is open (the page tools read the file again with it), never on disk; `p28` scans the data folder for the password.
- **Printing** puts filled-in fields and marks, saved or not, on the paper (`AnnotationMode.ENABLE_STORAGE`).
- **Pages in the theme's colours** (the eye button): PDF.js's page colours (made for high-contrast reading) with the theme's background and text colour; pictures keep theirs. The viewer takes them up when a document is set, so a change of theme reads the PDF again at the same place, after the theme's colours are in place (`applyTheme` emits `theme`), and waits while marks are unsaved. `p28` reads the page's corner pixel in Midnight, Sepia and "as printed".
- **Full screen** (found by the owner: it went blank): the window's grid has three rows (title bar, body, status bar), and hiding the title bar let the body slip into its 40-pixel row. Each part now keeps its own row (`kinds.css`), and in full screen those two rows close up. `p28` checks the pages fill the window, and that Esc brings it back.
- A second click on the tool in hand puts it down. The status bar of a PDF says Saved or Unsaved changes.
- **EmbedPDF 3.5 as the one engine** was tried the same night on the branch `embedpdf-trial`: see [EMBEDPDF_TRIAL.md](EMBEDPDF_TRIAL.md) there (and `apps/LAMPNOTE_EMBEDPDF_TRIAL.md` outside the repository). It has every feature, saves by adding to the end, fetches nothing; it opens the 2,288-page book in about twice PDF.js's time, uses about 0.5 GB more memory, cannot put the theme's colours on pages, and Lampnote's own tools would need wiring again. Recommended for 1.2, not 1.1.

`scripts/probes/p28-pdf-edit.mjs` (55 checks) does all of the above with a real mouse and keys, and reads every saved file again with PDFium in Node (`scripts/lib/pdfiumCheck.mjs`), apart from the app: drawing, Ctrl+Z and Ctrl+Y, text, a highlight, a signature, a picture chosen through the file box, Ctrl+S (the file still starts with every byte it had), a form field typed into (its script never runs), each page tool (each time: added to the end), copy pages, earlier saves and going back, black out on an upright and on a turned page (the words gone from the new PDF's text and bytes; the source unchanged), a password copy (does not open without it; opens in Lampnote with it), a copy without, a clean copy (one revision), the file rewritten by another program while marks are unsaved, the shell refusing bytes that would not keep the file, a read-only file, closing with unsaved changes. `p26` saves a drawn line into the owner's 2,288-page book: 4 KB added in 0.8 s, and the tab says "unsaved" until the write is done.

Faults found while building it: the tab counted marks as saved before they were written (above); a drawing was not counted until the tool was left (above); black-out boxes landed beside the words on turned pages (above); PDF.js 6 no longer has `convertToViewportRectangle`. And two older ones, found because `p28` presses dialog buttons that the earlier probes never pressed: **since 0.1.1 a button that had the keyboard stretched across its row** (the focus-ring rule in `app.css` had lost its body in the tab-row change, commit `46951dc`, and fused with `.titlebar-title`), so in every dialog whose main button has the keyboard, "Don't save" and "Cancel" jumped aside as they were pressed and the first click missed; and closing the tab of a PDF, book or picture wrote an empty "version" of it into Lampnote's history.

With all of this in, the whole set passed on 2 Dec 2026: 83 of 83 checks of `npm run test:app` and 1,040 of 1,040 probe checks in 38 probes (1,046 after the full screen, theme and tool fixes; `p28` then 61). The packaged 1.1.0 then passed the 83 and `p3`, `p13`, `p25`, `p26`, `p27` and `p28` (276 checks): the PDFium worker and its WebAssembly load from inside the package.

Not done: title and author (PDFium's `setMetadata` is not kept by its save in this build), comments in a side panel, digital (certificate) signatures, editing the PDF's own text.

### From 1.1.1: one engine, EmbedPDF (3 Dec 2026)

Everything above about PDFs describes the PDF.js view of 1.1.0. It is gone: **from 1.1.1 a PDF opens in EmbedPDF's whole viewer, and that is the only PDF engine in the app** (`src/kinds/views/pdfView.ts`; `pdfjs-dist`, `pdfEdit.ts` and the `pdfEngine`, `pdfScroll` and `pdfSpread` settings were taken out on 3 Dec 2026). The viewer is built from Lampnote's own fork of EmbedPDF 3.5.0, public at <https://github.com/TEJA4704/embed-pdf-viewer> (branch `lampnote`), with eight changes in its source: the memory of pages read, the engine's memory budget, Page Down and Space, a late cursor update, page colours that leave pictures alone, arrows that leave a text field in a toolbar, turned pages that print as they are seen, and page colours that reach a picture which is mostly see-through (a browser's shadow or hand-drawn border, which had left white boxes on a dark page). The first five are offered upstream (pull requests 1197 to 1201 on `embedpdf/embed-pdf-viewer`). The fork, how it is built and packed (`scripts/embedpdf-fork.mjs`, `vendor/embedpdf/`), what the view keeps of Lampnote's own (saving by adding to the end, a new PDF for blacking out, earlier saves, passwords, the Outline panel, places, find, full screen, links, printing, page colours, the view remembered for each file), the figures on the 2,288-page book and what is still open are in **[EMBEDPDF_FORK.md](EMBEDPDF_FORK.md)**. Its probes are `p29-epdf-read.mjs`, `p30-epdf-edit.mjs` and the eleven of the third sweep (`p31` to `p41`, below), with helpers in `scripts/lib/epdf.mjs` (the viewer lives in a shadow root).

Things to know before touching it:

- After changing the fork: `node scripts/embedpdf-fork.mjs build`, then `npm install`. The packed files are named after their contents because npm kept the old copy of a rebuilt package that had the same file name. They are committed (`vendor/embedpdf/*.tgz`), so the repository builds without the fork beside it.
- The viewer says a document is saved the moment it hands its bytes over. The tab is saved only when the shell has written them (`handingOver` and `saving` in the view).
- The viewer applies a remembered view (size, layout) before its pages are laid out, and stays at the top: the view goes to the remembered spot itself, a moment later (`pendingPlace` in `onOpened`).
- A second view of the same PDF (side by side) is made with `second = true`: the viewer's own read-only mode, no memory of its own, and it reads the file again on `pdf:saved`.
- The password of an open PDF lives in `openPasswords` (by tab, in memory only): a second view and a PDF made from pages of the first use it.

**The PDF bar, after the owner's report on the published 1.1.1 (3 Dec 2026).** Switching to EmbedPDF had put its own toolbar where Lampnote's calm PDF bar of 1.1.0 was: the features were there, but hidden (layouts behind a small icon, page colours two menus deep, the tools over six tabs), and some were gone (full screen kept every bar, right-click did nothing, a second click no longer put a tool down, the map beside the pages). The probes had asked the viewer whether it *can* do each thing, never whether a person can *find* it. Now, all through the viewer's own layout and Lampnote's listeners on its element (no change to the fork):

- One bar (`addBar('main', …)` in `baseConfig`): the document's menu, pages, contents, size, **Layout** (one or two pages, cover, scrolling, page by page, fit, turn, "Slide when turning pages"), **Original colours**, pan and pointer; **Edit** in the middle; find, comments, **Reading mode**, **Full screen** at the end.
- **The tools are in the main bar itself** (4 Dec 2026, the owner: "keep all these items in the bar itself while removing the Edit icon"; earlier that day an Edit row, before it a menu): in its middle, Edit text, the everyday tools as icons (Highlight, Draw, Text, Note, Picture: taken where they are by `tool:*`, a second click puts them down; Signature opens its panel; Black out goes to the Redact row, where marks are applied), Style, Undo, Redo and **More tools** (a menu of the six kinds, whose rows open under the bar and end with **Done**, `mode:view` relabelled). The viewer's tools work outside their own rows. In a narrow window the bar's own overflow menu takes the least needed first (by `importance`). Icons of Lampnote's own (`OWN_ICONS`: Default size, Edit text) are given to the viewer as 24 × 24 path data (`icons` in its config).
- **Reading mode and full screen**: the bars float over the pages (`position: absolute` through `::part`, the host `position: relative`) and glide in and out (a 220 ms slide and fade; reduced motion: a fade only) when the pointer comes within 40 px of the top, and go 380 ms after it moves below them. Until then they were switched off and on, and each time the pages' area changed size and every page was laid out and drawn again ("stuck and slow"); `p44` checks that the area keeps its size and the bar is in within 300 ms.
- New marks are **not selected** (`plugins.annotation.afterCreate.select: false`): a selected mark's small menu opened over the next lines and swallowed the next drag. Esc is the PDF's also when the keyboard is on the window itself (`onWindowEsc`). **The whole UI sweep of that day** (both views and every menu, its findings and fixes) is in **[UI_SWEEP_2026-12-04.md](UI_SWEEP_2026-12-04.md)**, checked by `p44-ui-sweep`.
- **One source of colours:** the theme colours the bars and the pages. "Original colours" (`pdfOriginalColours`) shows the pages as printed. The paper, sepia and dark choices of 1.1.0 (`pdfTint`) are gone; the themes are those choices.
- **Reading mode** (Alt+R, the book button) and **full screen** (F11) show only the pages: the bars are hidden with `embedpdf-viewer::part(toolbar-…)` and come back while the mouse is at the top edge. Full screen also hides the row of tabs (`.tabbar`, which the rule had missed since 0.1.1).
- **Esc**, one thing at a time: a menu of the viewer's, the tool in hand, a panel, the row of tools, full screen, reading mode. A **second click** on the tool in hand puts it down. **Right-click** opens Lampnote's own menu (with Copy, Highlight, Underline and Strike out on selected words).
- The **map** beside the pages is back; "you are here" sits under whatever bars show (`measureBars`, watched with a `MutationObserver`; its call had been lost).
- **Undo back to the start** clears "Unsaved changes": the viewer calls a document changed for good once anything changed, so Lampnote goes by Undo's and Redo's availability (`undoneToStart`; history kept to 100,000 steps so none is dropped; never after blacking out).
- EmbedPDF features its own bar never showed are reachable now: the contents panel, the files attached to a PDF and the list of keys (document menu).
- `p42-pdf-bar-reach` checks all of it, starting with 27 things of 1.1.0 within two clicks of the bar. The probe helper opens Edit by itself when a probe asks for a kind of tools (`scripts/lib/epdf.mjs`).

**Edit text: the PDF's own words (3 Dec 2026, the owner's word "add the basic text editing").** EmbedPDF's viewer has no tool for the words a PDF is made of (its "Text" tool adds a free-text mark on top), but the PDFium inside it can change them. So Lampnote does it in its own PDF worker (`src/kinds/pdfium/text.ts`, `worker.ts`, `tools.ts`), and the view draws its own small mode over the pages:

- **Edit → Edit text** (first under Edit), or **right-click → "Edit the text here…"**. A thin box shows the **line** under the mouse; a click opens a box to type in over it. Enter puts it in, Esc leaves it as it was, a click elsewhere puts it in. A line emptied is removed. A click on a blank spot adds a new line there (Helvetica, black, 12 pt, upright as the page is shown, also on a page turned by its own `/Rotate`).
- **Lines, not pieces (4 Dec 2026, the owner's report on his own book).** PDFium's text objects may be whole lines, words or single letters: "Think in Patterns" places every letter apart, leaning a little, for a hand-written look (page 9 of its sample: 1,235 pieces, 940 of them one letter), and the first build offered a box holding "F". `src/kinds/views/pdfTextLines.ts` makes lines: a piece joins a line when it is nearly its size, its middle lies within the height the line's letters take up (a quote mark sits high, a comma low, so it is measured against the whole line, not the letter before it), and it starts within one and a half sizes of the line's end (table cells and columns stay apart); fonts may differ along a line. A line is changed as one (`{ do: 'line' }` in `text.ts`): its first piece takes the words, straightened (its lean rounded to a quarter turn when within 10°) onto the middle of the letters' baselines, and the other pieces go. In that book the words stay in its own font. Drawn decorations (an underline) are lines of their own and keep their length. Note: PDFium's incremental save writes again the fonts a changed page uses, so one change adds about 1.2 MB to that 1.3 MB sample.
- **The page area, with a panel open.** The view found the pages' area from the first page picture in the viewer, which was a thumbnail whenever the Thumbnails panel was open: Edit text then did nothing at all, in silence. It is now the clipped box the size `stage.getViewportSize()` reports (the probe helper `origin()` likewise). Panels open when the PDF is read again (a change shown, a save) are opened again (`panelsBefore`).
- **Never silence.** A page with no words of its own (a scan) says so the first time it is clicked; a line that cannot be read, a click where no page can be told, a refusal: each says what happened, and refusals add what Edit text can do ("one line at a time, in the PDF's own font…") and that a full PDF editor is for more (the bar's hover text says the same).
- **Fonts.** New words go in the piece's own font. A font in a PDF often holds only the letters it used: then the piece takes the standard font closest to it (Times, Helvetica or Courier, by its flags; the person is told). The standard fonts write the Western letters only, so words in other alphabets (Telugu, say) are **refused in plain words, naming the letters, and nothing changes**. Every change is read back from the page before it is kept (a piece not yet on a page has no words to read: the first build checked a new line before placing it, and refused every new line; caught by a check in Node before the probe ran).
- **How it is kept.** Each change runs on the PDF as it is now (the file, or the last change, with the viewer's own marks and a changed title folded in by `download('incremental')`) and comes back as that PDF with the change **added to its end** (`FPDF_SaveAsCopy` with `FPDF_INCREMENTAL`). The view opens it at the same place (`pendingBytes`, given to the viewer by `sourceOf`); Save adds it to the file like any change. A PDF locked with a password stays locked, the new words encrypted too.
- **Undo.** Ctrl+Z (while Edit text is on; the pages never take the keyboard, so the keys are the window's, `textKeys`) and the bar's Undo go back one change to the text. When marks or the title were changed after the last text change, Undo refuses and says why (going back would drop them).
- **Not while blacked out.** Blacked-out words leave the file only in a new PDF; text changed then would be added to this one with them still inside. So Edit text asks for that save first.
- **Not in the second view** (side by side, read-only).
- `p43-pdf-text-edit` (33 checks) does all of it with the real mouse and keyboard, then reads the saved file with a fresh PDFium; since 4 Dec also a line written letter by letter with the Thumbnails panel open, and a page that is only a picture.

## The calm UI (5 December 2026)

The owner's design brief and decisions are in [UI_DESIGN_PROPOSAL.md](UI_DESIGN_PROPOSAL.md); what was built:

- **Icons** come from `src/ui/icons.ts`: Lampnote's names (`LUCIDE`, plus two drawings of our own in `OWN`), each as path data; `icon()` in `dom.ts` asks it. The PDF viewer's icon names map to ours in `VIEWER_ICONS`; `viewerIcons()` is given to the viewer, which is made again (`lookKey`, with the page colours) on `icons:changed`, emitted only once a new pack is in use (the setting changes first, the pack loads after: listening to the setting made the viewer again too early, with the old icons, found by `p45`).
- **Icon packs** (`src/ui/iconPacks.ts`, main process `listIconPacks`, `installIconPackFile`, `installIconPackUrl`, `removeIconPack`): files in the data folder's `icon-packs` folder; `checkPack` keeps a pack only if every drawing is path data. Pack makers: [ICON_PACKS.md](ICON_PACKS.md).
- **Built-in packs**: Fluent and Phosphor in `src/ui/packs/` (made with `scripts/make-icon-pack.mjs` from the maps in `scripts/icon-maps/`; their MIT licences beside them and copied to `dist/licenses` by `vite.config.ts`). `BUILT_IN` in `iconPacks.ts` imports each only when chosen (its own chunk, ~66 kB); a pack file of one's own named Lucide, Fluent or Phosphor is refused by `keepIconPack`.
- **The palette's rows** keep room for an icon and a group when any row has one, so every name starts in one column (the recents' clock had pushed theirs aside).
- **The rail** replaces the row of sidebar icons (`.rail` in `shell.ts`); `FOLDER_ONLY` sections are left off without a folder.
- **The status bar**: spans with `status-tech` show only on hover (or with `statusDetails`). p0 hovers the bar before clicking the zoom.
- **Settings**: the section list and the search are built after the sections (`settings-layout`); the search box is the dialog's first field now.
- **The palette** keeps `recentCommands` (six, latest first).
- **Found by the full run after it:** Esc did not close Settings once its search box had the keyboard (it now empties the search, then closes); and **a book lost its place when its room changed size** (the window resized, the sidebar shown or folded): Foliate.js went back to the chapter's start, and its own CFI address could not bring it back in the new layout. The book view keeps the reader's own `place` (moves made by a resize are not counted) and, when a resize has settled (320 ms), goes to the same share of the same chapter (`keepPlace` in `bookView.ts`). It had been hidden: p36's check sat at the book's end until the rail changed the room. The next full run showed that move costing the reader their selection: opening the AI chat beside a book is such a resize, and the question went out without the passage (p27). Now the book stays put when it kept its place itself, and a passage selected before the move is selected again after it.

## A PDF's text selected in reading order (5 December 2026)

The owner's report on his own book: a selection took in the diagonal watermark and skipped a whole box. A PDF keeps its text in the order it was drawn (the sample's page 16, as PDFium reads it: the watermark first, then the header and the foot, the main text, and the two boxes last), and EmbedPDF's selection is a range of character numbers in that order. Fork change 9 (`@embedpdf/plugin-selection`, `src/reading.ts`) works out each page's reading order once per text layout and makes the selection cover what lies between its ends in that order; text turned off the page's axes is decoration (never hit, highlighted or copied). Highlights made from a selection follow, since they are built from the selection's line boxes; `readText` (Copy, the AI chat) gives the same order. Details and limits in [EMBEDPDF_FORK.md](EMBEDPDF_FORK.md) (change 9). Probe `p46-pdf-reading-order` (11 checks) drags with the real mouse on a page made like the book and on the owner's page 16; it reads the text from the viewer, never the clipboard.

A watermark that is upright but faint is not caught (the geometry the selection gets has no colour); a diagonal one is.

## Selecting a PDF's text by dragging: tables, edges, gaps (5 December 2026, evening)

The owner's second report on his own book (page 24): "if I dragged the mouse left it is selecting the left side and when dragged right then selecting right", and "the mouse is not scrolling down automatically". Both were faults, and a sweep of the same family (selecting with the mouse) found five more. Fork change 10 holds the fixes in EmbedPDF ([EMBEDPDF_FORK.md](EMBEDPDF_FORK.md)); two are Lampnote's own.

| Fault | Cause | Fixed |
| --- | --- | --- |
| A drag from the "From my notebook" box into the table took only the table's columns on the pointer's side | The page draws the box last and the footer first. Change 9 ordered line by line: the box's short last line held back the table's left-hand cells while the right-hand ones went ahead, and the footer (starting right of the "#" column) filed that column after itself | The reading order works on blocks (a paragraph, a whole table row by row, a box), each kept as drawn, ordered as wholes. Page 24 reads: header, text, box, heading, table row by row, footer; page 16 still reads as change 9 made it |
| A drag held at the bottom (or top) of the pages did not scroll them | Nothing scrolled during a selection | Within 28 px of the edge or past it the pages scroll, faster the further out; the selection follows onto the pages that come into sight; sideways too when zoomed in; the wheel turned during a drag is followed |
| A drag into a margin, the gap between two pages or below a page's text left the selection where it last touched a letter | Off the letters the drag was ignored | The nearest place in the text: the line at that height, the page's start or end, the page before or after |
| A triple click selected only a word | The second click brings the selection handles; the third landed in a handle's grab padding | A press within 400 ms and 6 px of the one before goes through a handle to the text |
| A drag that started on a link (the contents page) selected nothing | The link took every press | A press on a link that moves 4 px is handed to the page; a plain click still follows the link |
| A click beside the page (the grey gap) left the selection standing | Presses over a gap were left to panning | They clear the selection first |
| Ctrl+A on a PDF did nothing (Lampnote) | The PDF view had no "select all" | `selectAll()` in `pdfView.ts`: all of the PDF's text |
| The Edit menu's Copy on a PDF copied nothing (Lampnote) | The PDF view had no `copy()`, so it fell to the window's own copy | `copy()` runs the viewer's `selection:copy`, as Ctrl+C does |

Also new: Shift+click on text extends a selection. Probe `p47-pdf-select-drag` (28 checks) does all of it with the real mouse on made PDFs and on the owner's pages 2 and 24. It never touches the clipboard: the viewer copies through `navigator.clipboard`, and the probe puts a stand-in there first and reads what the Edit menu's Copy hands it. Five older probes (`p29`, `p33`, `p36`, `p37`, `p44`) still use the real clipboard; run them where the clipboard does not matter, or keep its text and put it back (as the 5 Dec run did in PowerShell).

Not changed: the floating Copy / Highlight bar stands just under a selection and covers the lines there until the selection is cleared (EmbedPDF's design), and a drag that starts on blank page space draws a box that selects marks (the pointer tool's marquee), so a text selection starts on the letters.

## Hover, areas, and AI on this computer (6 December 2026)

The owner's three points: copying "the letters or contents or diagrams" of a part of a page; More tools' rows showing nothing under the mouse ("can you check if we have these kind of visual … bugs"); and whether "This computer" covers LM Studio besides Ollama, with Mistral and Gemini to be tried with his keys.

**Hover.** `pdfView.ts` gave the viewer its theme (`themeOf`), and `hover` was `--surface`, the same colour as the viewer's bars and menus: in every menu and bar of the PDF view, in all fifteen themes, nothing changed under the mouse. Hover is now a little of the text colour in that surface (10%, 16% in dark themes). Probe `p48-hover-every-theme` reads the window's pixels in all fifteen themes at a spot inside (and just outside) each row and button of nine kinds — the PDF bar, More tools, Layout, Lampnote's menu bar and a menu of it, the right-click menu, the command palette, a tab, the side rail, the status bar — with the mouse away and over it; a change of 10 or more in red, green or blue counts. Before the fix it failed the PDF bar, More tools and Layout (no change at all) and the tabs (5 to 8, too faint: `.tab:hover` is now 8% of the text colour in the background); a chosen row (Layout's current page layout) and a pressed tool had no hover look in EmbedPDF itself (fork change 11).

**Select an area.** EmbedPDF's snapshot tool was on (`features.snapshots`) but in no bar. It is now "Select an area (copy it as a picture, or its text)" (`lampnote:area`; a second click puts it down). In 1.1.1 it sat beside Pan and Select, where the bar moved it into the overflow menu at 1360 px; from 1.1.2 it is first in the "everyday" group in the middle of the bar (it reads, the tools after it mark), where it stays in sight at usual widths. Under the box: Copy picture (`lampnote:area-picture`: the PNG to the clipboard; unlike the viewer's own Copy the box stays, so its text can be copied too), Copy text (`lampnote:area-text`: `selection.readTextIn`, fork change 11; "no words in this area" for a picture), Save picture (the viewer's save, through Lampnote's Save box). Esc lets the box go first and leaves the tool in hand (one Esc did both). Probe `p49-pdf-area-copy` (14 checks; a stand-in clipboard), also on the owner's page 6 (the robot Bit: its picture, then its name).

**AI on this computer.** "This computer" was Ollama only. It now asks, at once and for a moment each, Ollama (its address in Settings) and LM Studio (`localhost:1234/v1`), Jan (`1337`), GPT4All (`4891`) and llama.cpp's server (`8080`), and lists the models of each that answers; a model of the others is kept as `<program>::<model>` (`electron/ai.cjs`, `LOCAL_PROGRAMS`) and shown as "model · LM Studio" (`modelName` in `aiPicker.ts`). Its answers stream through the same OpenAI-format code as the services (`startAt` in `ai-compat.cjs`); a program that is not running is named in plain words. Checked with Ollama on this PC and a stand-in LM Studio.

**Mistral and Gemini (the owner's keys, from his own environment file, used in memory only; never printed or saved).** Lampnote's own `ai-compat.cjs` was run in Node with a stand-in for Electron's key store. Neither key can chat today, for reasons of the accounts, not of Lampnote: Mistral answers 402 "You need a subscription to access this API" — its documentation (Usage and rate limits, read 6 Dec 2026) says free mode now covers Vibe and Studio "but no API usage", and requests fail with 402 until pay-as-you-go credits or a Pro, Education or Team plan; Gemini answers "Your prepayment credits are depleted" for every model, free ones too — the key's project is on prepaid billing with no credit, and Google's pricing page (read the same day) still lists a free tier on some models (for example `gemini-3.8-flash`, `gemini-4-hydrogen`), not on `gemini-4-carbon` or `-neon`. Changed: Mistral is no longer marked free and its note says why; both 402s now say what to do; the model lists leave out models that cannot chat (OCR, fill-in-code, live voice, music, image, robotics and agent models: Mistral 35 → 26, Gemini 47 → 25); Gemini's names lose their `models/` prefix and its free-tier families (Flash, Hydrogen, Gemma) come first.


## The UI sweep of 6 December 2026: keyboard, contrast, scale, names

After the hover sweep, before pushing (the owner: "Sweep, then push"). Four families of what a person sees, none checked before, in probe `p50-focus-contrast-scale` (19 checks):

| Family | How it is checked | Found and fixed |
| --- | --- | --- |
| Keyboard focus | Tab through a PDF tab, and the arrow keys through each bar (a bar is one Tab stop); at each of the 41 stops the window's pixels around it must change when the keyboard comes and go back when it leaves; Paper and GitHub dark | The zoom field showed nothing (fork change 12: a ring) |
| Contrast | The words of the menu bar, the tabs, the status bar, the rail, the PDF bar, a menu of the menu bar, More tools, the command palette and Settings, against what is behind them (layers and fading counted), 4.5:1 (3:1 for large text), turned-off controls left out; all fifteen themes | `--faint`, the colour of hints, shortcuts, palette groups, help lines and the status bar, was about 2.5:1 in every theme: each theme's `--faint` (and `--muted`, where short) is now the nearest colour toward the text with 4.6:1 on `--bg`, `--surface`, `--surface-2` and `--accent-soft` (`src/styles/themes.css`). Paper's accent `#b4532a` → `#b0522a` (4.6:1 on its background; the Done button, its swatch in Settings). Words on the PDF view's chosen tint and its hover in dark themes (fork change 12) |
| Scale and size | At 150% and 175% (1280 px) and 100% in an 860 px window: no control off the window, none over another, no cut words, the Layout menu inside the window | Nothing |
| Names | Every button and field of the bars and the PDF view has a name (aria-label, title or words) | Contents links all said "Go to destination" (fork change 12: "Go to page N") |

## What the automated run covers

`npm run test:app` starts the real app (the packaged one when `LAMPNOTE_EXE` is set) and checks:

- start-up; byte fidelity on ten edge cases and on real documents (opened and written back unchanged); one-line edits;
- live reload of outside changes, including "replace the file" saves; versions;
- five faults found by an outside review of the first build (Save As discarding another tab's edits; non-Latin text saved wrongly into a Latin-1 file; an AI suggestion applied to the wrong passage after an outside edit; a chart switching to another table; a package missing the CSV behind a chart);
- PDF of a real document (bookmarks present, Telugu and maths fonts embedded);
- renaming keeps private notes and versions; "changed since last read" for an unopened document;
- Git status, show, commit and log;
- a code block runs only after Windows asks; a switched-on plugin loads and a switched-off one does not; a theme file loads; the page has no Node access and cannot fetch from the internet;
- the menu bar; all fifteen themes; the room under the last line;
- a click in the middle of any line lands on that line, in a document with every block the editor draws (table, diagram, maths, HTML, contents list); a double-click and a drag with the real mouse select the right word; the text does not move while the mouse button is held;
- table cells with the real mouse: a drag selects exactly the words under it and leaves them formatted; selecting or clicking in and out never changes the file; a click puts the caret on the clicked word; typing over selected words keeps the Markdown marks;
- what shows on screen, read from the window's pixels: selected text is visibly highlighted in front matter, headings, paragraphs, code, quotes, note boxes and lists, in all three views and all fifteen themes; in the reading view words in a table can be selected and the selection shows; after the reading view a table takes typing again; the Down arrow walks from the first line to the last through a table;
- the AI panel: the switcher lists every service, picking a model switches to it, "nothing extra" sends only the question, each answer names its model;
- the AI helper against a stand-in service on the same computer: the list of services, key saved and never sent back, model list, streamed answer, a used-up limit explained, no key over plain `http://` to the internet;
- data kept under the old name ("Patram") is carried over on first start, and the AI key is not.

## The probes (the bug sweep of 1 Dec 2026)

`npm run test:probes` runs the files in `scripts/probes/` one after another (about 15 minutes; `npm run test:probes -- p3 p7` runs only those). On 2 Dec 2026, after the text formats work, all 443 checks in 23 probes passed (`p13-never-lost` and `p14-very-large` are new), with the 83 checks of `npm run test:app`. Later that day `p14b-large-restore` was added and the packaged 1.0.0 passed the 83 checks and `p3`, `p13`, `p14` and `p14b` (89 checks). They were written for a sweep of ten families of faults, five common and five rare, after three selection faults in a row reached the owner. Each probe drives the real app with a real mouse and real keys through `scripts/lib/launch.mjs`. On 1 Dec 2026 all 388 checks in the 21 probes passed, together with the 83 checks of `npm run test:app` at 100%, at 125% and (84) in a small window. The 83 and nine of the probes (zoom, keyboard, table cells, the typing race, hostile documents, tabs and chat history, the AI waiting sign, large documents) were also run against the packaged app.

**The windows run out of sight (3 Dec 2026, the owner's word: they kept popping up over his work).** `launch.mjs` and `app-smoke.mjs` set `LAMPNOTE_BACKGROUND=1`, and `electron/background.cjs` then opens the window off every screen, never takes the keyboard (`showInactive`, `focus` does nothing), leaves it off the taskbar, and tells Chromium not to slow a window it thinks is hidden (so pictures, timers and screenshots behave as on a screen). Every position the window reports or is given is moved by one fixed distance, so the checks of where and how large it opens see the same numbers as before; maximize and full screen are imitated at the main screen's size. `LAMPNOTE_SHOW=1` puts the windows on the screen again, to watch a probe.

Keep the mouse away from the app windows while they run: a real mouse move over a test window arrives as "no button held", and the editor then ends the drag a probe is making. Drags made through `launch.mjs` notice this and repeat themselves; before that was added, about one drag in ten came out short and looked exactly like a selection fault.

| Family | Probe files | What the sweep found and fixed |
| --- | --- | --- |
| 1. Selection, mouse, clipboard (common) | `p1`, `p1b`, `p1c` | A right-click in the document did nothing: there is now a menu (Cut, Copy, Paste, Select all, link actions; `src/ui/editorMenu.ts`). The highlight painted whole bands, to the page edge after a line end and in the margins: it now covers only the selected words (`src/editor/selectionLayer.ts`). Lists pasted from a web page came in as `-   item`. |
| 2. Keyboard and editing (common) | `p2`, `p2b` | Ctrl+Shift+= and Ctrl+Shift+- never matched on a real keyboard (Shift turns "=" into "+"). Ctrl+Shift+Z did not redo. In a table cell, Ctrl+Z put the screen back but left the typing in the document, and Ctrl+S saved the text from before the cell was opened. |
| 3. Files and data safety (common) | `p3` | The offer to restore unsaved text vanished after seven seconds and the first edit anywhere then threw the safety copy away. Saving a read-only or locked file answered with raw Windows error text, two seconds late, and again at every autosave. |
| 4. Drawing and layout (common) | `p4`, `p4b` | A wide table, formula or HTML block made the whole page scroll sideways. Many-column tables broke words letter by letter. With both side panels open in a small window the document was 10 px wide. The app could grow wider than its window. A list ten levels deep left its column. Status bar text was about 2.5:1 against the page. A long pop-up list ran off the window at high zoom. |
| 5. Settings and saved state (common) | `p5`, `p5b` | A session file or a safety copy of the wrong shape stopped the app from starting. Settings were taken as they came (a zoom of 99999%, a text size of 0, a list that was not a list). On a 125% or 150% screen the window grew by a few pixels at every start. |
| 6. Unusual characters (rare) | `p6`, `p6b` | Nothing: emoji made of parts, right-to-left text, accents written two ways, invisible characters, invalid bytes and odd line breaks were all kept byte for byte and edited as whole characters. |
| 7. Things happening at once (rare) | `p7`, `p7b`, `p7c` | **Typed letters were lost** when another program rewrote the file during typing (the merge fetched its code between reading the screen and writing the result). An autosave could overwrite another program's change made a moment before. The Stop button of an AI answer was still named "Send". |
| 8. Hostile documents (rare) | `p8` | One `<div style="position:fixed;inset:0">` covered the whole window. A `style="background:url(…)"` called a web server although remote pictures were off. The mind map put a heading's HTML into the page without cleaning it. No script ran in any of 21 attempts, before or after. |
| 9. Very large things (rare) | `p9`, `p12` | Nothing broke, but two things were slow, and both were ours. Every letter typed in a large file cost up to 80 ms of reading the document again, work the editor library then threw away (see "Things that bit once"): a 4.8 MB document now takes about 0.02 s per letter, down from 0.12 s. One cell edit in a 3,000-row table took about 5 s, because redrawing looked every cell up by searching the whole table: now about 0.1 s. A folder of 5,000 notes is read in about 4 s (50 s the first time, while the antivirus scans files it has never seen). |
| Zoom; the tab row and chat history (added the same day) | `p0`, `p11` | Written with the features, not found by the sweep. |
| 10. Unusual computers (rare) | `p10` | A settings file that cannot be written failed silently. Screens at 150%, 175% and 200%, Windows high-contrast mode, no git, no Pandoc, a settings folder with a Telugu name, and network silence at start-up all held. |

Known and left as they are:

- `![alt](name with space.png)` is not a picture by the Markdown rules; `![alt](<name with space.png>)` and `%20` are. Lampnote writes the second form itself.
- Ctrl+C with nothing selected copies the whole line (as in VS Code).
- A drag that ends in the upper half of a table selects up to the table; in the lower half it includes the table. A table is one unit to a selection that starts outside it.
- The Paper theme's link colour is 4.47:1 against the page, a hair under the usual 4.5:1 guide. Links are also underlined.
- While the cleaner reads a document's HTML in a separate, inert copy, the page's security policy logs each script handler it meets. Those elements never reach the page (checked in `p8`).
- Opening a picture through the app's own open-a-file call shows it as text, byte for byte. Nothing is harmed; the Open dialog does not offer pictures.
- Typing in the paragraph right under a very large table costs about 80 ms per letter for 3,000 rows (8 ms for 300). The Markdown parser reads the block just before a change again, and reading a table is its slowest work; this is the parser library's behaviour (`scripts/perf-parse-table.mjs` shows it without the app). Everywhere else in the same document a letter costs the parser nothing.
- A click into a cell of a 3,000-row table takes about a quarter of a second, most of it the browser laying out 12,000 cells.
- Typing through an input method (Telugu and other Indian scripts, Chinese, Japanese) was left out of this sweep on the owner's word and is still not exercised.
- Not possible to stage from a script and so not tried: a full disk, a network drive that drops out, a second monitor being unplugged, Windows' own "make text bigger" setting.

## The second sweep: the views that are not Markdown (2 Dec 2026)

At its end, on 2 Dec 2026: 83 of 83 checks of `npm run test:app` and all 797 checks in the 33 probes; the packaged 1.0.0 passed the 83 and eleven of the probes (313 checks). The value bar added `p24` the same evening: 825 checks in 34 probes.

After 1.0.0 was built the owner asked for the same sweep over the new work: ten families of faults in tables, trees, the settings sheet, logs, web pages, pictures, changes and very large files. The method was the same as the day before, with one step added in front: every view's code was read line by line first, and each suspicion written down was then confirmed (or dropped) by a probe that uses a real mouse and real keys. About a third of the faults were found by reading, the rest by the probes. `scripts/lib/rich.mjs` holds the helpers these probes share (a cell by its text, a row's number, a menu entry, a double-click at a person's speed and one made within a single screen frame).

| Family | Probe | What the sweep found and fixed |
| --- | --- | --- |
| 1. Editing a table (common) | `p15-table-edits` | Typing in a cell and then clicking another cell wrote the text into **the cell that was clicked** (the click moves the active cell before the box loses the keyboard). Removing the last row took the file's final line break with it. A header with one empty name (pandas writes these) was taken for data. Ctrl+S while typing saved the text from before the box was opened. A new row in an empty file did nothing and said nothing. |
| 2. One value changed, nothing else (common) | `p16-tree-settings` | A short XML element (`<title>Hello</title>`) could not be edited at all. Changing words in XML removed the line breaks and indenting around them, and an entity the reader does not know (`&nbsp;`) was escaped a second time. YAML: `'it''s'` was cut at the doubled quote. INI: `"C:\temp\new"` was shown with a tab and a line break in it, and written back with doubled backslashes. Values with `\u00e9` and the like were escaped twice on writing. Looking at a value that holds a line break (double-click, then click away) rewrote it without the break. |
| 3. What the eye sees (common) | `p17-keys-looks` | Row numbers, the time of a log line, DEBUG and WARN, array indexes and a diff's section names stood out from their background by only 2.2 to 2.7 to 1 in every theme; they use `--quiet` now and all text in these views is 3 to 1 or better in all fifteen themes. A tree row changed to a value of the same length kept showing the old one. |
| 4. Keys and menus (common) | `p17-keys-looks` | **The text editor under a view was only covered, never switched off** (the editor's own style says `display: flex !important`): Edit → Find opened a search box nobody could see, and Shift+Tab from a filter box put the keyboard into the hidden editor, where typing changed the file unseen. Ctrl+A selected the whole window, menus and sidebar included. Ctrl+F did nothing in the page, changes and picture views, and nothing in the settings sheet after a click on a switch. Ctrl+Shift+Z undid instead of redoing in trees and very large logs. The settings sheet had no keyboard at all. |
| 5. Never lost (common) | `p13`, `p21` | In a log, "hide" on an opened entry after a filter took other entries off the screen. The tree's count of matches left out short elements. Places, pins and "what is the first row" survive a restart and a damaged store. |
| 6. Hostile and broken files (rare) | `p18-hostile-files` | **A picture's own `<style>` applied to all of Lampnote**: `.app { display: none }` in an SVG blanked the window. Pictures are drawn as sealed images now. `<svg><image href="http://…">` inside a web page fetched from the network although nothing may. A file with 300,000 commas on one line made 300,000 columns. Terminal colour codes showed as `[1;31mERROR[0m`. 20,000 levels of nesting, an XML file that is never closed, a line of six million letters and minified code all open and scroll. |
| 7. Another program at work (rare) | `p20-outside-kinds` | Rows added above a cell that is being typed in: the typing landed in another row. A 17 MB log that grows had a 17 MB version copy made, and was read again in full, at every append (the window stood still for most of a second each time). "Review changes" in a table went on unseen behind the table. |
| 8. Big files of each kind (rare) | `p19-scale-kinds` | 50,000 XML entries of one tag did not open at all (each part asked its place among its sisters, each time). Changing one of 40,000 settings redrew all of them (three seconds). A set of changes of 17,000 lines took five seconds to lay out (`1fr` in a grid, where `minmax(0, 1fr)` was meant). |
| 9. Unusual computers and files (rare) | `p21-state-environment`, `p23-export-jsonl` | A picture renamed `data.json`, and a program's own format called `.csv`, opened as a tree and a table of rubbish: a file with NUL characters under such a name is shown as plain text, byte for byte, with a message (a Markdown note with a stray byte stays a note). "Export as PDF" and "as a web page" read a CSV, JSON or a log as Markdown (lines ran together, `*` became formatting): a table is exported as a table now, other kinds as a listing (`src/kinds/exportText.ts`), and slides, the package and the Pandoc formats are greyed for them. Read-only files, names in other scripts, UTF-16 and one-byte tables, and very large files under such names all held. |
| 10. The ends of very large files (rare) | `p22-large-edges`, `p14b` | A row added at the end of a file that ends without a line break left a line break at the very end, and removing the row again did not give the file back. A multi-line cell edited in the large box lost its Windows line ends. Unsaved edits to a very large file were never in the crash safety copy, and would have been misread by Lampnote 0.1 after a downgrade. |

One more, found by the old probes and not by the new ones: `p12` showed a click into a cell of a 3,000-row Markdown table at 1.1 s, where 0.1.1 took 0.25 s. The browser's own counters (`Performance.getMetrics` through the test tool) said the time was all style calculation, the same number of calculations as before but each five times as long. The cause was the six `::highlight(pen-N)` rules of the marker pens: such a rule makes the browser work out a highlight style for every element at every style calculation, whether anything is lit or not. They are added to the page only while a pen or Find is in use (`src/kinds/highlightStyles.ts`); the click is 0.2 s again.

Known and left as they are after this sweep:

- A header made only of numbers (years) is still guessed to be data. The corner of the table (`#`) lets the person say what the first row is, and that is remembered per file.
- A YAML file of 40,000 settings takes about three seconds to open (every setting is drawn at once). Scrolling and changing a value are quick.
- A web page or a picture is drawn with nothing from the internet in it; the browser's own guard still writes a line to the console for each script handler it blocks while the cleaner reads the file in its sealed copy.
- `AltGr` characters now start a cell; typing through an input method (Telugu and others) into a table cell still needs Enter or F2 first.
- A very large file written two bytes a letter (UTF-16) is refused with a message that says so; ordinary sizes are read and saved as UTF-16.

## The third sweep: PDFs in the new viewer, books, comics, pictures (3 Dec 2026)

At its end, on 3 Dec 2026: 83 of 83 checks of `npm run test:app` and all 1,390 checks in 50 probes (about 40 minutes for the whole set).

After the switch to EmbedPDF the owner asked for a third sweep: ten common and ten rare families of faults, all new (none of the twenty families of the first two sweeps). Eleven probes were written for it (`p31` to `p41`). The method was the same, with one rule added for the viewer: what EmbedPDF owns (its tools, its panels) is driven through its own commands, and what Lampnote owns (saving, files, tabs, keys, places) with the real mouse and keys. Every save is read again by PDFium in Node, apart from the app (`scripts/lib/pdfiumCheck.mjs`).

| Family | Probe | What the sweep found and fixed |
| --- | --- | --- |
| 1. Marking a PDF, day to day (common) | `p31-pdf-marks` | Every kind of mark (underline, strikeout, squiggly, ink, a text box, a note, four shapes, a stamp), made by hand, one save: all twelve are in the file, each as its own kind. No fault in the app; three in the probe's own gestures (a tool's floating bar under the next gesture, Space scrolling the page, a click on a list that was still sliding in). |
| 2. The pages of a PDF (common) | `p32-pdf-pages-files` | Turned, copied, a blank one, deleted, Undo, the pages of another PDF, then one save by adding to the end. No fault. |
| 3. Files that leave the viewer (common) | `p32-pdf-pages-files` | **Pages copied out, a snapshot saved as a picture, an attachment: the viewer hands these over as downloads, and Lampnote has no downloads: they went nowhere.** Each now goes through Lampnote's own Save box, into the PDF's folder, and can never take the place of the PDF it came from. |
| 4. How a PDF is looked at (common) | `p33-pdf-view-find` | Size, one page or two, scrolling or page by page and turning were forgotten when the tab or the app was closed. They are kept for each file beside the app (never in the PDF), and a PDF opened for the first time takes the layout chosen last. |
| 5. Finding and selecting (common) | `p33-pdf-view-find` | Ctrl+A in one of the viewer's own fields selected Lampnote's menus and bars. Esc did not close the find panel; after it closed, End and Home moved along the viewer's bar instead of through the pages. |
| 6. Lampnote's commands and keys on a PDF tab (common) | `p34-reader-commands-tabs` | All 155 commands run on a PDF tab. **"Side by side" made a second whole viewer of the same file that could change it too** (two views each saving over what the other holds): the second view is read-only now and reads the file again when the first saves. A palette or box closed over a PDF left the keyboard with nothing (the first key after Esc was lost). The view took the keyboard one frame late and could take it back from a palette opened in that instant. A mind map of a document with no headings fitted an empty drawing (errors in the window). "Save as" on a PDF named menus of the old view. |
| 7. Tabs of readers (common) | `p34-reader-commands-tabs` | Seven PDFs, round them quickly, Ctrl+Tab and Ctrl+W from inside the viewer, a tab or the window closed with unsaved marks (asked by name; never saved without being asked). The helpers a PDF starts end with its tab. No further fault. |
| 8. An open reader and its file (common) | `p35-reader-files` | **A PDF renamed in Lampnote while open kept its old name inside the view: Save would have written to the old path.** The view follows the rename, with its earlier saves and its view memory; books and pictures follow too. A PDF deleted by another program while marks were unsaved: Save only failed; it offers a new PDF now. The place a PDF was left at had two memories that competed (the app's trail and the view's own): the view lands on its own remembered spot once the pages are laid out. |
| 9. Books at their edges (common) | `p36-books-comics-pictures` | **A book's place was the END of the page shown, so Back, a pin and opening again could land on the page after it, always so at the end of a chapter** (10 of 14 pages came back exactly; now 14 of 14). Back works straight after a link inside a book or a PDF, without having stopped there first. |
| 10. Comics and pictures at their edges (common) | `p36-books-comics-pictures` | Comic pages named `.JPG` or `.PNG` were not found (only lower-case endings were), and what macOS leaves in archives (`__MACOSX/`, `._names`) was counted as pages. A picture's neighbours in its folder went stale when files were added or deleted beside it. |
| 11. PDFs that are unusual inside (rare) | `p37-odd-pdfs-names` | A cross-reference stream, pages of very different sizes and turned, a page 200 inches wide, a page of 10 points, a page that is only a picture, 300 contents entries: all save by adding to the end. A PDF with bytes before its beginning cannot be added to (the viewer mends it, so its bytes are no longer the start of what is written): Save said "changed by another program", which was not true; it now says why and offers a new PDF. A PDF with no pages said "Page 1 of 0". |
| 12. PDFs protected with a password, across the app (rare) | `p38-protected-pdfs` | **Pages copied out of a protected PDF were written open to anyone.** The new PDF gets the same password and Lampnote says so (a clean copy and a blacked-out copy already kept it). Several protected PDFs opened together (the tabs at start) each put up a password box, and each box closed the one before: a tab asks only when it is in front, and again when it is come back to. The same PDF side by side asked a second time. |
| 13. Unusual names and places (rare) | `p37-odd-pdfs-names` | `#`, `%`, `&`, `+`, an apostrophe, brackets, Telugu, an emoji, `.PDF`, 180 letters, a path of 409 letters, a read-only file: all right. A file held open by another program answered Save with "EBUSY…"; now in plain words, with nothing lost. |
| 14. Things at once (rare) | `p39-at-once-long-old` | Save pressed seven times in a moment (written once), Save and the tab closed together, six PDFs opened together, a tab closed while its PDF is still read, the theme changed during a save: all right. "Save all", asked for by name, left PDFs with unsaved marks unsaved. |
| 15. A long sitting (rare) | `p39-at-once-long-old` | A 300-page PDF opened and closed 20 times, 30 saves one after another, 60 changes of size and 150 pages turned, side by side on and off 12 times: no helper left running, memory level, the file a good PDF with all 31 marks. No fault. |
| 16. What an older Lampnote left behind (rare) | `p39-at-once-long-old` | Settings of the old PDF view, damaged notes beside the app, tabs of files that are gone: the app starts and the PDF opens. A damaged note of earlier saves was never started afresh, so earlier saves stopped being kept. |
| 17. Screens and windows (rare) | `p40-screens-keyboard` | Screens at 100%, 150% and 200%, a window of 520 × 400, the whole app made larger, Windows' high-contrast colours: the page is drawn at the screen's own dots and the viewer's bar folds into its menus. No fault. |
| 18. The keyboard alone (rare) | `p40-screens-keyboard` | **Tab walked out of an open box ("Save changes?") into the window behind it**: the keyboard stays inside an open box or palette now. **In the viewer's bar the arrow keys stopped at the Zoom Level field for good, so every button after it (zoom, pan, the marking modes, search) could not be reached without a mouse**: fixed in the fork (the arrows leave a text field once its caret is at the edge). |
| 19. Archives made to hurt (rare) | `p41-archives-print` | Pages that unpack to 180 MB of nothing, names that climb out of the archive, 6,000 pages, a page that fails its check, names of 3,000 letters, names written as HTML, a book whose text defines itself a billion times, contents 1,500 deep, a tar that lies about its size: nothing ran, nothing was written outside, the window always answered. Only words: a comic locked with a password was called a book with copy protection, and "Unsafe filename" was shown as it came. |
| 20. Printing (rare) | `p41-archives-print` | With the pages read in dark colours the sheets are still in the PDF's own colours. **A page that is turned (`/Rotate`, or turned in the viewer) printed sideways, and came out sideways in Print to PDF**: fixed in the fork (its picture and its sheet are turned with it). |

Known and left as they are after this sweep:

- An empty chapter of a book has no size, so its blank page has no place of its own: coming back to it lands on the page before.
- A picture smaller than the window is shown at its own size (a picture of one dot is one dot).
- Ctrl+B in a PDF adds a bookmark (the viewer's own key), where it is bold in a note.
- A password is asked for again each time a protected PDF is opened, and after Lampnote is started again: it is kept in memory only, never written.
- Printing goes to the Windows print dialog. The sheets handed to it are checked; only a real printer shows how they come out.
- The drag of the test tool does not finish inside a book's sealed page frames, so text in a book is selected by double-click in the probes (the app itself is fine: `p36`).

## What those checks do not show

- The fidelity check proves unchanged files come back byte for byte; it says nothing about editing them.
- The PDF check proves bookmarks and fonts are in the file; nobody has looked at every page.
- The safety checks cover documents; a plugin that is switched on has full access.
- The menu checks cover the bar and a handful of named entries, not each of the roughly 130. Cut, Copy and Paste are exercised from the right-click menu (the same actions as in the Edit menu), not from the Edit menu itself.
- The AI checks prove the client speaks the format correctly to a stand-in. Each service's address was confirmed to answer. With a real key, only Groq has been tried (by the owner, 1 Dec 2026); the others have not.
- The theme check proves each theme loads its colours; looks are a matter of taste, and only a few were looked at in pictures.
- The carry-over check uses a made-up pair of folders. The release workflow runs the installer on a clean machine and checks the installed copy; installing over an older version, and the upgrade from an installed Patram, have not been tried.

## Written but not yet exercised

Claude and the AI services other than Groq with real keys; Pandoc exports; pull and push; the spelling menu; picture paste and drag-and-drop; "act on comments" with AI; read-aloud sound; the Typora compatibility report on a real Typora folder; typing through an input method such as Telugu (selection, backspace, undo, table cells). Only a person at the keyboard can check that last one.

## Not built

macOS and Linux builds, mobile apps, file encryption, PlantUML, Typora's legacy `flow` and `sequence` diagrams (the compatibility report finds them), database views, whiteboard canvas, daily notes, a plugin store, per-plugin permissions, moving the reading record to another PC, a paid code-signing certificate (see [SIGNING.md](SIGNING.md)). Tables inside lists or quotes show as source text. Files renamed outside Lampnote lose their notes and reading record (renames inside Lampnote keep them).

## Things that bit once

- **GitHub's machine is slower, narrower and at 100% scale, and a probe that passes here can fail there** (three did when 1.1.1 was first pushed: a row not read yet taken for an empty one, a place reached only by a script call, a click under the side-by-side close button). Before pushing, run the probes the CI runs with `LAMPNOTE_TEST_SCALE=1 LAMPNOTE_TEST_WIDTH=1000 LAMPNOTE_TEST_SLOW=3` (the last throttles the page's processor three times). And a packed EmbedPDF file packed again must keep its bytes, or `npm ci` on a clean machine stops with EINTEGRITY while this PC's npm cache hides it (`scripts/embedpdf-fork.mjs` keeps them now). The last one took four runs to understand, and my first reading of it was wrong: `p22` looked for table cells by a class name the view does not use (`.tv-cell`; it is `.tv-c`), so every row looked empty to it, also a row still being read ("…"); and just after a save, while the core is still reading the file, Save writes nothing and says "save again in a moment", which the probe did not do. `p22` now makes the core slow on purpose for those steps (row reads eight seconds late, "still reading" for fifteen seconds after a save), so every machine meets them, and checks that a row still being read is not removed and that the person is told why (before, that click did nothing and said nothing).
- **Nothing may wait between reading the text on screen and writing a result worked out from it.** When another program changed the file during typing, the merge read the screen, then fetched its own code (`await import(...)`), then wrote the merged text back; letters typed in that moment were not in the merge and vanished from screen and file. The merge code is now loaded with the app. The same rule holds for any "read the document, work something out, put it back": do it in one go, or work it out again from the newest text. `scripts/probes/p7b-agent-race.mjs` types while the file is rewritten every 35 to 250 ms.
- **Save only if nobody else has written the file since.** `writeText` takes the file time last seen (`ifMtime`) and checks it as the last thing before the swap; on a mismatch the page reads the file, merges, and saves again. Without it an autosave could wipe out a change another program had made a few milliseconds earlier.
- **A shortcut names a key, not the character it types.** With Shift held, "=" reports "+", "-" reports "_", "[" reports "{". `keyFromEvent` in `src/app/commands.ts` reads those keys by their place on the keyboard. The test tool's `press('Control+Shift+=')` sends "=" and hid this; `press('Control+Shift+Equal')` sends what a keyboard sends.
- **Before any command, store the table cell being typed in.** A cell is written to the document when the cursor leaves it, so Ctrl+S inside a cell saved the old text. `setBeforeRun(commitActiveCell)` in `src/main.ts` covers keys, menus and the command list alike. Undo and redo inside a cell belong to the document's own history.
- **Files in the settings folder are read at every start; each must be allowed to be wrong.** A session file with a number where a folder was expected stopped the app from opening at all. Every start-up step now stands alone (`attempt(...)` in `src/main.ts`), settings are checked value by value (`loadSettings`), and the session is put into shape in `electron/main.cjs`.
- **A document's `style="…"` goes through a list of what is allowed** (`safeStyle` in `src/render/blocks.ts`): looks only. No `position: fixed`, no `z-index`, no `url(…)`. HTML from a document is also held in its own box by `contain: layout paint`. Anything that puts HTML from a document into the page must pass `sanitizeHtml` first; the mind map did not.
- **The text area must be allowed to be narrower than its widest piece** (`min-width: 0` on `.cm-content`, and `grid-template-columns: minmax(0, 1fr)` on `.app`). Otherwise one wide table widens the page and every line runs off to the right. Table cells keep words whole (`overflow-wrap: break-word`), so a wide table scrolls inside itself instead of breaking words letter by letter.
- **No percentages in the indent of a list line.** A percentage padding is not counted when the browser works out how wide a line wants to be, and the page scrolled sideways. The cap on deep lists uses a container unit (`45cqw`) in both `app.css` and the indent widget.
- **A window's size, asked for and read back, differs on a scaled screen.** At 125% Windows hands back two pixels more than were asked for; written down as read, the window grew at every start. `createWindow` takes the difference off once and writes down the size it was given for as long as the window has not been resized.
- **What the test tool gets wrong** (each of these looked like a fault in the app and was not): a real mouse over a test window ends a drag in progress; its own pictures are wrong after a zoom change (use `webContents.capturePage`); ending only the main process leaves helper processes alive and the settings folder locked, which never happens outside the tool (end the whole tree); filling the search box without a key release leaves the search one step behind; its "drag selected text" moves the wrong letters.
- **Never ask for the whole document to be parsed "within N milliseconds" on every change.** `ensureSyntaxTree(state, doc.length, 80)` ran in the block field at each keystroke. In a document of a few megabytes it did not finish, and the editor library throws unfinished parsing away at the next change (`ParseContext.changes` takes its fragments before it calls `takeTree`). Result: 80 ms per letter, for nothing. Now documents up to 200,000 letters are parsed at once as before; larger ones are read by `parseAhead` in `src/editor/livePreview.ts`, in idle turns of 150,000 letters each, asked for as "up to this nearby point", which the library does keep. Once the whole tree is there, a keystroke re-reads one paragraph.
- **What is drawn in place of the text is remembered per part of the parse tree** (`piecesIn` in `livePreview.ts`), because the parser hands back the untouched parts as the very same objects. `verifyBlocks` compares the remembered list with a fresh look through the whole tree; `scripts/probes/p12-large-edits.mjs` does that after each of 400 random edits. Anything that reads beyond the tree and the text (a setting, a facet) must not go into that remembered list.
- **Do not look up each cell of a table with `querySelector`.** One look-up searches the table; doing it for every cell made a redraw of 12,000 cells take five seconds. Compare first, look up only what changed.
- **Profile before guessing.** `npx vite build --minify false && node scripts/perf-profile.mjs` prints the functions that take the time, by name. Both slow spots above were found that way within minutes; neither was where a guess would have looked.
- **Scripts that rewrite source files are written to a file first.** Three times in one day a one-line `node -e` or a here-document lost its backslashes and wrote broken regular expressions into a source file. Write the script with the editor's own file tool, then run it; or make the change with the edit tool.
- **No outer margin on anything drawn inside the text.** The editor works out where each line sits by measuring each block's own box. A top or bottom margin lies outside that box and is not counted, so every line below the block is drawn lower than the editor believes, and a click lands on the line underneath. A table's 14 px of margin made text below it impossible to select properly (found by the owner on 1 Dec 2026, fixed in 0.1.1). Put the space inside the box: padding, or a see-through border when the block has a background. The automated run fails if a margin comes back.
- **Check what the eye sees, not only what the program holds.** For a whole afternoon (1 Dec 2026) the checks said "the right words are selected" while the owner saw nothing selected: in code blocks, note boxes and the front-matter block the highlight was drawn behind the block's own background. The highlight layer now sits above the text, and the automated run reads the colours on screen (selected against not selected) in every kind of line, all three views and all fifteen themes. A check of this kind has to capture the window; asking the editor what is selected proves nothing about what shows.
- **A block drawn for one view must not be reused for another.** A table drawn for the reading view stayed locked after switching back to writing, because the editor reuses a block when its text is the same. The view is now part of what makes two tables "the same" (`locked` in `TableWidget`).
- **Reading view: cells need to take the focus to be selected from.** Otherwise the editor takes the selection straight back. They carry `tabindex="-1"` there.
- **Made-up key events are not key presses.** A check that sent synthetic arrow keys reported the caret stuck above a table; real key presses walk straight through. Use real mouse and keyboard input in checks of this kind.
- **A table cell must not switch to raw Markdown under the mouse.** A cell shows formatted words; to type in it, it shows the file's own text, which moves the words. That switch used to happen the instant the mouse was pressed, so a drag selected the wrong letters (found by the owner on 1 Dec 2026, in a document that was mostly tables). Now a drag leaves the words formatted and selected; a click switches after release with the caret on the clicked word; typing switches first. A cell that was only looked at or selected from is never written back, so its Markdown marks cannot be lost (`commitFrom` in `src/editor/tableWidget.ts`).
- **Test at the owner's screen scaling too.** `LAMPNOTE_TEST_SCALE=1.25 npm run test:app` runs the checks as a 125% screen shows the app.
- **Do not change what is shown while the mouse button is down.** Markdown symbols appear when the cursor is on them, which moves the text. `pressField` in `src/editor/context.ts` holds the old selection until the button is released, so a click or a drag works on text that stays still.
- **"Electron" under Open with.** `package.json` has `"signExecutable": false` (skip signing only). Do not use `signAndEditExecutable: false`: that also skips writing the name and icon into `Lampnote.exe`, and Windows then lists the app as "Electron".
- **Renaming the app.** Change `APP_NAME` in `src/app/name.ts`; `name`, `productName`, `appId` and `shortcutName` in `package.json`; the title in `index.html`; the window title in `electron/main.cjs`. The data folder name follows the product name; `adoptOldData()` in `electron/main.cjs` shows how the last rename carried the data over. A new `appId` makes Windows treat it as a different program, so the old one has to be uninstalled by hand, before installing the new one (the two share the `.md` file link).
- **Colours in checks.** The packaged build shortens `#ffffff` to `#fff`; compare colours after writing both the long way.
- **A very large file's rows are not known until their end is.** The core used to count the last row found while it was still reading; that row then ran to the end of the file. The table read its column names at that moment, got one "row" of 4 MB with 440,117 cells, and a new row saved later held 440,116 commas (found by `p14-very-large.mjs`, 2 Dec 2026). Now the core counts only rows whose end is known, the table reads its column names again once the file is read, a table has at most 4,096 columns, and saving waits until the file is read.
- **Anything sized from a count must grow while the count does.** The row-number column was sized once, when a very large file opened and was still being counted, and from the digits alone; at the end of the owner's 11.2 GB CSV "10,145,023" showed as "0,145,023" (found 9 Dec 2026 by taking a picture of the real file, not by a probe). `numWidth` in `tableView.ts` now counts the separators too and `draw()` widens the column as the count grows; the row key carries the width so rows already drawn are drawn again. `p14-very-large` checks that every row number at the end is whole (fixed in 1.1.2).
- **Taking an input box away makes it lose the keyboard, which runs its "done" again.** Removing the box inside its own blur handler threw "the node to be removed is no longer a child". Mark the box finished first, then remove it (`tableView.ts`, `logView.ts`).
- **Give the keyboard to a view that is made after the document was activated.** A table, tree or log is loaded a moment after its file opens; the keyboard had already gone to the hidden text editor, so arrow keys did nothing until a click. `syncRich` in `src/kinds/host.ts` now hands it over when the view appears, unless the person has moved on to another box.
- **Every feature that reads the whole text must ask what kind of file it is.** Once logs, CSVs and plain text opened as their own kinds, the reading record ("changed since you last read it", `src/features/unread.ts`) still read each one as Markdown once a second after a change, and kept a backup copy of it; the word count did the same. Typing in a 17 MB log stood still for 0.4 s now and then. The reading record is now for Markdown only, plain text counts its words a slice at a time (`plainWords` in `src/ui/shell.ts`), and the outline of a big file waits for a pause in typing. `scripts/perf-text.mjs` types at a person's pace and reports the longest freeze.
- **A safety copy must still be safe in the previous version.** Unsaved edits to a very large file are kept as a list of row edits with an empty text. Kept in `recovery`, Lampnote 0.1 (after a downgrade) would have offered that empty text and, on Restore, autosaved an empty file over the real one. They now live in `recovery-large`, which 0.1 never reads; an entry for a very large file without its edits is never offered. The same check found that these edits were never written to the safety copy at all (they do not pass through the text editor); `large:edited` now asks for it. `scripts/probes/p14b-large-restore.mjs` starts the app as after a crash and restores, saves and compares bytes.
- **A box that stores its text when it loses the keyboard must remember for itself where the text goes.** The table's box wrote to "the active cell", and a click on another cell makes that cell active before the box hears it has lost the keyboard. It now carries its own row, column and what the row held (`startEdit` in `tableView.ts`); if the rows moved meanwhile (another program), it finds its row again by what it held, or leaves the cell alone and puts the typing on the clipboard.
- **Compare what a box gives back with what the box showed, never with the value.** A one-line box drops line breaks, a larger one turns Windows line ends into plain ones. Compared with the value itself, "nothing typed" looked like a change and was written. Every inline box now reads its own starting text back first (`shown`).
- **"Hidden" must be measured, not assumed.** `.editor-host.show-rich > .cm-editor { display: none }` never applied: CodeMirror's own style says `display: flex !important`. The editor sat under the view for a whole version, reachable with Shift+Tab. It is `visibility: hidden` now (it keeps its size, which the editor needs), and `p17` walks Tab and Shift+Tab through every view.
- **Text from a file is never put into the page as elements unless it went through `sanitizeHtml`.** The picture view cleaned an SVG with the picture profile, which keeps `<style>`, and a style rule in the page is a rule for the whole page. A picture is an `<img>` of a blob now: the browser's own sealed mode for pictures.
- **Before any command, every open box is stored.** `setBeforeRun` in `src/main.ts` calls `commitRichEdits` (`src/kinds/host.ts`) beside the Markdown table's own. A new kind of inline box must be added to its list of classes, or Ctrl+S will save the text from before the box was opened.
- **Anything asked of every part of a file must not itself look at every part.** `pathKey` asked each XML element for its place among its sisters by filtering all of them: 50,000 entries, 2.5 thousand million steps. The numbering is done once when the file is read (`numberParts`).
- **A file that only grew is the common case for a log, and must be the cheap one.** `reloadFromDisk` keeps no version copy when the new text starts with the old (nothing is lost), and the log view reads only the new lines (`addLines`). A big file that is rewritten again and again gets a version copy every two minutes at most.
- **A name can lie.** `kindOf` trusted the ending and showed a PNG called `data.json` as a tree. A file with a NUL character in its first 8,000 is not a table or a tree, whatever it is called: it is shown as plain text, byte for byte.
- **A style rule can cost by existing.** `::highlight(name) { … }` in a stylesheet slows every style calculation in the page, lit or not (see the second sweep). When something gets slower and the profile says "(program)", ask the browser what it was doing: `Performance.getMetrics` gives the counts and the seconds of layout and of style calculation, and `scripts/perf-profile.mjs` the script side.
- **A slow build is found by comparing builds, not by reading thresholds.** `p12` passed all day at 1.1 s because its limit is 2 s. `LAMPNOTE_EXE=…\old\Lampnote.exe node scripts/probes/p12-large-edits.mjs` against an older unpacked build showed 0.35 s at once.
- **Everything that exports reads the document as Markdown** (`docText` in `src/features/share.ts` turns other kinds into Markdown first). A new export must take its text from there, not from the editor.
- **CodeMirror's own styles win** unless the app's editor styles are nested under `.app { … }`.
