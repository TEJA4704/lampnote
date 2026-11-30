# Microsoft Store listing

Everything needed to submit Lampnote to the Microsoft Store, ready to paste into Partner Center. The Store package is signed by Microsoft, so a Store install shows no SmartScreen warning.

## State

| Step | State |
|---|---|
| Developer account (free, individual) | Done 30 Nov 2026. Publisher display name: ProServIQ |
| Reserve the name "Lampnote" | To do (owner) |
| Product identity values into `package.json` | Waiting for the three values below |
| Store package (MSIX) built and installed locally as a test | To do |
| Listing text, screenshots, privacy policy | Ready (this page, `docs/screenshots`, `PRIVACY.md`) |
| Submission | To do (owner) |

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
> LOOK
> • Fifteen themes, light and dark
> • Three text widths and a menu bar that folds away
>
> PRIVATE BY DEFAULT
> • No account, no telemetry, no cloud
> • A document cannot run scripts or load code from the internet
> • The optional AI helper works with a model on your own PC, or with your own key for Claude, Gemini, Groq, OpenRouter, Mistral, Cerebras, OpenAI or Grok. Nothing is sent until you ask.
>
> Lampnote is free and open source (MIT licence). The source code is at github.com/TEJA4704/lampnote.

**What's new in this version**

> First release in the Microsoft Store.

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

**Search terms** (up to 7)

markdown, markdown editor, notes, writing, mermaid, md viewer, text editor

**Screenshots** (at least one; 1366 × 768 or larger, PNG)

`docs/screenshots/editor-paper.png`, `editor-midnight.png`, `editor-gazette.png`, `menu-themes.png`, `settings-ai.png`. Retake them with `node scripts/readme-shots.mjs`.

**Store logos:** taken from the package (`build/appx`, drawn by `scripts/make-icon.cjs`).

## Notes for certification

Paste into "Notes for certification", so the reviewer is not surprised:

> Lampnote is a desktop Markdown editor built with Electron, so the package declares the runFullTrust capability. It needs it to open and save Markdown files in any folder the user chooses, to watch those files for changes made by other programs, and to run the user's own Git and Pandoc programs when the user asks.
>
> No account or sign-in is needed to test the app. Open any .md file, or use File → New document.
>
> The AI helper is optional and off until the user chooses a service and enters their own API key. It can be left off for testing.
>
> The source code is public: https://github.com/TEJA4704/lampnote

## Things that differ in the Store version

- Updates come from the Store.
- Windows keeps the Store version's settings in the app's own storage area, separate from a copy installed with the `.exe` installer. The two can sit side by side.
- The `.exe` installer on GitHub stays unsigned until a free certificate is granted (see [SIGNING.md](SIGNING.md)); the Store version is signed by Microsoft.
