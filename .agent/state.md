# Where things stand

What is true today and can't be seen from the code. Change this file when it stops being true, and delete what is finished. Keep it short.
This repo is public: no private plans, no facts about customers, no open security problems.

Last checked: 2027-01-02.

- A beta at send.envisecrets.com, free, with no outside audit yet.
- Passwords, logins, notes and documents. No .env files.
- Its landing page and guide are in the Envi Secrets repo.

## Traps

- **Two servers from one repo.** `wrangler.app.jsonc` is the sender's, `wrangler.share.jsonc` is the recipient's. Both are released together.
- **Old links must keep opening** until they end. Never change what `shared/crypto.ts` can read.
- **The clean-up has no fixed schedule.** `server/cleaner.ts` wakes itself. Something new that ends has to be counted in `nextCleanUp`.
- **It is post-quantum because it has no public keys.** Adding a public-key step would take that away.
