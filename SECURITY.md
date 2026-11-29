# Security

## The promises

- A document cannot run scripts and cannot load code from the internet.
- Pictures from the internet stay off until you allow them.
- The page that shows your documents has no direct access to the computer. Everything it does goes through one fixed list of actions in `electron/main.cjs`.
- Code blocks run only after Windows itself asks you, in a box the page cannot click.
- API keys are encrypted with the Windows key store, are sent only to their own service, and are never sent back to the page.
- Plugins are different: a plugin you switch on is ordinary code with the same reach as the app. They are off until you turn each one on.

## Reporting a problem

If you find a way to break one of these promises, please report it privately: on the repository page choose **Security → Report a vulnerability**. Say what you did and what happened, with a small file that shows it if you can.

You will get an answer as soon as the maintainer can manage; this is a one-person project.

## Supported versions

Only the newest release gets fixes.
