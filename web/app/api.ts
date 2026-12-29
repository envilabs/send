// Talks to the server. The page holds a token that works for ten minutes, and asks for a new one when it is needed.
import { type Content, linkAddress, lock, newLink, newSendId, toBase64url } from "../../shared/crypto.ts";
import type { Kind, Mode } from "../../shared/limits.ts";
import { Say } from "../parts/parts";
import { forget, forgetAll, keep, type Kept } from "./keep";

export type Me = { id: string; email: string; username: string | null };
export type Status = "waiting" | "opened" | "locked" | "expired" | "cancelled" | "turned_off";
export type Send = {
  id: string; label: string; kind: Kind; mode: Mode; maxOpens: number | null; opens: number; createdAt: string; expiresAt: string;
  status: Status; running: boolean; canReplace: boolean; linkId: string | null; emails: string[];
};
export type Details = Send & { recipients: { id: string; email: string; opens: number; locked: boolean }[]; events: { id: string; type: string; email: string | null; at: string }[] };
export class SignedOut extends Error {}

const TOLD: Record<string, string> = {
  daily_limit: "You've made 20 sends today, which is the most for one day. Try again tomorrow.",
  storage_full: "Your sends take up 500 MB. Cancel or delete some first.",
  blocked: "This account can't make new sends. Write to support if you think that's a mistake.",
  slow_down: "That was a lot at once. Wait a minute and try again.",
  over: "This send is over, so it can't be changed any more. Make a new one.",
  not_found: "This send isn't here any more.",
  email: "One of the email addresses isn't right.",
};

let session: { token: string; until: number; person: Me; shareOrigin: string } | undefined;

async function renew() {
  // A sign-in can be renewed only once, so tabs take turns.
  await navigator.locks.request("envi-send-session", async () => {
    const reply = await fetch("/session", { method: "POST" });
    if (reply.status === 401) throw new SignedOut();
    if (!reply.ok) throw new Error("session");
    const { token, seconds, person, shareOrigin } = await reply.json();
    session = { token, until: Date.now() + (seconds - 60) * 1000, person, shareOrigin };
  });
}
async function signedIn() {
  if (!session || session.until < Date.now()) await renew();
  return session!;
}

export const me = async () => (await signedIn()).person;
export async function signOut() {
  await forgetAll();
  await fetch("/session", { method: "DELETE" });
  location.assign("/?signed-out");
}

async function problem(status: number, body: string): Promise<never> {
  if (status === 401) {
    session = undefined;
    throw new SignedOut();
  }
  let code = "";
  try { code = JSON.parse(body).code; } catch { /* not ours */ }
  throw TOLD[code] ? new Say(TOLD[code]) : new Error(String(status));
}

async function ask<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { token } = await signedIn();
  const reply = await fetch(`/api/sends${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return reply.ok ? reply.json() : problem(reply.status, await reply.text());
}

/** fetch can't say how far an upload is. */
async function upload(id: string, box: Uint8Array<ArrayBuffer>, onPart: (part: number) => void) {
  const { token } = await signedIn();
  const { status, text } = await new Promise<{ status: number; text: string }>((yes, no) => {
    const request = new XMLHttpRequest();
    request.open("PUT", `/api/sends/${id}/payload`);
    request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.upload.onprogress = (e) => onPart(e.loaded / box.length);
    request.onload = () => yes({ status: request.status, text: request.responseText });
    request.onerror = () => no(new Error("upload"));
    request.send(new Blob([box]));
  });
  if (status >= 300) await problem(status, text);
}

export type Choices = { label: string; mode: Mode; recipients: string[]; seconds: number; maxOpens: number | null };
export async function create(content: Content, choices: Choices, onPart: (part: number) => void): Promise<{ id: string; address: string }> {
  const { shareOrigin } = await signedIn();
  const id = newSendId();
  const { contentKey, payload, meta } = await lock(id, content);
  const link = await newLink(contentKey, id);
  await ask("POST", "", { id, kind: content.kind, size: payload.length, meta: toBase64url(meta), link: { id: link.id, wrappedKey: toBase64url(link.wrappedKey) }, ...choices });
  await upload(id, payload, onPart);
  await ask("POST", `/${id}/finish`);
  // Without this the link still works. It just can't be copied again later.
  await keep(id, { contentKey, linkId: link.id, secret: link.secret }).catch(() => {});
  return { id, address: linkAddress(shareOrigin, link) };
}

export const list = (before?: string) => ask<{ sends: Send[]; more: boolean }>("GET", before ? `?before=${before}` : "");
export const details = (id: string) => ask<Details>("GET", `/${id}`);
export const extend = (id: string, seconds: number) => ask("PATCH", `/${id}`, { seconds });
export const unlock = (id: string, recipient: string) => ask("POST", `/${id}/recipients/${recipient}/unlock`);
export const cancel = (id: string) => ask("POST", `/${id}/cancel`);
export const remove = async (id: string) => { await ask("DELETE", `/${id}`); await forget(id); };
export const addressOf = async (have: Kept) => linkAddress((await signedIn()).shareOrigin, { id: have.linkId, secret: have.secret });

export async function replaceLink(id: string, have: Kept): Promise<Kept> {
  const link = await newLink(have.contentKey, id);
  await ask("POST", `/${id}/link`, { id: link.id, wrappedKey: toBase64url(link.wrappedKey) });
  const next = { contentKey: have.contentKey, linkId: link.id, secret: link.secret };
  await keep(id, next).catch(() => {});
  return next;
}
