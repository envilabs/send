// Locks and opens a send. Runs only in browsers: the server never gets a key, a link secret or the content.
//
// The content key locks the content. The link secret, which is after the # in the link, locks the content key. So a new
// link needs a new lock on 32 bytes, not on the whole file.
import { decrypt, deriveKey, encrypt, newKey } from "@envilabs/crypto";
import { type Kind, PAD } from "./limits.ts";

export type Bytes = Uint8Array<ArrayBuffer>;
export type Login = { website: string; username: string; password: string; notes: string };
/** What someone sends. */
export type Content =
  | { kind: "text"; text: string }
  | { kind: "login"; login: Login }
  | { kind: "env"; text: string }
  | { kind: "file"; bytes: Bytes; name: string; type: string };
/** Kept apart from the content, so a page can show a file's name before downloading it. */
export type Meta = { name: string; type: string; size: number };
export type Link = { id: string; secret: Bytes; wrappedKey: Bytes };

const text = new TextEncoder();
const read = new TextDecoder("utf-8", { fatal: true });

export const toBase64url = (bytes: Uint8Array) => {
  let letters = "";
  for (let i = 0; i < bytes.length; i += 0x8000) letters += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(letters).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
export const fromBase64url = (letters: string): Bytes =>
  Uint8Array.from(atob(letters.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export const newSendId = () => crypto.randomUUID();

/** A box opens only as the part of the send it was made for. */
const payloadOf = (sendId: string) => `envi-send|payload|v1|${sendId}`;
const metaOf = (sendId: string) => `envi-send|meta|v1|${sendId}`;
const wrapOf = (sendId: string, linkId: string) => `envi-send|wrap|v1|${sendId}|${linkId}`;
const linkKey = (secret: Uint8Array, linkId: string) => deriveKey(secret, `envi-send/link/v1/${linkId}`);

/** Spaces after JSON change nothing when it is read. */
function padded(value: unknown): Bytes {
  const plain = text.encode(JSON.stringify(value));
  const out = new Uint8Array(Math.ceil((plain.length + 1) / PAD) * PAD).fill(32);
  out.set(plain);
  return out;
}

export async function lock(sendId: string, content: Content) {
  const contentKey = newKey();
  const plain = content.kind === "file" ? content.bytes : padded(content.kind === "login" ? content.login : content.text);
  const meta: Meta = content.kind === "file" ? { name: content.name, type: content.type, size: content.bytes.length } : { name: "", type: "", size: 0 };
  return {
    contentKey,
    payload: await encrypt(contentKey, plain, payloadOf(sendId)),
    meta: await encrypt(contentKey, padded(meta), metaOf(sendId)),
  };
}

export async function newLink(contentKey: Uint8Array, sendId: string): Promise<Link> {
  const id = toBase64url(crypto.getRandomValues(new Uint8Array(16)));
  const secret = newKey();
  return { id, secret, wrappedKey: await encrypt(linkKey(secret, id), contentKey, wrapOf(sendId, id)) };
}

/** All of these throw when anything was changed, or belongs to another send or link. */
export const openKey = (secret: Uint8Array, sendId: string, linkId: string, wrappedKey: Uint8Array) =>
  decrypt(linkKey(secret, linkId), wrappedKey, wrapOf(sendId, linkId));

export async function openMeta(contentKey: Uint8Array, sendId: string, box: Uint8Array): Promise<Meta> {
  return JSON.parse(read.decode(await decrypt(contentKey, box, metaOf(sendId))));
}

export async function openContent(contentKey: Uint8Array, sendId: string, kind: Kind, box: Uint8Array, meta: Meta): Promise<Content> {
  const plain = await decrypt(contentKey, box, payloadOf(sendId));
  if (kind === "file") return { kind, bytes: plain, name: meta.name, type: meta.type };
  const value = JSON.parse(read.decode(plain));
  return kind === "login" ? { kind, login: value } : { kind, text: value };
}

export const linkAddress = (origin: string, link: Pick<Link, "id" | "secret">) => `${origin}/s/${link.id}#${toBase64url(link.secret)}`;

/** The secret from a link, or null when part of it is missing. */
export function readSecret(fragment: string): Bytes | null {
  const letters = fragment.replace(/^#/, "");
  return /^[\w-]{43}$/.test(letters) ? fromBase64url(letters) : null;
}
