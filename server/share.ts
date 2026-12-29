// The server for share.envisecrets.com. It checks who may open a send, and hands over the locked box. It knows nothing
// about Envi accounts, and can't open anything: the part of the link after the # never gets here.
import { MOST_HANDOVER } from "../shared/handover.ts";
import { BOX, isEmail, tidyEmail } from "../shared/limits.ts";
import { cleanWithin } from "./cleaner.ts";
import type { Db } from "./db.ts";
import { answer, body, isId, isLinkId, json, type Later, notFound, Problem, withDb, wrong } from "./http.ts";
import { codeEmail, lockedEmail, type MailEnv, openedEmail, reportEmail, send } from "./mail.ts";
import { codeHash, emailTag, goodTicket, hashToken, newCode, randomToken, same, saveTicket } from "./secrets.ts";

export type ShareEnv = MailEnv & { ASSETS: Fetcher; BOXES: R2Bucket; LIMIT: RateLimit; CLEANER: DurableObjectNamespace; DATABASE_URL: string; CODE_SECRET: string; VAULT_ORIGIN: string };

const TEN_MINUTES = 600; // for a code, a verified email, and an open
const TRIES = 5; // for one code
const WRONG_CODES = 10; // in total, before an email is locked
const CODES_AN_HOUR = 5;
const HANDOVER_LIFE = 30; // minutes, because someone may have to make a Vault first
const HANDOVERS = 5; // waiting at once, for one link

/** Every request checks all of this again, whatever the clean-up has or hasn't done. */
const LIVE = `l.revoked_at IS NULL AND s.finished_at IS NOT NULL AND s.cancelled_at IS NULL AND s.turned_off_at IS NULL
  AND s.purged_at IS NULL AND s.expires_at > now() AND o.blocked_at IS NULL`;
const FROM = `links l JOIN sends s ON s.id = l.send_id JOIN senders o ON o.id = s.owner_id`;
/** Expired, cancelled, replaced and made-up links all look like this. */
const unavailable = () => new Problem(404, "unavailable");

type Live = { sendId: string; mode: "private" | "open"; kind: string; label: string; sender: string };
async function live(db: Db, link: string): Promise<Live> {
  const found = await db.one<Live>(
    `SELECT s.id AS "sendId", s.mode, s.kind, s.label, o.email AS sender FROM ${FROM} WHERE l.id = $1 AND ${LIVE}`, [link]);
  if (!found) throw unavailable();
  return found;
}

// --- cookies -----------------------------------------------------------------------

// One for each link, so two open links don't push each other out. `__Host-` keeps it on this one address.
const cookieName = (what: "grant" | "view", link: string) => `__Host-${what}-${link}`;
const cookie = (what: "grant" | "view", link: string, token: string, life = TEN_MINUTES) =>
  `${cookieName(what, link)}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${life}`;
async function tokenHash(request: Request, what: "grant" | "view", link: string) {
  const name = `${cookieName(what, link)}=`;
  const token = request.headers.get("Cookie")?.split(/; */).find((c) => c.startsWith(name))?.slice(name.length);
  return token ? hashToken(token) : null;
}

// --- the emailed code --------------------------------------------------------------

/** Wrong codes for one email on one send. Works the same for an email that isn't a recipient. */
const wrongCodes = (db: Db, sendId: string, tag: Buffer, except: string | null = null) =>
  db.one<{ n: number }>(
    `SELECT coalesce(sum(c.attempts - (c.used_at IS NOT NULL)::int), 0)::int AS n
       FROM challenges c LEFT JOIN recipients r ON r.id = c.recipient_id
      WHERE c.send_id = $1 AND c.email_tag = $2 AND c.id IS DISTINCT FROM $3::uuid AND (r.cleared_at IS NULL OR c.created_at > r.cleared_at)`,
    [sendId, tag, except]).then((row) => row!.n);
const locked = () => new Problem(423, "locked");

async function askCode(env: ShareEnv, db: Db, later: Later, link: string, request: Request) {
  const given = await body(request);
  const email = typeof given.email === "string" ? tidyEmail(given.email) : "";
  if (!isEmail(email)) throw wrong("email");
  const { sendId, mode, sender } = await live(db, link);
  if (mode !== "private") throw wrong();
  const tag = await emailTag(env.CODE_SECRET, sendId, email);
  const [id, code] = [crypto.randomUUID(), newCode()];
  const hash = await codeHash(env.CODE_SECRET, id, code);

  const made = await db.together(async () => {
    // Two requests for one email take turns, so neither gets past the limits.
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [tag.toString("hex")]);
    if ((await wrongCodes(db, sendId, tag)) >= WRONG_CODES) throw locked();
    const recent = (await db.one<{ id: string | null; minute: boolean; hour: number }>(
      `SELECT (array_agg(id ORDER BY created_at DESC))[1] AS id, coalesce(max(created_at) > now() - interval '1 minute', false) AS minute, count(*)::int AS hour
         FROM challenges WHERE link_id = $1 AND send_id = $2 AND email_tag = $3 AND created_at > now() - interval '1 hour'`, [link, sendId, tag]))!;
    // Too soon: the last code still counts, and nothing is sent.
    if (recent.minute || recent.hour >= CODES_AN_HOUR) return { id: recent.id!, recipient: null };
    const recipient = await db.one<{ id: string }>(`SELECT id FROM recipients WHERE send_id = $1 AND email = $2`, [sendId, email]);
    await db.exec(`UPDATE challenges SET expires_at = now() WHERE send_id = $1 AND email_tag = $2 AND expires_at > now()`, [sendId, tag]);
    await db.exec(
      `INSERT INTO challenges (id, link_id, send_id, recipient_id, email_tag, code_hash, expires_at) VALUES ($1, $2, $3, $4, $5, $6, now() + $7 * interval '1 second')`,
      [id, link, sendId, recipient?.id ?? null, tag, hash, TEN_MINUTES]);
    return { id, recipient: recipient?.id ?? null };
  });
  // After the reply, so how long an email takes doesn't show whether there was one.
  if (made.recipient) later(async () => {
    await event(db, sendId, "code_requested", made.recipient);
    await send(env, codeEmail(email, code, sender));
  });
  return json({ challenge: made.id }, 202);
}

async function checkCode(env: ShareEnv, db: Db, later: Later, link: string, request: Request) {
  const given = await body(request);
  if (!isId(given.challenge) || typeof given.code !== "string" || !/^\d{6}$/.test(given.code)) throw wrong();
  const { sendId, label, sender } = await live(db, link);
  // Counted before it is compared, so a hundred guesses at the same moment are still a hundred.
  const tried = await db.one<{ code_hash: Buffer; email_tag: Buffer; recipient_id: string | null; attempts: number }>(
    `UPDATE challenges SET attempts = attempts + 1 WHERE id = $1 AND link_id = $2 AND attempts < $3 AND used_at IS NULL AND expires_at > now()
     RETURNING code_hash, email_tag, recipient_id, attempts`, [given.challenge, link, TRIES]);
  if (!tried) throw new Problem(410, "code_over");
  const before = await wrongCodes(db, sendId, tried.email_tag, given.challenge);
  if (before + tried.attempts > WRONG_CODES) throw locked();

  const right = same(await codeHash(env.CODE_SECRET, given.challenge, given.code), tried.code_hash) && tried.recipient_id;
  if (!right) {
    const total = before + tried.attempts;
    // Exactly one request reaches this number, because the database counts them one by one.
    if (total === WRONG_CODES && tried.recipient_id) {
      const who = await db.one<{ email: string }>(`UPDATE recipients SET locked_at = now() WHERE id = $1 RETURNING email`, [tried.recipient_id]);
      later(() => event(db, sendId, "locked", tried.recipient_id));
      later(() => send(env, lockedEmail(env, sender, sendId, label, who!.email)));
    } else if (tried.recipient_id) later(() => event(db, sendId, "code_failed", tried.recipient_id));
    if (total >= WRONG_CODES) throw locked();
    throw new Problem(400, "wrong_code", { left: TRIES - tried.attempts });
  }

  const token = randomToken();
  const hash = await hashToken(token);
  await db.together(async () => {
    // Two right answers at once: the code still works only once.
    if (!(await db.exec(`UPDATE challenges SET used_at = now() WHERE id = $1 AND used_at IS NULL`, [given.challenge]))) throw new Problem(410, "code_over");
    await db.exec(`INSERT INTO grants (token_hash, link_id, recipient_id, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 second')`,
      [hash, link, tried.recipient_id, TEN_MINUTES]);
  });
  return json({}, 200, { "Set-Cookie": cookie("grant", link, token) });
}

// --- opening -----------------------------------------------------------------------

const event = (db: Db, sendId: string, type: string, recipient: string | null) =>
  db.exec(`INSERT INTO events (send_id, recipient_id, type) VALUES ($1, $2, $3)`, [sendId, recipient, type]);

const viewOf = async (db: Db, link: string, hash: Buffer | null) =>
  hash && (await db.one(`SELECT 1 FROM ${FROM} JOIN views v ON v.link_id = l.id WHERE v.token_hash = $1 AND l.id = $2 AND v.expires_at > now() AND ${LIVE}`, [hash, link]));

async function reveal(env: ShareEnv, db: Db, later: Later, link: string, request: Request) {
  const { sendId, mode, label, sender } = await live(db, link);
  const headers = new Headers();
  // Someone whose download stopped halfway tries again without using up another open.
  if (!(await viewOf(db, link, await tokenHash(request, "view", link)))) {
    const grant = mode === "private" ? await tokenHash(request, "grant", link) : null;
    const recipient = grant && (await db.one<{ id: string }>(
      `SELECT recipient_id AS id FROM grants WHERE token_hash = $1 AND link_id = $2 AND expires_at > now()`, [grant, link]));
    if (mode === "private" && !recipient) throw new Problem(401, "verify");

    const token = randomToken();
    const hash = await hashToken(token);
    const counted = await db.together(async () => {
      // Checking and counting is one step. Of two people at once, the second sees the first one's count.
      const row = recipient
        ? await db.one<{ email: string; opens: number }>(
            `UPDATE recipients r SET opens = r.opens + 1 FROM ${FROM}
              WHERE r.id = $1 AND l.id = $2 AND r.send_id = s.id AND r.locked_at IS NULL AND r.opens < s.max_opens AND ${LIVE} RETURNING r.email, r.opens`, [recipient.id, link])
        : await db.one<{ email: null; opens: number }>(
            `UPDATE sends s SET opens = s.opens + 1 FROM links l, senders o
              WHERE l.id = $1 AND l.send_id = s.id AND o.id = s.owner_id AND s.mode = 'open' AND (s.max_opens IS NULL OR s.opens < s.max_opens) AND ${LIVE}
              RETURNING NULL AS email, s.opens`, [link]);
      if (!row) throw recipient ? new Problem(403, "used_up") : unavailable();
      await db.exec(
        `INSERT INTO views (token_hash, link_id, recipient_id, expires_at)
         SELECT $1, $2, $3, least(now() + $4 * interval '1 second', s.expires_at) FROM sends s WHERE s.id = $5`, [hash, link, recipient?.id ?? null, TEN_MINUTES, sendId]);
      await event(db, sendId, "opened", recipient?.id ?? null);
      return row;
    });
    // An open link can be opened by many people. The sender hears about the first.
    if (recipient || counted.opens === 1) later(() => send(env, openedEmail(env, sender, sendId, label, counted.email)));
    // This may have been the last open. Then the box can go once the ten minutes to download it are over.
    later(() => cleanWithin(env.CLEANER, TEN_MINUTES / 60 + 1));
    headers.set("Set-Cookie", cookie("view", link, token));
  }
  const box = await db.one<{ kind: string; size: string; wrapped_key: Buffer; meta: Buffer }>(
    `SELECT s.kind, s.size_bytes AS size, l.wrapped_key, s.meta FROM ${FROM} WHERE l.id = $1 AND ${LIVE}`, [link]);
  if (!box) throw unavailable();
  return json({ sendId, kind: box.kind, size: Number(box.size), wrappedKey: box.wrapped_key.toString("base64url"), meta: box.meta.toString("base64url"),
    // Someone may read for a while before they decide to keep it.
    vault: env.VAULT_ORIGIN, ticket: await saveTicket(env.CODE_SECRET, link, Math.floor(Date.now() / 1000) + 12 * 3600) }, 200, headers);
}

async function payload(env: ShareEnv, db: Db, link: string, request: Request) {
  const { sendId } = await live(db, link);
  if (!(await viewOf(db, link, await tokenHash(request, "view", link)))) throw new Problem(401, "reveal");
  const box = await env.BOXES.get(sendId);
  if (!box) throw unavailable();
  return new Response(box.body, {
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(box.size), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "attachment" },
  });
}

// --- saving to Vault ---------------------------------------------------------------

/** Keeps a locked copy for a moment, for the Vault of someone who has opened this link. */
async function handOver(env: ShareEnv, db: Db, later: Later, link: string, request: Request) {
  const given = await body(request);
  if (!(await goodTicket(env.CODE_SECRET, link, given.ticket))) throw new Problem(403, "forbidden");
  if (!isLinkId(given.id) || typeof given.box !== "string" || !/^[\w-]+$/.test(given.box)) throw wrong();
  const box = Buffer.from(given.box, "base64url");
  if (box.length <= BOX || box.length > MOST_HANDOVER + BOX) throw wrong();
  const saved = await db.exec(
    `INSERT INTO handovers (id, link_id, box, expires_at) SELECT $1, l.id, $3, now() + $4 * interval '1 minute' FROM links l
      WHERE l.id = $2 AND (SELECT count(*) FROM handovers h WHERE h.link_id = l.id AND h.expires_at > now()) < $5 ON CONFLICT DO NOTHING`,
    [given.id, link, box, HANDOVER_LIFE, HANDOVERS]);
  if (!saved) throw new Problem(429, "slow_down");
  later(() => cleanWithin(env.CLEANER, HANDOVER_LIFE + 1));
  return json({}, 201);
}

/** Vault's server asks for it. The id is 128 random bits, and the answer is locked, so it needs no other proof. */
async function collect(db: Db, id: string) {
  const found = await db.one<{ box: Buffer; good: boolean }>(`DELETE FROM handovers WHERE id = $1 RETURNING box, expires_at > now() AS good`, [id]);
  if (!found?.good) throw new Problem(404, "gone");
  return json({ box: found.box.toString("base64url") });
}

async function report(env: ShareEnv, db: Db, later: Later, link: string, request: Request) {
  const { reason } = await body(request);
  if (typeof reason !== "string" || reason.length > 500) throw wrong();
  const saved = await db.exec(
    `INSERT INTO reports (send_id, link_id, owner_id, reason) SELECT s.id, l.id, s.owner_id, $2 FROM links l JOIN sends s ON s.id = l.send_id WHERE l.id = $1`, [link, reason.trim()]);
  if (saved && env.REPORTS_TO) later(() => send(env, reportEmail(env.REPORTS_TO!, link, reason.trim())));
  return json({}, 202);
}

// --- routes ------------------------------------------------------------------------

async function route(env: ShareEnv, ctx: Pick<ExecutionContext, "waitUntil">, request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/") return Response.redirect(env.SEND_ORIGIN, 302);
  const page = /^\/s\/([\w-]+)$/.exec(url.pathname);
  if (page && (request.method === "GET" || request.method === "HEAD")) return env.ASSETS.fetch(new Request(new URL("/link", url), { headers: { Accept: "text/html" } }));

  const handover = /^\/api\/handovers\/([\w-]{22})$/.exec(url.pathname)?.[1];
  if (handover && request.method === "POST") return withDb(env.DATABASE_URL, ctx, (db) => collect(db, handover));

  const [, link, action = ""] = /^\/api\/s\/([^/]+)(?:\/(\w+))?$/.exec(url.pathname) ?? [];
  if (!link) throw notFound();
  if (request.method === "POST") {
    // Another website could make this browser send a request with its cookies.
    if (request.headers.get("Origin") !== env.SHARE_ORIGIN) throw new Problem(403, "forbidden");
    const from = request.headers.get("CF-Connecting-IP") ?? "local";
    if (!(await env.LIMIT.limit({ key: from })).success) throw new Problem(429, "slow_down");
  }
  if (!isLinkId(link)) throw unavailable();
  return withDb(env.DATABASE_URL, ctx, async (db, later) => {
    switch (`${request.method} ${action}`) {
      case "GET ": return json({ mode: (await live(db, link)).mode });
      case "POST code": return askCode(env, db, later, link, request);
      case "POST verify": return checkCode(env, db, later, link, request);
      case "POST reveal": return reveal(env, db, later, link, request);
      case "GET payload": return payload(env, db, link, request);
      case "POST handover": return handOver(env, db, later, link, request);
      case "POST report": return report(env, db, later, link, request);
    }
    throw notFound();
  });
}

export default {
  fetch: (request, env, ctx) => route(env, ctx, request).catch(answer),
} satisfies ExportedHandler<ShareEnv>;
