# Contributing

Thank you for looking. Lampnote is a small project with one maintainer, so a short note before a large change saves both of us time.

## Reporting a problem

Open an issue and say:

1. what you did (a small Markdown file that shows it helps most),
2. what you expected,
3. what happened instead,
4. your Windows version and the Lampnote version (Help → About Lampnote).

If a file was changed in a way you did not ask for, please say so in the title. That is the kind of fault this project cares about most.

## Changing the code

```
npm ci
npm run dev            # the page in a browser, with a sample folder
npm run app:dev        # in a second terminal: the same page in the desktop window
npm run typecheck
npm run build && npm run test:app
```

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) explains the layout and the three rules the app is built on. A change that breaks one of them will not be merged, however useful.
- Add a check to `scripts/app-smoke.mjs` for a fault you fix, so it cannot come back.
- Keep the screen quiet: a new feature should be reachable from the menu or the command list, not add a permanent button.
- Write messages for people who are not programmers: say what happened and what to do next.

## Security

Please do not open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
