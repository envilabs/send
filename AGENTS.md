# Envi Send: rules for agents

These rules are for every agent and every model. Follow them even when the request doesn't mention them. If a rule and a request
disagree, stop and ask.

People send passwords and documents with this. We promise that only the chosen people can open them, only as often as they said, and that we can't.

## Never

1. Never print, log, commit or paste a secret value, a key, a token, a code or a `.env` or `.dev.vars` file.
2. Never run anything against production: a deploy, a migration, a release, real email or real accounts. Do it only when the maintainer asks for
   that exact thing in this conversation.
3. Never commit or push unless asked. **A push to `main` goes live by itself after the tests.** It stops when `migrations/` changed.
4. Never change a file that is frozen in `scripts/rules.json`. Real data or released apps depend on it. Add a new file.
5. Never make a check pass by weakening it. Don't delete or skip a test, switch off a lint rule or a type, raise a number in
   `scripts/rules.json`, or edit an expected value to match wrong output.
6. Never add a package. Write the few lines yourself, or ask.
7. Never say something works when you didn't run it. Say "not checked".
8. Never add AI attribution to a commit. Never use emoji.
9. Never let the part of a link after the `#`, or anything it opens, reach a server.
10. Never add .env files as something to send. They belong to Envi Secrets.

## How to work

1. Read the rows for your task in the table below, and only those files. When the task grows into something else, read the rows for the new
   part before you write it, and put it first in your report.
2. Find the most similar thing in this repo and copy its shape.
3. Write the test first. Run it and see it fail. Then write the code.
4. Change only what the task needs. Don't rename, reformat or tidy other code.
5. Run the checks for what you touched, and `bun scripts/rules.ts`.
6. Report what changed, the test counts, what you didn't check, and every new endpoint, setting or migration.

If the same check fails twice, stop changing things. Read the whole error and the code it names, and say what you think the cause is before the
next try. After three failed tries, stop and report what you know.

## What to read

| Your task | Read first |
|---|---|
| Anything | `.agent/state.md`: what is true today, and the traps |
| A page, its words or its style | `.agent/ui.md` |
| Anything in `shared/` or `server/` | `.agent/security.md` |
| An endpoint, a kind of send, a table | the steps in `.agent/recipes.md` |
| How it all works | `README.md` and `docs/envi-send-architecture.html` |

## Checks

| You touched | Run |
|---|---|
| anything | `bun scripts/rules.ts` |
| anything | `bun run typecheck` and `bun test test/unit`. This needs Postgres 16 or newer installed, and starts its own |
| a page, `shared/` or `server/` | `bun run test:browser` |
| something to look at | `bun run try`, then open http://send.localhost:8906 in Chrome. Codes are printed in the terminal |

## Ask the maintainer first

- Anything in `shared/crypto.ts`.
- Longer lifetimes, more opens, bigger files, or opening without an emailed code.
- Keeping a new fact about the sender or the recipient.

## Code

- Plain and direct. Few abstractions: a helper that is used once stays inline.
- A comment is one line, and says why, only where the code can't.
- Names are whole words that say what a thing is. Match the file you are in.
- An error that people see says what went wrong and what to do next.

## Always update together

- **What we can see, or what it can't do**: `README.md` and `docs/envi-send-architecture.html`. Both must stay true.
- **A limit**: `shared/limits.ts`, which both the page and the server use.
- **Something saved to Vault**: `shared/handover.ts`, and the Vault repo must accept it first.
- **Work left unfinished, or a new trap**: `.agent/state.md`.
