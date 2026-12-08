# Lampnote

**A calm Markdown editor for Windows that also reads and marks up PDFs, e-books and the text files you work with. It never changes a line you did not touch.**

You write in one quiet column. Headings, tables, charts, diagrams and maths show as you type. The file on disk stays plain Markdown, byte for byte, so Git diffs stay small and every other tool can still read it. Open a PDF and you read it in the same calm way, in your theme's colours, and can mark it, sign it or change its words, without the PDF ever being rewritten.

![Lampnote showing a document with a table and a task list](docs/screenshots/editor-paper.png)

## Why another Markdown editor

Most editors that show Markdown "live" quietly rewrite your file: line endings change, tables get re-aligned, a final newline appears. Lampnote treats the file as the truth and only decorates it.

- **Faithful.** Line endings (LF, CRLF, mixed), byte-order mark, encoding and the final newline are kept. Edit one sentence and exactly one line changes.
- **Nothing is thrown away.** Every open, save and outside change leaves a copy under *Versions*, with no Git needed.
- **Safe to open anything.** A document cannot run scripts or load code from the internet. Pictures from the internet stay off until you allow them.
- **Private by default.** No account, no telemetry, no cloud. The AI helper is optional and sends nothing until you ask. The [privacy policy](PRIVACY.md) is one page.

## What it does

| | |
|---|---|
| **Write** | Live preview, reading view and source view. Tabs you can reorder. Tables edited cell by cell. Slash menu, smart paste, focus and typewriter modes, Vim keys. |
| **Draw** | Mermaid diagrams (click to edit), charts from a table or CSV, Graphviz, KaTeX maths, mind map of the document. |
| **Organise** | Folder sidebar, outline, search, backlinks, tags and open tasks, note graph, rename a file or heading with links updated. |
| **Review** | See what another program changed, three-way merge, comments and suggestions in the file, private notes outside it, "changed since I last read". |
| **Share** | PDF with bookmarks, HTML, Word, EPUB and LaTeX through Pandoc, slides, a GitHub preview, a package with its pictures and chart data. |
| **Look** | Fifteen themes, each checked for readable text and a visible keyboard focus. Lucide, Fluent or Phosphor icons, or an icon pack of your own. Three text widths, zoom from 25% to 300%, a menu bar that can fold to one button. |
| **AI helper** | A model on your own PC (Ollama, LM Studio, Jan, GPT4All or llama.cpp), or your own key for Claude, Gemini, Groq, OpenRouter, Mistral, Cerebras, OpenAI, Grok, or any OpenAI-compatible address. |
| **Git** | Status, compare with the last commit, commit, pull and push. |
| **Other text files** | CSV and TSV as a table, JSON and XML as a tree you can fold, YAML, TOML, INI and `.env` as a sheet of settings (secrets hidden until asked), logs with levels in colour, web pages and SVG drawn safely, diffs side by side, code coloured. "Show as…" switches the view, and a table's corner lets you say whether its first row holds the column names. A value bar above them shows the whole cell or value in hand, where it is, and (when asked) exactly how the file has it written, hidden spaces included. Every change is made to exactly the characters it touches. |
| **Very large files** | CSV, JSON lines and logs of many gigabytes open in under a second and are read on all cores by a small Rust core: scroll, jump, filter, sort, edit a cell or a line, save byte for byte. |
| **Read** | PDFs, books (EPUB, FB2, MOBI, AZW3 without copy protection), comics (CBZ, CBT, CB7) and pictures. PDFs as pages one after another, one at a time or two side by side, fit width or page, turning, contents, find, go to page, reading mode, full screen, print, pages in your theme's colours or as printed. Text selected in reading order; Select an area copies any part of a page as a picture or as text. Books in your theme's colours and type, as pages or one long scroll. Books, comics and pictures are only read. Nothing in a PDF or a book runs, and nothing it holds is fetched from the internet. |
| **Change a PDF** | Change its own words, remove a line or add one (letters of the Western alphabets); highlight, type, draw, add a picture, sign, fill in forms; turn, remove, move, add and copy pages; black out words and areas for good; make a copy with a password, or without one. A change is only ever added to the end of the file, so the PDF as it was is always still inside it: **Earlier saves** in the PDF's menu goes back. Blacking out and passwords always make a new PDF. |
| **Never lost** | A map beside every file (sections, pins, places you stopped at, words you marked), "you are here" at the top, Back and Forward through where you read, pins (`Ctrl+F2`), "Where was that?" (`Ctrl+Alt+L`), marker pens (`Ctrl+Alt+H`), the same file side by side (`Ctrl+Alt+\`). |

| Midnight | Gazette |
|---|---|
| ![Dark blue theme](docs/screenshots/editor-midnight.png) | ![Newspaper theme](docs/screenshots/editor-gazette.png) |

## PDFs, read and marked

![Selecting a PDF's text from a tip box down into a table, then selecting an area around a diagram](docs/screenshots/pdf-tour.gif)

- **Select as you read.** A drag follows the page's reading order: a box comes out whole, a table row by row, and a diagonal watermark is never picked up. Drag past the top or bottom and the pages scroll with you.
- **Select an area.** Drag a box around anything, a diagram, a chart, a photo or a few lines, then copy it as a picture, copy the words in it, or save it as a PNG.
- **Your theme's colours.** Pages take the theme's paper and ink; photos keep their own colours. "Original colours" shows them as printed.
- **Nothing is rewritten.** Every mark, signature or changed word is added to the end of the file, so the PDF as it was is always still inside it.

| Selecting in reading order | An area, ready to copy |
|---|---|
| ![A selection running from a tip box through the heading into the first rows of a table](docs/screenshots/pdf-select.png) | ![A box around a diagram, with Copy picture, Copy text and Save picture under it](docs/screenshots/pdf-area.png) |

![The same PDF in the Midnight theme: dark pages, light text](docs/screenshots/pdf-midnight.png)

The PDF in these pictures was made by Lampnote from [docs/demo/garden.md](docs/demo/garden.md); [scripts/readme-pdf-shots.mjs](scripts/readme-pdf-shots.mjs) takes them again.

## Install

**From the Microsoft Store (the easy way).** [Get Lampnote from the Microsoft Store](https://apps.microsoft.com/detail/9P1G1VPRG11S). Microsoft signs it, so there is no warning, and updates arrive by themselves. Or from a terminal:

```
winget install 9P1G1VPRG11S --source msstore
```

**From GitHub.**

1. Download `Lampnote-Setup-x.y.z.exe` from the [Releases](https://github.com/TEJA4704/lampnote/releases) page.
2. Run it. Windows will show a blue "Windows protected your PC" box, because this installer is not signed with a paid certificate. Choose **More info**, then **Run anyway**.

Every GitHub release is built by GitHub from this source, not on a private computer, and ships with checksums and a build record you can verify. [docs/SIGNING.md](docs/SIGNING.md) explains how.

Then open any `.md` file, or a folder of them. For PDFs, books and comics, Lampnote appears under **Open with** in Explorer; it never makes itself their default program, so the reader you already have stays your reader.

Windows 10 or 11, 64-bit. Settings, versions and notes stay on your computer, never inside your folders: in `%APPDATA%\Lampnote` for the GitHub installer, and in the app's own storage area for the Store version. The two keep separate settings and can sit side by side.

## The AI helper

It is off until you choose where it runs: **Settings → AI helper**.

![The AI settings with a free service chosen](docs/screenshots/settings-ai.png)

| Where | Cost | Your text goes to |
|---|---|---|
| A model on this computer (Ollama, LM Studio, Jan, GPT4All or llama.cpp's server) | Free | Nowhere. It stays on your PC. |
| Google Gemini, Groq, OpenRouter, Cerebras | Free tier with limits, then paid | That service |
| Anthropic (Claude), Mistral, OpenAI, xAI (Grok) | Paid per use | That service |
| Another service | Depends | The address you type |

- Switch service or model from the button under the message box, and choose what goes with each question: the open document, only your selection, or nothing but the question.
- You bring your own key. It is encrypted on your PC with the Windows key store, sent only to its own service, and never shown again.
- Free tiers change often, so the app names no numbers. Check the service's own page. Some free tiers may use what you send to improve their products; the app says so where that is known.
- Gemini's free tier covers some models only, and only for a key made in a Google project without billing. Mistral's free plan stopped including the API in November 2026.
- "This computer" finds every one of those programs that is running, at the address it uses unless told otherwise; in LM Studio, Jan or GPT4All, turn on its local server.
- What the AI writes is marked as AI-written, and *Compare* shows exactly what changed before you keep it.

## Keys worth knowing

| Key | Does |
|---|---|
| `Alt` | Light the menu bar (`Alt+F` opens File, and so on) |
| `Ctrl+Shift+P` | All commands |
| `Ctrl+P` · `Ctrl+Shift+O` | Find a document · jump to a section |
| `Ctrl+/` · `Alt+R` | Source view · reading view |
| `Ctrl+Alt+W` | Text fills the window · wide column · narrow column |
| `Ctrl+J` | AI chat |
| `Ctrl+Shift+E` | Export PDF |
| `/` at the start of a line | Insert a table, chart, diagram, picture… |
| `Alt+Left` · `Alt+Right` | Back and forward through the places you read |
| `Ctrl+F2` · `Ctrl+Alt+L` | Pin this place · where was that? |
| `Ctrl+Alt+H` · `Ctrl+Alt+\` | Marker pen on a word · the same file side by side |

## Build it yourself

```
npm ci
npm run build
npm run app:run        # start the desktop app
npm run test:app       # the automated checks, on the real app
npm run test:probes    # the longer probes: odd files, hostile documents, races, big documents
npm run dist           # build the installer into release/
```

Node 22 or newer, and Rust (stable, from [rustup.rs](https://rustup.rs)) for the very-large-file core; `LAMPNOTE_SKIP_NATIVE=1` builds without it. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) describes how the code is laid out, what the checks cover and what they do not.

## Where it stands

This is version 1.1.1, written for one person's daily use and then opened up. Be kind to it.

- **Checked automatically before each release, on the packaged app and again after running the installer on a clean machine:** file fidelity, live reload of outside changes, versions, PDF export, Git, the safety limits on documents, the menu bar, themes, and the AI helper against a stand-in service.
- **Checked by longer probes** (59 of them, about 1,600 checks, with the real mouse and keyboard): hostile and broken PDFs, books and comics (nothing runs, nothing is fetched, every file unchanged), a 2,288-page PDF (first page in about 1.3 seconds, the same page after a restart, a mark saved in under a second), every PDF tool with each saved file read again by a second PDF engine, selecting in reading order, and, in all fifteen themes, what shows under the mouse and the keyboard and how readable every word of the menus and bars is.
- **Tried by hand:** the AI helper with a real Groq key and with Ollama; "Open with" from Explorer; the print dialog.
- **Not yet tried:** the other AI services answering with real keys (Gemini and Mistral keys reached their services, but those accounts had no API credit), Pandoc exports, pull and push, typing through an input method (for example Telugu), installing over an older version, printing a PDF on a real printer.
- **Not built:** macOS and Linux builds, mobile, file encryption, a plugin store, DjVu and RAR comics (CBR).

Bug reports are welcome. Please say what you did, what you expected and what happened.

## Licence

[MIT](LICENSE). Lampnote is built from many open-source libraries and fonts; they are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Lampnote is an independent project. It is not connected with Typora, Obsidian or any of the AI services it can talk to.
