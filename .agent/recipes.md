# Recipes

Do the steps in order. See the test fail before you write the code.

## Add something a sender can do

1. Test it in `test/unit/api.test.ts`: the owner can, another person gets 404, and doing it twice is safe.
2. Add the function in `server/sends.ts` and its line in the list in `server/app.ts`. Copy `cancel`.
3. Add the call in `web/app/api.ts` and the button in `web/app/Details.tsx`.
4. Test what people see in `test/browser/send.spec.ts`.

## Add something a recipient can do

The same, in `server/share.ts`, `web/share/api.ts` and `web/share/Share.tsx`. Test that a stranger learns nothing from the answer.

## Change the database

It is Postgres. Add the next number in `migrations/`, with a comment that says what it is for. `migrations/0002_handovers.sql` is an example. The old code runs until the
new one is live, so only add. The maintainer runs it on the real database first, then starts the Deploy workflow by hand with the box ticked. Put the SQL
in your report.
