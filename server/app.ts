// The server for send.envisecrets.com: signing in, a person's own sends, and the clean-up. It only ever gets locked
// boxes and locked keys.
import { type AuthEnv, person } from "./auth.ts";
import { cleanWithin } from "./cleaner.ts";
import { answer, isId, json, notFound, Problem, withDb } from "./http.ts";
import * as sends from "./sends.ts";
import { finishSignIn, session, type SignInEnv, signOut, startSignIn } from "./sign-in.ts";

export { Cleaner } from "./cleaner.ts";
export type AppEnv = AuthEnv & SignInEnv & { ASSETS: Fetcher; BOXES: R2Bucket; LIMIT: RateLimit; CLEANER: DurableObjectNamespace; DATABASE_URL: string };

async function api(env: AppEnv, ctx: Pick<ExecutionContext, "waitUntil">, request: Request, url: URL): Promise<Response> {
  const me = await person(env, request);
  if (!me) throw new Problem(401, "sign_in");
  if (!(await env.LIMIT.limit({ key: me.id })).success) throw new Problem(429, "slow_down");
  const [, id, action = "", part, verb] = /^\/api\/sends(?:\/([^/]+)(?:\/(\w+)(?:\/([^/]+)\/(\w+))?)?)?$/.exec(url.pathname) ?? [];
  if (id !== undefined && !isId(id)) throw notFound();

  return withDb(env.DATABASE_URL, ctx, async (db, later) => {
    // An upload that never finishes, a new time to end, or a send that was cancelled.
    if (request.method !== "GET") later(() => cleanWithin(env.CLEANER, action === "cancel" ? 1 : 61));
    const at = `${request.method} ${id ? "one" : "all"}${action && `/${action}`}${verb ? `/${verb}` : ""}`;
    switch (at) {
      case "GET all": return sends.list(db, me, url);
      case "POST all": return sends.create(db, me, request);
      case "GET one": return sends.details(db, me, id!);
      case "PATCH one": return sends.change(db, me, id!, request);
      case "DELETE one": return sends.remove(db, env.BOXES, me, id!);
      case "PUT one/payload": return sends.upload(db, env.BOXES, me, id!, request);
      case "POST one/finish": return sends.finish(db, env.BOXES, me, id!);
      case "POST one/link": return sends.replaceLink(db, me, id!, request);
      case "POST one/cancel": return sends.cancel(db, me, id!);
      case "POST one/recipients/unlock": return sends.unlock(db, me, id!, part!);
    }
    throw notFound();
  });
}

async function route(env: AppEnv, ctx: Pick<ExecutionContext, "waitUntil">, request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (/^\/api\/sends(\/|$)/.test(url.pathname)) return api(env, ctx, request, url);
  if (url.pathname === "/session") {
    // Other pages under envisecrets.com could make the browser send this cookie, so only our own page may ask.
    if (request.headers.get("Origin") !== url.origin) throw new Problem(403, "forbidden");
    if (request.method === "POST") return session(env, request);
    if (request.method === "DELETE") return signOut(env, request);
  }
  if (request.method === "GET" || request.method === "HEAD") {
    if (url.pathname === "/sign-in") return startSignIn(env, url);
    if (url.pathname === "/callback") return finishSignIn(env, request, url);
    if (url.pathname === "/health") return withDb(env.DATABASE_URL, ctx, async (db) => (await db.one(`SELECT 1`), json({ ok: true })));
    if (/^\/(new|sends\/[\w-]+)$/.test(url.pathname)) return env.ASSETS.fetch(new Request(new URL("/", url), { headers: { Accept: "text/html" } }));
  }
  throw notFound();
}

export default {
  fetch: (request, env, ctx) => route(env, ctx, request).catch(answer),
} satisfies ExportedHandler<AppEnv>;
