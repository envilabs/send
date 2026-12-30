# Envi Send

Send a password, a login, a note or a document through a link. It is locked in the sender's browser. Only the
people they choose can open it, and it stops working when they say.

It is a **beta** at [send.envisecrets.com](https://send.envisecrets.com), and it hasn't had an outside security review.

## How it keeps things safe

- A random key locks the content with AES-256-GCM. A second random secret, in the link after the `#`, locks that key.
  Browsers never send that part to a server, so we store a box we can't open.
- There is no public-key encryption for a quantum computer to break. The key travels inside the link.
- In private mode, the recipient also shows that they can read a listed inbox. An email that isn't listed gets exactly
  the same answers.
- One open means one open, even when twenty people press the button together. Looking at the link counts nothing.
- **Save to Vault** hands a login or a note to the recipient's own Envi Vault. It is locked again with a new key first, waits on our
  server for at most half an hour, and is given out once.
- Logins can't be sent to "anyone with the link".

**What it can't do.** It can't take back what someone has seen, and it can't check a locked file for viruses. We do see
the sender, the recipients' emails, the name of a send, its kind, rough size and times. And a website is code that arrives
fresh from a server: someone who took over ours could send you different code.

The full explanation, with a live demo, is in [docs/envi-send-architecture.html](docs/envi-send-architecture.html).

## The parts

| Folder | What it is |
|---|---|
| `shared` | Locking and opening, and the rules that both sides check |
| `server/app.ts` | The server for send.envisecrets.com: signing in, your own sends, the clean-up |
| `server/share.ts` | The server for share.envisecrets.com: codes, opening, reports. It knows nothing about Envi accounts |
| `web/app`, `web/share` | The pages for each address |
| `migrations` | The Postgres tables |

The locked boxes are in R2, everything else is in Postgres.

## Run it

You need [Bun](https://bun.sh) and Postgres 16 or newer. Nothing here uses a database that is already running.

```bash
bun install
bun run try
```

Then open http://send.localhost:8906 in Chrome. Signing in is pretended, the data is gone when you stop, and emails with
their codes are printed in the terminal. `bun run dev` keeps its data and signs in through Envi Auth on your computer.

```bash
bun run typecheck
bun test test/unit
bun run test:browser
```

## Abuse

Recipients can report a link. `bun run admin` lists the reports, turns off a send and blocks a sender. It needs
`DATABASE_URL`, and can't show what was sent.

## Deploy

GitHub deploys `main` after its tests pass, unless `migrations/` changed: then run the migration first and start the
Deploy workflow by hand. It is on while the repository variable `DEPLOY_ON_PUSH` is `yes`.

`bun run deploy` runs every test and publishes both servers. For a new migration, first run
`DATABASE_URL=... bun scripts/postgres.ts` with the address of the
database's owner (`bunx neonctl connection-string --role-name send_owner`).

The clean-up has no fixed schedule. `server/cleaner.ts` wakes itself when something is due.

Setting it up from nothing: a Neon project of its own, a private R2 bucket, `send` registered in Envi Auth, then
`OWNER_URL=... bun scripts/setup-production.ts`, which makes the tables, a login with few rights, and the secrets. The
Resend key is set by hand:

```bash
bunx wrangler secret put RESEND_API_KEY -c wrangler.share.jsonc --env production
```
