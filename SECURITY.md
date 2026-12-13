# Security

## The promises

**Documents** (Markdown and the other text files)

- A document cannot run scripts and cannot load code from the internet.
- Web pages (`.html`) and SVG drawings are shown sealed: nothing in them runs, and nothing loads.
- Pictures from the internet stay off until you allow them.

**PDFs, books, comics and pictures**

- A PDF runs nothing: its scripts are switched off, form fields' scripts included. A book's pages run no scripts either.
- Nothing a PDF or a book holds is fetched from the internet. A web or mail link in a PDF opens in your browser only with Ctrl+click; a link out of a book asks first.
- PDFs are read and changed by PDFium compiled to WebAssembly, in a worker of its own, so a hostile PDF can break only that worker, not the app.
- A change to a PDF is only ever added to the end of the file, so the PDF as it was is always still inside it. Black out and adding or removing a password always write a new PDF; black out removes the text, pictures and drawing under the box from that new file entirely.

**The app**

- The page that shows your documents has no direct access to the computer. Everything it does goes through one fixed list of actions in `electron/main.cjs`.
- Code blocks run only after Windows itself asks you, in a box the page cannot click.
- API keys are encrypted with the Windows key store, are sent only to their own service, and are never sent back to the page.
- The AI helper sends only what you ask about. In a PDF or a book that is the passage you selected (at most 20,000 characters), never the whole file. With a model on your own PC, nothing leaves it.
- Plugins are different: a plugin you switch on is ordinary code with the same reach as the app. They are off until you turn each one on.

## Reporting a problem

If you find a way to break one of these promises, please report it privately: on the repository page choose **Security → Report a vulnerability**. Say what you did and what happened, with a small file that shows it if you can.

You will get an answer as soon as the maintainer can manage; this is a one-person project.

## Supported versions

Only the newest release gets fixes.
