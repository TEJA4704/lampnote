# Privacy policy

Last updated: 6 December 2026

Lampnote is a Markdown editor and reader that runs on your own computer. It has no account, no telemetry, no advertising and no analytics. The people who make Lampnote receive nothing from the app: not your documents, not your settings, not how you use it.

## What stays on your computer

- **Your documents.** They are ordinary files in your own folders. Lampnote reads and writes them there and nowhere else. Books, comics and pictures are only read. A PDF is written only when you save a change you made to it, and only by adding to its end.
- **Earlier saves of a PDF.** When you go back to an earlier save, a copy of the PDF as it was a moment before is kept in Lampnote's data folder (`pdf-earlier`), on your computer.
- **PDF passwords.** A password for a protected PDF is asked for when you open it and kept in memory only while that PDF is open. It is never written anywhere. A signature you draw or type is placed on the page and not kept anywhere else.
- **Settings, earlier versions, private notes, the reading record, and your places in files** (pins, the places you stopped to read, how you chose to show a file). These are kept in the app's data folder on your computer (`%APPDATA%\Lampnote`, or the app's own storage area for the Microsoft Store version). They are never uploaded.
- **Chats with the AI helper.** Your questions and the answers are kept in the same data folder, so that you can open an earlier chat again. The document text that was sent along with a question is not kept there. You can delete one chat or all of them from the list of earlier chats.
- **API keys you save for the AI helper.** Each key is encrypted with the Windows key store and kept on your computer. A key is sent only to the service it belongs to, and only when you use the AI helper.

## When Lampnote uses the internet

Lampnote contacts the internet only when you ask it to. This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

| You do this | What is sent, and to whom |
|---|---|
| Use the AI helper with a model on your own computer (Ollama, LM Studio, Jan, GPT4All or llama.cpp) | Nothing leaves your computer. To find such a program, Lampnote asks the addresses those programs use on your computer (`localhost`), and nothing else. |
| Use the AI helper with a service you chose and your own key (for example Anthropic, Google Gemini, Groq, OpenRouter, Mistral, Cerebras, OpenAI, xAI, or an address you typed) | The text you ask about, your instruction, and your key go to that service. Lampnote has no server in between. That service's own privacy policy and terms apply to what it receives. Some free tiers may use what you send to improve their products. |
| Allow pictures from the internet in a document (off by default) | Your computer fetches the picture from the address written in the document. The site that hosts it sees the request, as with any web page. |
| Click a link | It opens in your web browser. |
| Use Git pull or push | Git on your computer talks to the Git server you set up. |
| Open the "Get a key" button of an AI service | That service's website opens in your web browser. |

The AI helper is off until you choose where it runs. Nothing is sent to any AI service until you press a button that asks the AI something. With a PDF or a book open, only the passage you selected in it goes with your message, never the whole file.

## What documents cannot do

A document you open cannot run scripts, load code from the internet, or send anything anywhere on its own. The same holds for PDFs and books: their scripts do not run, and nothing they point to on the internet (pictures, fonts, styles) is fetched. A link in them opens in your web browser only when you ask.

## Plugins

Plugins are off unless you switch one on. A plugin is ordinary code written by someone else, with the same reach as the app. What a plugin does with your data is up to that plugin.

## Where you got Lampnote

- **Microsoft Store.** Microsoft handles the download and updates, and may collect its own information about installs and crashes under Microsoft's privacy statement. The publisher sees only the summary figures Microsoft provides, such as the number of installs.
- **GitHub.** GitHub may log the download under GitHub's privacy statement.

## Children

Lampnote is a general writing tool. It does not collect information from anyone, including children.

## Changes

If this policy changes, the new text is published at this address, and the date at the top changes with it. The history of every change is public in the project's repository.

## Questions

Open an issue at https://github.com/TEJA4704/lampnote/issues.
