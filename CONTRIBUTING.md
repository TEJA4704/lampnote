# Contributing

Thank you for looking. Lampnote is a small project with one maintainer, so a short note before a large change saves both of us time.

## Reporting a problem

Open an issue and say:

1. what you did (a small file that shows it helps most: Markdown, a CSV, a PDF, whatever it was),
2. what you expected,
3. what happened instead,
4. your Windows version and the Lampnote version (Help → About Lampnote).

If a file was changed in a way you did not ask for, please say so in the title. That is the kind of fault this project cares about most.

## Changing the code

You need Node.js 22 and Rust (<https://rustup.rs>). Rust builds the large-file core in `native/`; with `LAMPNOTE_SKIP_NATIVE=1` the app builds without it, and very large files then say plainly that they cannot be opened.

```
npm ci
npm run dev                          # the page in a browser, with a sample folder
npm run app:dev                      # in a second terminal: the same page in the desktop window
npm run typecheck
npm run build && npm run test:app    # the 83 checks on the real app
npm run test:probes                  # the longer probes, with the real mouse and keyboard
node scripts/probes/run-all.mjs p14  # or only some of them
```

The checks and probes run the app out of sight, so they never take the keyboard from you; set `LAMPNOTE_SHOW=1` to watch them.

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) explains the layout and the three rules the app is built on. A change that breaks one of them will not be merged, however useful.
- PDFs are shown and changed by Lampnote's own fork of EmbedPDF ([TEJA4704/embed-pdf-viewer](https://github.com/TEJA4704/embed-pdf-viewer), branch `lampnote`), packed into `vendor/embedpdf/`. A change to the PDF viewer belongs in the fork; [docs/EMBEDPDF_FORK.md](docs/EMBEDPDF_FORK.md) explains how.
- For a fault you fix, add a check to `scripts/app-smoke.mjs` or a probe in `scripts/probes/`, so it cannot come back.
- Keep the screen quiet: a new feature should be reachable from the menu or the command list, not add a permanent button.
- Write messages for people who are not programmers: say what happened and what to do next.

## Security

Please do not open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
