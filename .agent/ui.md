# Interface rules

| Page | Folder |
|---|---|
| The sender's app, send.envisecrets.com | `web/app` |
| What the recipient opens, share.envisecrets.com | `web/share` |
| Parts and look that both use | `web/parts` |

- Use what is in `web/parts/parts.tsx`: `useWork`, `Problem`, `Field`, `CopyButton`, `LinkField`, `Covered` for hidden values, and `Sure` for "are you sure?".
- Colours are the tokens at the top of `web/parts/styles.css`. Each has a light and a dark value. No plain colour anywhere else.
- Buttons are `.button`, with `.accent` for the one main action, and `.danger` or `.alarm` for what can't be undone. Icons are in `web/parts/icons.tsx`.
- The sender's app on a desktop is a desktop app: a table and a pane beside it. It is not a phone screen made wide.
- The recipient may never have heard of Envi. Say who it is from, what happens next and nothing more. Never ask them to make an account.
- Say that an open is used up before the person presses, not after.
- No glow, no gradient, no card inside a card, no new font.

## Words

- Plain words and short sentences, in sentence case. A button says what it does: "Delete item", not "Confirm".
- Say a fact once. Delete a sentence that people can act without.
- An error ends with the next step. Never only "Something went wrong".
- Use the words the screen already uses. One word for one thing.

## Every screen needs

- **Loading** that keeps its space, **empty** that says what to do, and an **error** that keeps what the person typed.
- **Busy**: the button is disabled and says so. Pressing twice does it once.
- A label on every input, and `aria-label` on every button that is only an icon. Errors are in an element with `role="alert"`.
- Everything works with the keyboard, and focus is always visible.
- Motion stops under `prefers-reduced-motion: reduce`.

## Before you say it's done

Open it and look, in all of these. If you can't open a browser, say "not seen on screen".

- 390px and 1440px wide, light and dark.
- A link that is used, ended, cancelled, or never existed.
- A very long file name, a large file, and a connection that drops.
- Only the keyboard.
