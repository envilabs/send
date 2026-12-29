// What both servers share: replies, problems, reading a body, and work that goes on after the reply.
import { connect, type Db } from "./db.ts";

export class Problem extends Error {
  constructor(readonly status: number, readonly code: string, readonly more: object = {}) {
    super(code);
  }
}
export const wrong = (code = "bad_request") => new Problem(400, code);
export const notFound = () => new Problem(404, "not_found");

export const json = (body: unknown, status = 200, headers: HeadersInit = {}) => {
  const all = new Headers(headers);
  all.set("Cache-Control", "no-store");
  all.set("X-Content-Type-Options", "nosniff");
  return Response.json(body, { status, headers: all });
};

const LONGEST = 64 * 1024;
export async function body(request: Request): Promise<Record<string, unknown>> {
  // Counted while reading, because the length a caller claims can be missing or wrong.
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > LONGEST) throw new Problem(413, "too_large");
    parts.push(part);
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(Buffer.concat(parts)));
  } catch {
    throw wrong();
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw wrong();
  return value as Record<string, unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
export const isLinkId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{22}$/.test(value);

/** Things to do once the reply is on its way. */
export type Later = (work: () => Promise<unknown>) => void;

/** Gives work a database, and closes it once everything is done. */
export async function withDb(address: string, ctx: Pick<ExecutionContext, "waitUntil">, work: (db: Db, later: Later) => Promise<Response>): Promise<Response> {
  const db = await connect(address);
  const rest: (() => Promise<unknown>)[] = [];
  try {
    return await work(db, (job) => rest.push(job));
  } finally {
    ctx.waitUntil((async () => {
      for (const job of rest) await job().catch((e) => console.error("after the reply:", e instanceof Error ? e.message : "unknown problem"));
      await db.end().catch(() => {});
    })());
  }
}

export function answer(e: unknown): Response {
  if (e instanceof Problem) return json({ code: e.code, ...e.more }, e.status);
  // Never the request itself: it can carry a code, a cookie or a sign-in.
  console.error(e instanceof Error ? e.message : "unknown problem");
  return json({ code: "problem" }, 500);
}
