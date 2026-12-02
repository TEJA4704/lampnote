# Microsoft Store listing

Everything needed to submit Lampnote to the Microsoft Store, ready to paste into Partner Center. The Store package is signed by Microsoft, so a Store install shows no SmartScreen warning.

## State

| Step | State |
|---|---|
| Developer account (free, individual) | Done 30 Nov 2026. Publisher display name: ProServIQ |
| Reserve the name "Lampnote" | Done 30 Nov 2026. Store ID `9P1G1VPRG11S` |
| Product identity values into `package.json` | Done (`build.appx`) |
| Store package (MSIX) built | Done: `npm run dist:store`, and the "Store package" workflow on GitHub |
| Test install on a clean machine | The "Store package" workflow signs a copy with a throwaway certificate, installs it, starts it and removes it |
| Listing text, screenshots, privacy policy | Ready (this page, `docs/screenshots`, `PRIVACY.md`) |
| Submission | Submitted 30 Nov 2026 (submission 1); **passed and live on 1 Dec 2026** |
| Store page | `https://apps.microsoft.com/detail/9P1G1VPRG11S` (linked from the README). Also `winget install 9P1G1VPRG11S --source msstore` |
| An update | Raise `version` in `package.json`, run `npm run dist:store`, then in Partner Center choose "Update" on the live submission and replace the package |
| 1.1 (PDFs, books, comics, pictures) | The package lists Lampnote under "Open with" for PDFs, books and comics (`build/appx-extensions.xml`, through `build.appx.customExtensionsPath`); it cannot become their default program. Paste the 1.1 texts below into the update |

## Building the package

```
npm run dist:store
```

writes `release/Lampnote-Store-<version>.appx`. It is left unsigned on purpose: the Store signs it after upload.

The build kit's own copy of Microsoft's packaging tool does not start on every PC ("side-by-side configuration is incorrect"). If the build stops with `spawn UNKNOWN`, install the Windows SDK and point the build at its tools first:

```powershell
$env:ELECTRON_BUILDER_WINDOWS_KITS_PATH = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64'
```

The GitHub workflow does this by itself, and its package can be downloaded from the workflow run ("store-package").

An unsigned Store package cannot be installed by double-clicking it. That is expected.

## Uploading (owner)

1. Partner Center → Apps and games → Lampnote → **Start submission**.
2. **Packages:** upload `Lampnote-Store-<version>.appx`.
3. **Properties**, **Pricing and availability**, **Age ratings**, **Store listings**: paste from the sections below.
4. **Submission options → Notes for certification:** paste the notes below.
5. Submit. Microsoft reviews it, signs it and publishes it.

## The three values needed from Partner Center

After reserving the name: **Product management → Product identity**. They are not secrets.

| Partner Center shows | Goes into `package.json` → `build.appx` |
|---|---|
| Package/Identity/Name | `identityName` |
| Package/Identity/Publisher (starts with `CN=`) | `publisher` |
| Package/Properties/PublisherDisplayName | `publisherDisplayName` |

## Properties

- **Category:** Productivity
- **Privacy policy URL:** `https://github.com/TEJA4704/lampnote/blob/main/PRIVACY.md`
- **Website:** `https://github.com/TEJA4704/lampnote`
- **Support contact:** `https://github.com/TEJA4704/lampnote/issues`
- **Does this product access, collect or transmit personal information?** Yes, in one case only: when the user turns on the AI helper with a cloud service, the text they ask about is sent to the service they chose. Nothing is sent to the publisher.

## Pricing and availability

- **Price:** Free
- **Markets:** all
- **Visibility:** public

## Age rating

Answer the questionnaire as a general productivity tool: no violence, no gambling, no user-to-user communication, no purchases, no location sharing. It can open web links in the browser and, when the user turns it on, send text to an AI service.

## Listing (English)

**Product name:** Lampnote

**Short description** (one sentence, shown in search results)

> A calm Markdown editor that never changes a line you did not touch.

**Description**

> Lampnote is a quiet place to read and write Markdown.
>
> You write in one calm column. Headings, tables, charts, diagrams and maths appear as you type, and the symbols of Markdown hide until the cursor is on them. The file on disk stays plain Markdown, byte for byte: line endings, encoding and the final newline are never touched, so other tools and Git see only the changes you made.
>
> WRITE
> • Live preview, reading view and source view
> • Tables you edit cell by cell
> • A slash menu for tables, charts, diagrams and pictures
> • Focus mode, typewriter mode, Vim keys
>
> DRAW
> • Mermaid diagrams you edit with a click
> • Charts drawn from a table or a CSV file
> • Maths with KaTeX, Graphviz graphs, a mind map of the document
>
> KEEP
> • Every open, save and outside change is kept under Versions, with no Git needed
> • Changes made by another program appear live, and overlaps are merged with you in control
> • "Changed since I last read" for a whole folder
>
> SHARE
> • PDF with bookmarks, HTML, slides
> • Word, EPUB and LaTeX when Pandoc is installed
>
> OTHER TEXT FILES
> • CSV as a table, JSON and XML as a tree, YAML, TOML and INI as a sheet of settings, logs with levels in colour
> • CSV files and logs of many gigabytes open in under a second
>
> READ
> • PDFs, e-books (EPUB, FB2, MOBI, AZW3 without copy protection), comics (CBZ, CBT, CB7) and pictures
> • PDFs page by page or two side by side, fit width or page, contents, find, select and copy, full screen, print, sepia or dark pages
> • Books in your theme's colours and type
> • A map beside every file, pins, and Back and Forward through the places you read, so you never lose your place
>
> CHANGE A PDF
> • Highlight, type, draw, add a picture, sign, fill in forms
> • Turn, remove, move, add and copy pages
> • Black out words and areas for good, in a new PDF
> • Make a copy with a password, or without one
> • Every change is added to the end of the file, so the PDF as it was is always still inside it, and you can go back
>
> LOOK
> • Fifteen themes, light and dark
> • Three text widths and a menu bar that folds away
>
> PRIVATE BY DEFAULT
> • No account, no telemetry, no cloud
> • A document cannot run scripts or load code from the internet, and neither can a PDF or a book
> • The optional AI helper works with a model on your own PC, or with your own key for Claude, Gemini, Groq, OpenRouter, Mistral, Cerebras, OpenAI or Grok. Nothing is sent until you ask.
>
> Lampnote is free and open source (MIT licence). The source code is at github.com/TEJA4704/lampnote.

**What's new in this version**

> First release in the Microsoft Store.

For the 1.1 update (it also carries 1.0, which did not go to the Store on its own):

> Lampnote now reads PDFs, e-books, comics and pictures, and changes PDFs. PDFs page by page or two side by side, with contents, find, full screen, print and dark pages; highlight, type, draw, sign and fill in forms; turn, remove, move and add pages; black out for good; copies with or without a password. A change is only ever added to the end of the PDF, so you can always go back. EPUB, FB2, MOBI and AZW3 books in your theme; CBZ, CBT and CB7 comics. A map, pins and Back and Forward keep your place in long documents, and each file reopens where you left it. Nothing in a PDF or a book runs.
>
> Also new: CSV, JSON, XML, YAML, TOML, INI, logs and code each open in a view made for them, with a value bar like a spreadsheet's formula bar; CSV files and logs of many gigabytes open in under a second.

**Product features** (up to 20, one per line)

- Live preview that keeps your file byte for byte
- Tables edited cell by cell
- Mermaid diagrams, charts from tables, maths
- Earlier versions of every document, without Git
- Live reload and merge of outside changes
- PDF, HTML and slide export
- Fifteen light and dark themes
- Optional AI helper with a model on your PC or your own key
- No account, no telemetry
- Open source
- CSV, JSON, XML, YAML and logs in views made for them (1.0)
- CSV and log files of many gigabytes (1.0)
- Reads PDFs, EPUB, MOBI and AZW3 books, comics and pictures (1.1)
- Highlight, sign, fill in and black out PDFs; turn, remove and move pages (1.1)
- Never lose your place: map, pins, Back and Forward (1.0, readers in 1.1)

**Search terms** (up to 7)

markdown, markdown editor, notes, writing, mermaid, md viewer, text editor

For 1.1, proposed: markdown editor, pdf editor, pdf reader, epub reader, csv viewer, notes, text editor (the owner decides).

**Screenshots** (at least one; 1366 × 768 or larger, PNG)

Use the five pictures in `docs/store-screenshots` (1600 × 900). The README pictures in `docs/screenshots` are 1360 wide, which is under the Store's minimum. Retake the Store set with `LAMPNOTE_SHOT_SIZE=1600x900 LAMPNOTE_SHOT_DIR=docs/store-screenshots node scripts/readme-shots.mjs`.

**Copyright and trademark info:** `© 2026 TEJA4704. MIT licence.`

**Additional licence terms:** `Lampnote is open source under the MIT licence: https://github.com/TEJA4704/lampnote/blob/main/LICENSE`

**Store logos** (optional, but the poster is what Windows shows as the app's main picture): `docs/store-screenshots/poster-art-720x1080.png` into "9:16 Poster art" and `box-art-1080x1080.png` into "1:1 Box art". Redraw them with `npx electron scripts/store-art.cjs`. The small tile icons come from the package itself (`build/appx`, drawn by `scripts/make-icon.cjs`).

## Notes for certification

Paste into "Notes for certification", so the reviewer is not surprised:

> Lampnote is a desktop Markdown editor built with Electron, so the package declares the runFullTrust capability. It needs it to open and save Markdown files in any folder the user chooses, to watch those files for changes made by other programs, and to run the user's own Git and Pandoc programs when the user asks.
>
> No account or sign-in is needed to test the app. Open any .md file, or use File → New document. From 1.1 it also opens PDFs, e-books, comics and pictures (File → Open), and can mark, fill in and change PDFs (the Edit button above a PDF); it adds itself to "Open with" for those types and never makes itself their default program.
>
> The AI helper is optional and off until the user chooses a service and enters their own API key. It can be left off for testing.
>
> The source code is public: https://github.com/TEJA4704/lampnote

## Things that differ in the Store version

- Updates come from the Store.
- Windows keeps the Store version's settings in the app's own storage area, separate from a copy installed with the `.exe` installer. The two can sit side by side.
- The `.exe` installer on GitHub stays unsigned until a free certificate is granted (see [SIGNING.md](SIGNING.md)); the Store version is signed by Microsoft.
