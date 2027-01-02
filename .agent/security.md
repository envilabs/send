# Security rules

Read this before you change anything that handles sign-in, keys, codes, tokens or locked data.

## What must stay true

- The browser locks the content before upload. The server stores a locked box and a locked key, and can open neither.
- The link's secret is after the `#`. No request, log, error or email has it.
- In private mode an address that isn't on the list gets exactly the same answers as one that is.
- One open is one open, also when twenty people press at once. Looking at a link counts nothing, so chat previews don't use it up.
- A login can't be sent to "anyone with the link".
- `server/share.ts` knows nothing about Envi accounts. Keep the two servers apart.

## For every change

- Claim an open in one statement that checks and counts together. `reveal` in `server/share.ts` shows how.
- Someone else's send looks as if it doesn't exist: 404, never 403. Every query in `server/sends.ts` has the person's id in it.
- Keep only fingerprints of codes, tokens and tickets (`server/secrets.ts`). Compare them with `same()`.
- Check size, kind and time on the server too, with `shared/limits.ts`.
- What comes out of a box may come from an enemy. Show it as text, and clean names and addresses with `shared/content.ts`.
- When something is due to be deleted, `server/cleaner.ts` must wake up for it.

## Tests every change here needs

The chosen person can open it. A stranger, a used link, an ended link and a cancelled one can't, and their answers say nothing more. Nothing that the servers
or their logs got holds the secret: `test/unit/api.test.ts` keeps everything they were given, and looks.

## If you find a hole

Don't write it in an issue, a commit or a file here. This repo is public. Tell the maintainer in the conversation.
