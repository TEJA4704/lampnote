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
src/editor/      CodeMirror 6 setup, livePreview.ts, tableWidget.ts, widgets.ts, extras.ts, format.ts
src/render/      markdown.ts (export HTML), blocks.ts (maths, Mermaid, charts, Graphviz, sanitiser)
src/app/         docs.ts (open/save/outside changes), index.ts (folder index), commands.ts,
                 settings.ts, name.ts, themes.ts
src/features/    review, notes, unread (changed since last read), readAloud, mindmap, share (export),
                 charts, visuals (diagram and picture tools), ai, refactor, compat, extras
src/ui/          shell, menubar, panels, overlays (palette, dialogs), settings screen
src/styles/      themes.css (the fifteen themes), editor.css, app.css, content.css
src/backend/     api.ts (the one doorway to the computer), electron.ts, web.ts (in-memory test folder)
scripts/         app-smoke.mjs (the automated checks, on the real app), open-probe.mjs (open time),
                 layout-shot, menu-shot, theme-shot, settings-shot, readme-shots (pictures),
                 notices.mjs, make-icon.cjs
docs/            this file, SIGNING.md, demo/ (the document in the README pictures), screenshots/
.github/         ci.yml (checks on every push), release.yml (installer on every v* tag)
```

Every action in the app is a named command in `src/app/commands.ts`. The menu bar, the command palette and the keyboard shortcuts all run commands from that one list.

## Menu bar

Eight menus in the title bar: File, Edit, Paragraph, Format, View, Themes, Tools, Help (`src/ui/menubar.ts`).

- Mouse: click a menu, move across to switch, click an entry. A tick marks what is switched on.
- Keyboard: `Alt` lights the bar, `Alt+F` (E, P, O, V, T, S, H) opens a menu, arrows move, `Enter` runs, `Esc` closes. The text cursor stays in the document the whole time.
- View → "Menu bar as one button" folds the eight words into one button. The same happens by itself below 1040 px of window width.
- An entry whose command cannot run right now is greyed. An entry whose command does not exist is left out, and the automated run fails if that ever happens.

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
- AI text is marked as AI-written; "Compare" shows exactly what changed. The passage being changed is tracked while a dialog is open, so the result goes to the right words even if the document changes meanwhile.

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

## What those checks do not show

- The fidelity check proves unchanged files come back byte for byte; it says nothing about editing them.
- The PDF check proves bookmarks and fonts are in the file; nobody has looked at every page.
- The safety checks cover documents; a plugin that is switched on has full access.
- The menu checks cover the bar and a handful of named entries, not each of the roughly 130. Cut, Copy and Paste from the Edit menu were not exercised.
- The AI checks prove the client speaks the format correctly to a stand-in. Each service's address was confirmed to answer. With a real key, only Groq has been tried (by the owner, 1 Dec 2026); the others have not.
- The theme check proves each theme loads its colours; looks are a matter of taste, and only a few were looked at in pictures.
- The carry-over check uses a made-up pair of folders. The release workflow runs the installer on a clean machine and checks the installed copy; installing over an older version, and the upgrade from an installed Patram, have not been tried.

## Written but not yet exercised

Claude and the AI services other than Groq with real keys; Pandoc exports; pull and push; the spelling menu; picture paste and drag-and-drop; "act on comments" with AI; read-aloud sound; the Typora compatibility report on a real Typora folder; typing through an input method such as Telugu (selection, backspace, undo, table cells). Only a person at the keyboard can check that last one.

## Not built

macOS and Linux builds, mobile apps, file encryption, PlantUML, Typora's legacy `flow` and `sequence` diagrams (the compatibility report finds them), database views, whiteboard canvas, daily notes, a plugin store, per-plugin permissions, moving the reading record to another PC, a paid code-signing certificate (see [SIGNING.md](SIGNING.md)). Tables inside lists or quotes show as source text. Files renamed outside Lampnote lose their notes and reading record (renames inside Lampnote keep them).

## Things that bit once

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
- **CodeMirror's own styles win** unless the app's editor styles are nested under `.app { … }`.
