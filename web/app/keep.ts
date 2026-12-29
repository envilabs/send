// Remembers the links made in this browser, so they can be copied again. They are locked with a key that the browser
// uses for us but never hands out, not even to this page. No other browser and no server has them.
import { type Bytes } from "../../shared/crypto.ts";

export type Kept = { contentKey: Bytes; linkId: string; secret: Bytes };
const NAME = "envi-send";
const done = <T>(request: IDBRequest<T>) => new Promise<T>((yes, no) => { request.onsuccess = () => yes(request.result); request.onerror = () => no(request.error); });

let opened: Promise<IDBDatabase> | undefined;
const open = () => (opened ??= new Promise((yes, no) => {
  const request = indexedDB.open(NAME, 1);
  request.onupgradeneeded = () => { request.result.createObjectStore("key"); request.result.createObjectStore("links"); };
  request.onsuccess = () => {
    // Another tab that signs out has to be able to delete all of this.
    request.result.onversionchange = () => { request.result.close(); opened = undefined; };
    yes(request.result);
  };
  request.onerror = () => { opened = undefined; no(request.error); };
}));
const store = async (name: "key" | "links", mode: IDBTransactionMode) => (await open()).transaction(name, mode).objectStore(name);

async function lockKey(): Promise<CryptoKey> {
  const have = await done<CryptoKey | undefined>((await store("key", "readonly")).get("lock"));
  if (have) return have;
  const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  // Two tabs at once: the first one wins, and both use its key.
  await done((await store("key", "readwrite")).add(made, "lock")).catch(() => {});
  return done((await store("key", "readonly")).get("lock"));
}
const bound = (sendId: string) => new TextEncoder().encode(`envi-send|kept|v1|${sendId}`);

export async function keep(sendId: string, { contentKey, linkId, secret }: Kept): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new Uint8Array(64);
  plain.set(contentKey);
  plain.set(secret, 32);
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bound(sendId) }, await lockKey(), plain);
  await done((await store("links", "readwrite")).put({ iv, box, linkId }, sendId));
}

/** Null when this browser didn't make it, or can't remember things. */
export async function kept(sendId: string): Promise<Kept | null> {
  try {
    const found = await done<{ iv: Bytes; box: ArrayBuffer; linkId: string } | undefined>((await store("links", "readonly")).get(sendId));
    if (!found) return null;
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: found.iv, additionalData: bound(sendId) }, await lockKey(), found.box));
    return { contentKey: plain.slice(0, 32), secret: plain.slice(32), linkId: found.linkId };
  } catch {
    return null;
  }
}

/** Which sends this browser has a link for, and which link. */
export async function keptLinks(): Promise<Map<string, string>> {
  try {
    const links = await store("links", "readonly");
    const [ids, all] = await Promise.all([done(links.getAllKeys()), done<{ linkId: string }[]>(links.getAll())]);
    return new Map(ids.map((id, i) => [String(id), all[i]!.linkId]));
  } catch {
    return new Map();
  }
}

export const forget = async (sendId: string) => void (await done((await store("links", "readwrite")).delete(sendId)).catch(() => {}));

export async function forgetAll(): Promise<void> {
  (await opened?.catch(() => null))?.close();
  opened = undefined;
  await new Promise<void>((yes) => { const r = indexedDB.deleteDatabase(NAME); r.onsuccess = r.onerror = r.onblocked = () => yes(); });
}
