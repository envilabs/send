// Talks to the server for one link. The secret from the link is only used here, in the browser, to open the box.
import { type Content, fromBase64url, openContent, openKey, openMeta, readSecret, toBase64url } from "../../shared/crypto.ts";
import type { Kind, Mode } from "../../shared/limits.ts";
import { lockForVault, type VaultItem } from "../../shared/handover.ts";
import { Say } from "../parts/parts";

/** The link itself is no good, so there is nothing to try again. */
export class Over extends Error {}
/** The server wants to see a code (again). */
export class NotVerified extends Error {}
export class Damaged extends Error {}

export const linkId = /^\/s\/([\w-]+)$/.exec(location.pathname)?.[1] ?? "";

const remember = (key: string, value?: string) => {
  try {
    if (value !== undefined) sessionStorage.setItem(`${key}-${linkId}`, value);
    return sessionStorage.getItem(`${key}-${linkId}`);
  } catch {
    return value ?? null;
  }
};

/** Takes the secret out of the address bar, where someone could read it over a shoulder. This tab keeps it for a reload. */
export const secret = (() => {
  const letters = location.hash.length > 1 ? remember("secret", location.hash.slice(1)) : remember("secret");
  if (location.hash) history.replaceState(null, "", location.pathname);
  return letters ? readSecret(letters) : null;
})();
export const wasVerified = () => remember("verified") === "yes";

async function ask<T>(method: "GET" | "POST", action: string, body?: object): Promise<T> {
  const reply = await fetch(`/api/s/${linkId}${action}`, { method, body: body && JSON.stringify(body) });
  if (reply.ok) return reply.json();
  const { code, left } = await reply.json().catch(() => ({}));
  if (code === "unavailable") throw new Over();
  if (code === "verify") { remember("verified", "no"); throw new NotVerified(); }
  if (code === "wrong_code") throw new Say(left ? `That code isn't right. You can try ${left} more ${left === 1 ? "time" : "times"}.` : "That code isn't right, and it can't be used any more. Get a new one.");
  if (code === "code_over") throw new Say("That code doesn't work any more. Get a new one.");
  if (code === "locked") throw new Say("Too many wrong codes. Ask the sender to unlock it for you.");
  if (code === "used_up") throw new Say("You've already opened this as often as the sender allowed. Ask them to send it again.");
  if (code === "email") throw new Say("That isn't an email address.");
  if (code === "slow_down") throw new Say("That was a lot at once. Wait a minute and try again.");
  throw new Error(String(reply.status));
}

export const look = () => ask<{ mode: Mode }>("GET", "").then((r) => r.mode);
export const askCode = (email: string) => ask<{ challenge: string }>("POST", "/code", { email }).then((r) => r.challenge);
export const checkCode = async (challenge: string, code: string) => { await ask("POST", "/verify", { challenge, code }); remember("verified", "yes"); };
export const report = (reason: string) => ask("POST", "/report", { reason });

type Box = { sendId: string; kind: Kind; size: number; wrappedKey: string; meta: string; vault: string; ticket: string };
let opened: Box | undefined;
export async function reveal(onPart: (part: number) => void): Promise<Content> {
  const box = (opened = await ask<Box>("POST", "/reveal", {}));
  const reply = await fetch(`/api/s/${linkId}/payload`);
  if (!reply.ok || !reply.body) throw reply.status === 404 ? new Over() : new Error("payload");
  const all = new Uint8Array(box.size);
  let at = 0;
  for (const reader = reply.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > all.length) throw new Damaged();
    all.set(value, at);
    onPart((at += value.length) / all.length);
  }
  if (at !== all.length) throw new Error("the download stopped");
  try {
    const key = await openKey(secret!, box.sendId, linkId, fromBase64url(box.wrappedKey));
    return await openContent(key, box.sendId, box.kind, all, await openMeta(key, box.sendId, fromBase64url(box.meta)));
  } catch {
    throw new Damaged();
  }
}

/** Leaves a locked copy for the person's Vault, and gives the address that picks it up. */
export async function handOver(item: VaultItem): Promise<string> {
  const { id, box, fragment } = await lockForVault(item);
  await ask("POST", "/handover", { id, box: toBase64url(box), ticket: opened!.ticket });
  return `${opened!.vault}/${fragment}`;
}
