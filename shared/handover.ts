// Takes something from the page that opened it to Envi Vault. It is locked again with a new key, which travels in the
// address after the #, so our servers only ever hold a locked copy. The address is worth nothing once Vault has it.
import { encrypt, newKey } from "@envilabs/crypto";
import { type Content, toBase64url } from "./crypto.ts";
import { PAD } from "./limits.ts";

/** What Vault's own form for a new item takes. */
export type VaultItem = { type: "login"; name: string; sites: string[]; username: string; password: string; notes: string } | { type: "note"; name: string; notes: string };
/** An item in Vault can be 24 KB, with its names and signs. */
export const MOST_ITEM = 22_000;
export const MOST_HANDOVER = MOST_ITEM + 2 * PAD;

const text = new TextEncoder();
const site = (website: string) => website.trim().replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "");

/** Null for what Vault doesn't keep: files, and very long texts. */
export function vaultItem(content: Content): VaultItem | null {
  if (content.kind === "file") return null;
  const item: VaultItem = content.kind === "login"
    ? { type: "login", name: site(content.login.website) || "Login", sites: content.login.website.trim() ? [content.login.website.trim()] : [], username: content.login.username, password: content.login.password, notes: content.login.notes }
    // Without a name Vault would use the first line, which may be the secret itself.
    : { type: "note", name: content.kind === "env" ? ".env file" : "From Envi Send", notes: content.text };
  return text.encode(JSON.stringify(item)).length <= MOST_ITEM ? item : null;
}

export async function lockForVault(item: VaultItem) {
  const id = toBase64url(crypto.getRandomValues(new Uint8Array(16)));
  const key = newKey();
  const plain = text.encode(JSON.stringify(item));
  const padded = new Uint8Array(Math.ceil((plain.length + 1) / PAD) * PAD).fill(32);
  padded.set(plain);
  return { id, box: await encrypt(key, padded, `envi-send|handover|v1|${id}`), fragment: `#save=${id}.${toBase64url(key)}` };
}
