// Both servers, with a real Postgres of their own. R2, Envi Auth and the mail provider are stand-ins.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPostgres } from "../../scripts/postgres.ts";
import appServer, { type AppEnv } from "../../server/app.ts";
import { Cleaner } from "../../server/cleaner.ts";
import { connect, type Db } from "../../server/db.ts";
import { cleanUp } from "../../server/sends.ts";
import shareServer, { type ShareEnv } from "../../server/share.ts";
import { type Content, fromBase64url, lock, newLink, newSendId, openContent, openKey, openMeta, toBase64url } from "../../shared/crypto.ts";
import { decrypt } from "@envilabs/crypto";
import { lockForVault, vaultItem } from "../../shared/handover.ts";
import { MOST_FILE, SENDS_A_DAY } from "../../shared/limits.ts";

const SEND = "https://send.example", SHARE = "https://share.example", AUTH = "https://auth.example";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (name: string, more = {}) => {
  const text = `${part({ alg: "ES256", typ: "at+jwt", kid: "k" })}.${part({ iss: AUTH, aud: "send", sub: name, email: `${name}@maple.example`, exp: Date.now() / 1000 + 600, ...more })}`;
  return `${text}.${sign("sha256", Buffer.from(text), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
};

const folder = mkdtempSync(join(tmpdir(), "envi-send-"));
let postgres: Awaited<ReturnType<typeof startPostgres>>, db: Db;
const boxes = new Map<string, Uint8Array>();
const mails: { to: string[]; subject: string; text: string; html: string }[] = [];
const seen: string[] = []; // everything the servers and their logs were given
let waiting: Promise<unknown>[] = [];
const realFetch = globalThis.fetch, realLog = { log: console.log, error: console.error };

const bucket = {
  put: async (key: string, value: ReadableStream) => void boxes.set(key, new Uint8Array(await new Response(value).arrayBuffer())),
  head: async (key: string) => (boxes.has(key) ? { size: boxes.get(key)!.length } : null),
  get: async (key: string) => (boxes.has(key) ? { size: boxes.get(key)!.length, body: new Response(boxes.get(key) as Uint8Array<ArrayBuffer>).body } : null),
  delete: async (key: string | string[]) => void [key].flat().forEach((k) => boxes.delete(k)),
} as unknown as R2Bucket;
let env: AppEnv & ShareEnv;
let alarm: number | null = null;
const storage = { getAlarm: async () => alarm, setAlarm: async (at: number) => { alarm = at; }, deleteAlarm: async () => { alarm = null; } } as unknown as DurableObjectStorage;
const ctx = { waitUntil: (p: Promise<unknown>) => void waiting.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const settled = async () => { while (waiting.length) await Promise.all(waiting.splice(0)); };

beforeAll(async () => {
  postgres = await startPostgres(join(folder, "db"), 5497);
  db = await connect(postgres.address);
  const assets = { fetch: async (r: Request) => new Response(new URL(r.url).pathname) } as unknown as Fetcher;
  env = {
    ASSETS: assets, BOXES: bucket, LIMIT: { limit: async () => ({ success: true }) } as RateLimit, DATABASE_URL: postgres.address, CODE_SECRET: "c".repeat(43), VAULT_ORIGIN: "https://vault.example",
    CLEANER: { idFromName: () => "one", get: () => ({ fetch: (to: string) => new Cleaner({ storage }, env).fetch(new Request(to)) }) } as unknown as DurableObjectNamespace,
    AUTH_URL: AUTH, AUTH_API_URL: AUTH, SEND_ORIGIN: SEND, SHARE_ORIGIN: SHARE, MAIL_FROM: "Envi <send@example>", RESEND_API_KEY: "test", REPORTS_TO: "abuse@example.com",
  };
  globalThis.fetch = (async (to: string | URL | Request, init?: RequestInit) => {
    if (String(to) === `${AUTH}/keys`) return Response.json({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "k" }] });
    if (String(to) === "https://api.resend.com/emails") return mails.push(JSON.parse(init!.body as string)), Response.json({});
    throw new Error(`nothing should ask ${to}`);
  }) as typeof fetch;
  for (const name of ["log", "error"] as const) console[name] = (...all: unknown[]) => void seen.push(all.join(" "));
}, 60_000);
afterAll(async () => {
  Object.assign(console, realLog);
  globalThis.fetch = realFetch;
  await settled();
  await db?.end();
  postgres?.stop();
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(async () => {
  await settled();
  alarm = null;
  mails.length = seen.length = 0;
  await db.exec("TRUNCATE senders, reports CASCADE");
});

type Reply = { status: number; body: any; response: Response };
const read = async (response: Response): Promise<Reply> => ({ status: response.status, body: await response.clone().json().catch(() => null), response });
const call = async (server: typeof appServer | typeof shareServer, request: Request) => {
  seen.push(request.url, JSON.stringify([...request.headers]), request.body ? await request.clone().text() : "");
  return read(await server.fetch!(request as any, env, ctx));
};
const app = (who: string, method: string, path: string, body?: unknown) =>
  call(appServer, new Request(SEND + path, { method, headers: { Authorization: `Bearer ${token(who)}` }, body: body === undefined ? undefined : JSON.stringify(body) }));

/** A recipient's browser, with its cookies. */
function browser() {
  const jar = new Map<string, string>();
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const reply = await call(shareServer, new Request(`${SHARE}/api/s/${path}`, {
      method, headers: { ...(method === "POST" ? { Origin: SHARE } : {}), Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
    }));
    for (const line of reply.response.headers.getSetCookie()) {
      expect(line).toMatch(/^__Host-(grant|view)-[\w-]{22}=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/);
      jar.set(line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1, line.indexOf(";")));
    }
    return reply;
  };
}

const TEXT: Content = { kind: "text", text: "the maple tree secret <b>hello</b>" };
type Options = { content?: Content; mode?: "private" | "open"; to?: string[]; maxOpens?: number | null; seconds?: number; who?: string; more?: object };
async function make({ content = TEXT, mode = "private", to = ["ben@birch.example"], maxOpens = 1, seconds = 86_400, who = "ada", more = {} }: Options = {}) {
  const id = newSendId();
  const locked = await lock(id, content);
  const link = await newLink(locked.contentKey, id);
  const made = await app(who, "POST", "/api/sends", {
    id, label: "For Ben", kind: content.kind, mode, size: locked.payload.length, meta: toBase64url(locked.meta), maxOpens, seconds,
    recipients: mode === "private" ? to : [], link: { id: link.id, wrappedKey: toBase64url(link.wrappedKey) }, ...more,
  });
  return { id, link, contentKey: locked.contentKey, payload: locked.payload, made };
}
const put = (who: string, id: string, box: Uint8Array, length = box.length) =>
  call(appServer, new Request(`${SEND}/api/sends/${id}/payload`, { method: "PUT", headers: { Authorization: `Bearer ${token(who)}`, "Content-Length": String(length) }, body: box as Uint8Array<ArrayBuffer> }));
async function sent(options: Options = {}) {
  const send = await make(options);
  expect(send.made.status).toBe(201);
  expect((await put(options.who ?? "ada", send.id, send.payload)).status).toBe(200);
  expect((await app(options.who ?? "ada", "POST", `/api/sends/${send.id}/finish`)).status).toBe(200);
  return send;
}
const codeIn = () => /^\d{6}$/m.exec(mails.filter((m) => m.subject === "Your Envi Send code").at(-1)!.text)![0];
const other = (code: string, by = 1) => String((Number(code) + by) % 1_000_000).padStart(6, "0");
async function verified(link: string, email = "ben@birch.example") {
  const page = browser();
  const { status, body } = await page("POST", `${link}/code`, { email });
  expect(status).toBe(202);
  await settled();
  expect((await page("POST", `${link}/verify`, { challenge: body.challenge, code: codeIn() })).status).toBe(200);
  return page;
}
const later = (seconds: number) => db.exec(`UPDATE challenges SET created_at = created_at - $1 * interval '1 second'`, [seconds]);

test("every kind goes all the way, and nothing secret is seen on the way", async () => {
  const file = crypto.getRandomValues(new Uint8Array(65_536));
  const large = new Uint8Array(MOST_FILE);
  large.set(file, 1000);
  const contents: Content[] = [TEXT, { kind: "login", login: { website: "https://birch.example", username: "ben", password: "correct-horse-9", notes: "" } },
    { kind: "env", text: "TOKEN=quiet-river" }, { kind: "file", bytes: large, name: "plan-of-the-house.pdf", type: "application/pdf" }];
  for (const content of contents) {
    const { id, link, contentKey } = await sent({ content });
    const page = await verified(link.id);
    const box = (await page("POST", `${link.id}/reveal`, {})).body;
    expect(box).toMatchObject({ sendId: id, kind: content.kind });
    const locked = await page("GET", `${link.id}/payload`);
    expect(locked.response.headers.get("Content-Type")).toBe("application/octet-stream");
    const key = await openKey(link.secret, id, link.id, fromBase64url(box.wrappedKey));
    const meta = await openMeta(key, id, fromBase64url(box.meta));
    expect(await openContent(key, id, box.kind, new Uint8Array(await locked.response.arrayBuffer()), meta)).toEqual(content);
    await settled();
    const all = seen.join("\n") + JSON.stringify(mails);
    for (const secret of ["maple tree", "correct-horse-9", "quiet-river", "plan-of-the-house", toBase64url(contentKey), toBase64url(link.secret), Buffer.from(contentKey).toString("hex")]) expect(all.includes(secret)).toBe(false);
    // Nor is the link in any email.
    expect(JSON.stringify(mails)).not.toContain(link.id);
  }
}, 30_000);

test("looking at a link counts nothing", async () => {
  const { id, link } = await sent();
  for (let i = 0; i < 50; i++) expect((await browser()("GET", link.id)).body).toEqual({ mode: "private" });
  expect((await app("ada", "GET", `/api/sends/${id}`)).body).toMatchObject({ opens: 0, status: "waiting" });
});

test("twenty people at once still make one open", async () => {
  const { id, link } = await sent();
  const pages = [];
  for (let i = 0; i < 20; i++) {
    pages.push(await verified(link.id));
    await later(900); // five codes an hour are allowed
  }
  const replies = await Promise.all(pages.map((page) => page("POST", `${link.id}/reveal`, {})));
  expect(replies.map((r) => r.status).sort()).toEqual([200, ...Array(19).fill(403)]);
  expect(replies.find((r) => r.status === 403)!.body).toEqual({ code: "used_up" });
  expect((await app("ada", "GET", `/api/sends/${id}`)).body).toMatchObject({ opens: 1, status: "opened", recipients: [{ opens: 1 }] });

  // The same with an open link that has a limit.
  const open = await sent({ mode: "open", maxOpens: 3 });
  const all = await Promise.all(Array.from({ length: 20 }, () => browser()("POST", `${open.link.id}/reveal`, {})));
  expect(all.filter((r) => r.status === 200)).toHaveLength(3);
  await settled();
  expect(mails.filter((m) => m.subject === "Opened: For Ben" && m.text.includes("Someone with the link"))).toHaveLength(1);
}, 30_000);

test("trying a download again doesn't use up an open", async () => {
  const { id, link } = await sent();
  const page = await verified(link.id);
  for (let i = 0; i < 3; i++) {
    expect((await page("POST", `${link.id}/reveal`, {})).status).toBe(200);
    expect((await page("GET", `${link.id}/payload`)).status).toBe(200);
  }
  expect((await app("ada", "GET", `/api/sends/${id}`)).body.opens).toBe(1);
  await settled();
  expect(mails.filter((m) => m.subject === "Opened: For Ben")).toHaveLength(1);
});

test("an email that isn't a recipient looks the same all the way", async () => {
  const { link } = await sent();
  const walk = async (email: string) => {
    const page = browser();
    const told: unknown[] = [];
    const note = (r: Reply) => told.push([r.status, Object.keys(r.body), r.body.code, r.body.left, [...r.response.headers.keys()]]);
    let first = await page("POST", `${link.id}/code`, { email });
    note(first);
    const again = await page("POST", `${link.id}/code`, { email }); // too soon
    note(again);
    expect(again.body.challenge).toBe(first.body.challenge);
    for (let round = 0; round < 3; round++) {
      await settled();
      for (let i = 0; i < 6; i++) note(await page("POST", `${link.id}/verify`, { challenge: first.body.challenge, code: email.startsWith("ben") ? other(codeIn(), i + 1) : "123456" }));
      await later(61);
      first = await page("POST", `${link.id}/code`, { email });
      note(first);
    }
    return told;
  };
  const listed = await walk(" Ben@Birch.example ");
  await settled();
  const mailsForBen = mails.length;
  expect(await walk("eve@oak.example")).toEqual(listed);
  await settled();
  // Two codes and one notice to the sender, and nothing for the other one.
  expect(mailsForBen).toBe(3);
  expect(mails).toHaveLength(3);
  expect(JSON.stringify(listed)).toContain("locked");
});

test("wrong codes at the same moment get five tries and no more", async () => {
  const { link } = await sent();
  const page = browser();
  const { challenge } = (await page("POST", `${link.id}/code`, { email: "ben@birch.example" })).body;
  await settled();
  const code = codeIn();
  const replies = await Promise.all(Array.from({ length: 30 }, (_, i) => page("POST", `${link.id}/verify`, { challenge, code: other(code, i + 1) })));
  expect(replies.filter((r) => r.body.code === "wrong_code")).toHaveLength(5);
  expect(replies.filter((r) => r.body.code === "code_over")).toHaveLength(25);
  // The right one is too late as well.
  expect((await page("POST", `${link.id}/verify`, { challenge, code })).status).toBe(410);
});

test("ten wrong codes lock a recipient until the sender unlocks them", async () => {
  const { id, link } = await sent({ to: ["ben@birch.example", "cleo@birch.example"] });
  const page = browser();
  let last: Reply | undefined;
  for (let round = 0; round < 2; round++) {
    const { challenge } = (await page("POST", `${link.id}/code`, { email: "ben@birch.example" })).body;
    await settled();
    const code = codeIn();
    for (let i = 1; i <= 5; i++) last = await page("POST", `${link.id}/verify`, { challenge, code: other(code, i) });
    await later(61);
  }
  expect(last!.status).toBe(423);
  await settled();
  expect(mails.filter((m) => m.subject === "Locked: For Ben")).toMatchObject([{ to: ["ada@maple.example"] }]);
  expect((await page("POST", `${link.id}/code`, { email: "ben@birch.example" })).status).toBe(423);
  await verified(link.id, "cleo@birch.example");

  const shown = (await app("ada", "GET", `/api/sends/${id}`)).body;
  expect(shown.status).toBe("locked");
  const ben = shown.recipients.find((r: any) => r.locked);
  expect((await app("eve", "POST", `/api/sends/${id}/recipients/${ben.id}/unlock`)).status).toBe(404);
  expect((await app("ada", "POST", `/api/sends/${id}/recipients/${ben.id}/unlock`)).status).toBe(200);
  await verified(link.id);
});

test("a code works once, for its own link, for ten minutes", async () => {
  const [one, two] = [await sent(), await sent()];
  const page = browser();
  const { challenge } = (await page("POST", `${one.link.id}/code`, { email: "ben@birch.example" })).body;
  await settled();
  const code = codeIn();
  expect((await page("POST", `${two.link.id}/verify`, { challenge, code })).status).toBe(410);
  const both = await Promise.all([1, 2].map(() => page("POST", `${one.link.id}/verify`, { challenge, code })));
  expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
  // The pass for one link is nothing on another.
  expect((await page("POST", `${two.link.id}/reveal`, {})).status).toBe(401);
  await later(61);
  const next = (await page("POST", `${one.link.id}/code`, { email: "ben@birch.example" })).body.challenge;
  await settled();
  await db.exec(`UPDATE challenges SET expires_at = now() - interval '1 second'`);
  expect((await page("POST", `${one.link.id}/verify`, { challenge: next, code: codeIn() })).status).toBe(410);
});

test("the box needs a counted open", async () => {
  const { link } = await sent();
  expect((await browser()("GET", `${link.id}/payload`)).status).toBe(401);
  const page = await verified(link.id);
  expect((await page("GET", `${link.id}/payload`)).status).toBe(401);
  await page("POST", `${link.id}/reveal`, {});
  await db.exec(`UPDATE views SET expires_at = now() - interval '1 second'`);
  expect((await page("GET", `${link.id}/payload`)).status).toBe(401);
});

test("a send that is over is closed at once, for everyone, everywhere", async () => {
  const unavailable = [404, { code: "unavailable" }];
  const ends: Record<string, (id: string, link: string) => Promise<unknown>> = {
    replaced: async (id) => { const { contentKey } = all.get(id)!; const next = await newLink(contentKey, id); expect((await app("ada", "POST", `/api/sends/${id}/link`, { id: next.id, wrappedKey: toBase64url(next.wrappedKey) })).status).toBe(200); expect((await browser()("GET", next.id)).status).toBe(200); },
    cancelled: (id) => app("ada", "POST", `/api/sends/${id}/cancel`),
    expired: (id) => db.exec(`UPDATE sends SET expires_at = now() WHERE id = $1`, [id]),
    deleted: (id) => app("ada", "DELETE", `/api/sends/${id}`),
    "turned off": (id) => db.exec(`UPDATE sends SET turned_off_at = now() WHERE id = $1`, [id]),
    blocked: () => db.exec(`UPDATE senders SET blocked_at = now()`),
  };
  const all = new Map<string, Awaited<ReturnType<typeof sent>>>();
  const never = await browser()("GET", "a".repeat(22));
  expect([never.status, never.body]).toEqual(unavailable);
  for (const [, end] of Object.entries(ends)) {
    await db.exec(`UPDATE senders SET blocked_at = NULL`);
    const send = await sent({ maxOpens: 5 });
    all.set(send.id, send);
    const [ready, opened] = [await verified(send.link.id), null];
    await later(61);
    const viewer = await verified(send.link.id);
    expect((await viewer("POST", `${send.link.id}/reveal`, {})).status).toBe(200);
    await end(send.id, send.link.id);
    for (const [page, method, path, body] of [[browser(), "GET", "", undefined], [browser(), "POST", "/code", { email: "ben@birch.example" }], [ready, "POST", "/reveal", {}], [viewer, "POST", "/reveal", {}], [viewer, "GET", "/payload", undefined]] as const) {
      const reply = await page(method, send.link.id + path, body);
      expect([reply.status, reply.body]).toEqual(unavailable);
    }
    void opened;
  }
});

test("a login or .env never goes to anyone with the link", async () => {
  for (const content of [{ kind: "login", login: { website: "", username: "", password: "x", notes: "" } }, { kind: "env", text: "A=1" }] as Content[]) {
    const { made } = await make({ content, mode: "open", maxOpens: null });
    expect([made.status, made.body]).toEqual([400, { code: "private_only" }]);
  }
});

test("nobody sees or changes someone else's send", async () => {
  const { id, contentKey } = await sent();
  const next = await newLink(contentKey, id);
  for (const [method, path, body] of [["GET", ""], ["PATCH", "", { label: "mine" }], ["DELETE", ""], ["POST", "/cancel"], ["POST", "/finish"], ["POST", "/link", { id: next.id, wrappedKey: toBase64url(next.wrappedKey) }]] as [string, string, object?][])
    expect((await app("eve", method, `/api/sends/${id}${path}`, body)).status).toBe(404);
  expect((await put("eve", id, new Uint8Array(10))).status).toBe(404);
  expect((await app("eve", "GET", "/api/sends")).body).toEqual({ sends: [], more: false });
  expect((await app("ada", "GET", `/api/sends/${id}`)).body).toMatchObject({ label: "For Ben", running: true });
  for (const bad of ["", "Bearer x.y.z", `Bearer ${token("ada", { aud: "vault" })}`, `Bearer ${token("ada", { exp: 1 })}`, `Bearer ${token("ada").slice(0, -4)}AAAA`])
    expect((await call(appServer, new Request(`${SEND}/api/sends`, { headers: { Authorization: bad } }))).status).toBe(401);
});

test("each address only answers its own requests", async () => {
  const { link } = await sent();
  for (const path of [`/s/${link.id}`, `/api/s/${link.id}`]) expect((await call(appServer, new Request(SEND + path))).status).toBe(404);
  for (const path of ["/api/sends", "/session", "/sign-in", "/new"]) expect((await call(shareServer, new Request(SHARE + path))).status).toBe(404);
  // A request that another website makes with this browser's cookies.
  const page = await verified(link.id);
  for (const from of ["https://evil.example", SEND, "null"]) expect((await page("POST", `${link.id}/reveal`, {}, { Origin: from })).status).toBe(403);
  expect((await call(appServer, new Request(`${SEND}/session`, { method: "POST", headers: { Origin: SHARE } }))).status).toBe(403);
});

test("bad input is refused", async () => {
  for (const more of [{ id: "x" }, { kind: "video" }, { mode: "room" }, { size: 0 }, { size: 1e9 }, { size: 1.5 }, { seconds: 60 }, { seconds: 31 * 86_400 }, { maxOpens: 11 }, { maxOpens: null }, { maxOpens: 0 }, { label: " " }, { label: "a".repeat(101) },
    { recipients: [] }, { recipients: ["nope"] }, { recipients: [7] }, { recipients: Array.from({ length: 21 }, (_, i) => `p${i}@x.co`) }, { meta: "" }, { meta: "a".repeat(9000) }, { link: null }, { link: { id: "short", wrappedKey: "a" } }])
    expect((await make({ more })).made.status).toBe(400);
  const { id, payload, link } = await make();
  expect((await put("ada", id, payload.slice(1))).status).toBe(400);
  expect((await app("ada", "POST", `/api/sends/${id}/finish`)).body).toEqual({ code: "not_uploaded" });
  // Not finished yet, so the link doesn't work and nothing is listed.
  expect((await browser()("GET", link.id)).status).toBe(404);
  expect((await app("ada", "GET", "/api/sends")).body.sends).toEqual([]);
  // An id can't be taken over, and a finished box can't be swapped.
  const done = await sent();
  expect((await make({ who: "eve", more: { id: done.id } })).made.status).toBe(409);
  expect((await put("ada", done.id, done.payload)).status).toBe(404);
});

test("limits hold when requests come together, and deleting doesn't reset them", async () => {
  const replies = await Promise.all(Array.from({ length: SENDS_A_DAY + 5 }, () => make()));
  expect(replies.filter((r) => r.made.status === 201)).toHaveLength(SENDS_A_DAY);
  expect(replies.find((r) => r.made.status !== 201)!.made.body).toEqual({ code: "daily_limit" });
  const first = replies.find((r) => r.made.status === 201)!;
  await app("ada", "DELETE", `/api/sends/${first.id}`);
  expect((await make()).made.status).toBe(429);
  await db.exec(`UPDATE senders SET day = day - 1`);
  expect((await make()).made.status).toBe(201);
  await db.exec(`UPDATE sends SET size_bytes = 500 * 1024 * 1024 WHERE id = $1`, [replies.filter((r) => r.made.status === 201)[1]!.id]);
  expect((await make()).made.body).toEqual({ code: "storage_full" });
  await db.exec(`UPDATE senders SET blocked_at = now()`);
  expect((await make()).made.body).toEqual({ code: "blocked" });
}, 30_000);

test("the list, new names and new expiry", async () => {
  for (let i = 0; i < 3; i++) await sent();
  const extra = 52;
  await db.exec(`INSERT INTO sends (id, owner_id, label, kind, mode, size_bytes, meta, max_opens, expires_at, finished_at) SELECT gen_random_uuid(), 'ada', 'n' || g, 'text', 'open', 1, '', NULL, now() + interval '1 day', now() FROM generate_series(1, $1::int) g`, [extra]);
  const first = (await app("ada", "GET", "/api/sends")).body;
  expect([first.sends.length, first.more]).toEqual([50, true]);
  const second = (await app("ada", "GET", `/api/sends?before=${first.sends.at(-1).id}`)).body;
  expect([second.sends.length, second.more]).toEqual([5, false]);
  expect(new Set([...first.sends, ...second.sends].map((s) => s.id)).size).toBe(55);

  const { id } = await sent();
  expect((await app("ada", "PATCH", `/api/sends/${id}`, { label: "New", seconds: 7200 })).status).toBe(200);
  const shown = (await app("ada", "GET", `/api/sends/${id}`)).body;
  expect(shown.label).toBe("New");
  expect(Math.round((Date.parse(shown.expiresAt) - Date.now()) / 60_000)).toBe(120);
  await db.exec(`UPDATE sends SET expires_at = now() WHERE id = $1`, [id]);
  expect((await app("ada", "PATCH", `/api/sends/${id}`, { seconds: 7200 })).body).toEqual({ code: "over" });
});

test("a new link only while someone can still open it", async () => {
  const { id, link, contentKey } = await sent({ to: ["ben@birch.example", "cleo@birch.example"] });
  const replace = async () => { const next = await newLink(contentKey, id); return { next, reply: await app("ada", "POST", `/api/sends/${id}/link`, { id: next.id, wrappedKey: toBase64url(next.wrappedKey) }) }; };
  await (await verified(link.id))("POST", `${link.id}/reveal`, {});
  const { next, reply } = await replace();
  expect(reply.status).toBe(200);
  await (await verified(next.id, "cleo@birch.example"))("POST", `${next.id}/reveal`, {});
  expect((await app("ada", "GET", `/api/sends/${id}`)).body.canReplace).toBe(false);
  expect((await replace()).reply.body).toEqual({ code: "over" });
});

test("the clean-up deletes what is over and nothing else", async () => {
  const kept = await sent();
  const watched = await sent(); // opened by everyone, but one of them may still be downloading
  await (await verified(watched.link.id))("POST", `${watched.link.id}/reveal`, {});
  const [expired, cancelled, started] = [await sent(), await sent(), await make()];
  await put("ada", started.id, started.payload);
  await db.exec(`UPDATE sends SET expires_at = now() WHERE id = $1`, [expired.id]);
  await app("ada", "POST", `/api/sends/${cancelled.id}/cancel`);
  await db.exec(`UPDATE sends SET created_at = now() - interval '2 hours' WHERE id = $1`, [started.id]);
  await settled();
  expect(await cleanUp(db, bucket)).toEqual({ boxes: 3, records: 0 });
  expect([kept, watched, expired, cancelled, started].map((s) => boxes.has(s.id))).toEqual([true, true, false, false, false]);
  await db.exec(`UPDATE views SET expires_at = now()`);
  expect(await cleanUp(db, bucket)).toEqual({ boxes: 1, records: 0 });
  // What happened can still be read, for 30 days.
  const list = (await app("ada", "GET", "/api/sends")).body.sends;
  expect(list.map((s: any) => s.status).sort()).toEqual(["cancelled", "expired", "opened", "waiting"]);
  await db.exec(`UPDATE sends SET expires_at = now() - interval '31 days' WHERE purged_at IS NOT NULL`);
  expect(await cleanUp(db, bucket)).toEqual({ boxes: 0, records: 3 });
  expect(boxes.has(kept.id)).toBe(true);
});

test("the clean-up wakes itself when something is due", async () => {
  const minutes = () => Math.round((alarm! - Date.now()) / 60_000);
  const cleaner = new Cleaner({ storage }, env);
  const { id, link } = await sent({ seconds: 3 * 3600 });
  await settled();
  expect(minutes()).toBe(61); // for an upload that never finishes
  await cleaner.alarm();
  expect(minutes()).toBe(180);
  await (await verified(link.id))("POST", `${link.id}/reveal`, {});
  await settled();
  expect(minutes()).toBe(11);
  await cleaner.alarm();
  expect([boxes.has(id), minutes()]).toEqual([true, 10]); // still being downloaded, perhaps
  await db.exec(`UPDATE views SET expires_at = now() - interval '1 second'`);
  await cleaner.alarm();
  expect([boxes.has(id), minutes()]).toEqual([false, 24 * 60]); // only the record is left
  const other = await sent();
  await app("ada", "POST", `/api/sends/${other.id}/cancel`);
  await settled();
  expect(minutes()).toBe(1);
  // A database that is away for a moment doesn't stop it for good.
  await expect(new Cleaner({ storage }, { ...env, DATABASE_URL: "postgres://send@127.0.0.1:1/none" }).alarm()).rejects.toThrow();
  expect(minutes()).toBe(15);
  await db.exec(`DELETE FROM sends`);
  await cleaner.alarm();
  expect(alarm).toBeNull();
});

test("saving to Vault: a locked copy, once, for someone who opened it", async () => {
  const content: Content = { kind: "login", login: { website: "https://birch.example/login", username: "ben", password: "quiet river 9", notes: "" } };
  const { link } = await sent({ content });
  const page = await verified(link.id);
  const { ticket, vault } = (await page("POST", `${link.id}/reveal`, {})).body;
  expect(vault).toBe("https://vault.example");
  const item = vaultItem(content)!;
  expect(item).toEqual({ type: "login", name: "birch.example", sites: ["https://birch.example/login"], username: "ben", password: "quiet river 9", notes: "" });
  const locked = await lockForVault(item);
  const box = toBase64url(locked.box);
  const collect = (id: string) => call(shareServer, new Request(`${SHARE}/api/handovers/${id}`, { method: "POST" }));

  // Not without having opened it, not with another link's ticket, and not a changed or old one.
  const other = await sent();
  const old = `1700000000.${ticket.split(".")[1]}`;
  for (const [at, bad] of [[link.id, undefined], [link.id, "x"], [link.id, old], [link.id, `${ticket}A`], [other.link.id, ticket]]) expect((await browser()("POST", `${at}/handover`, { id: locked.id, box, ticket: bad })).status).toBe(403);
  for (const bad of [{ id: "x", box }, { id: locked.id, box: "" }, { id: locked.id, box: "A".repeat(40_000) }]) expect((await page("POST", `${link.id}/handover`, { ...bad, ticket })).status).toBe(400);

  expect((await page("POST", `${link.id}/handover`, { id: locked.id, box, ticket })).status).toBe(201);
  const got = await Promise.all([collect(locked.id), collect(locked.id), collect(locked.id)]);
  expect(got.map((r) => r.status).sort()).toEqual([200, 404, 404]);
  const [id, key] = locked.fragment.replace("#save=", "").split(".") as [string, string];
  const plain = await decrypt(fromBase64url(key), fromBase64url(got.find((r) => r.status === 200)!.body.box), `envi-send|handover|v1|${id}`);
  expect(JSON.parse(new TextDecoder().decode(plain))).toEqual(item);
  expect(seen.join("\n")).not.toContain(key);
  expect(seen.join("\n")).not.toContain("quiet river");

  // It doesn't wait for ever, and one link can't fill the database.
  const many = await Promise.all(Array.from({ length: 5 }, () => lockForVault(item)));
  for (const one of many) expect((await page("POST", `${link.id}/handover`, { id: one.id, box: toBase64url(one.box), ticket })).status).toBe(201);
  const sixth = await lockForVault(item);
  expect((await page("POST", `${link.id}/handover`, { id: sixth.id, box: toBase64url(sixth.box), ticket })).status).toBe(429);
  await db.exec(`UPDATE handovers SET expires_at = now() - interval '1 second'`);
  expect((await collect(many[0]!.id)).status).toBe(404);
  await cleanUp(db, bucket);
  expect((await db.one(`SELECT count(*)::int AS n FROM handovers`))!.n).toBe(0);
});

test("only what Vault can keep gets the button", () => {
  expect(vaultItem({ kind: "file", bytes: new Uint8Array(1), name: "a", type: "" })).toBeNull();
  expect(vaultItem({ kind: "env", text: "A=1\n".repeat(10_000) })).toBeNull();
  // The first line of a text may be the secret, so it never becomes the name.
  expect(vaultItem({ kind: "text", text: "hunter2" })).toEqual({ type: "note", name: "From Envi Send", notes: "hunter2" });
});

test("a report is saved for Envi and never told to the sender", async () => {
  const { id, link } = await sent();
  expect((await browser()("POST", `${link.id}/report`, { reason: "Pretends to be my bank" })).status).toBe(202);
  expect((await browser()("POST", `${"b".repeat(22)}/report`, { reason: "" })).status).toBe(202);
  await settled();
  expect(mails).toMatchObject([{ to: ["abuse@example.com"] }]);
  expect(JSON.stringify((await app("ada", "GET", `/api/sends/${id}`)).body)).not.toContain("report");
});

test("a name can't break out of an email", async () => {
  const { link } = await sent({ more: { label: 'x\r\nBcc: all@x.co <img src="//evil">' } });
  await (await verified(link.id))("POST", `${link.id}/reveal`, {});
  await settled();
  const mail = mails.find((m) => m.subject.startsWith("Opened"))!;
  expect(mail.subject).not.toMatch(/[\r\n]/);
  expect(mail.html).not.toContain("<img");
});
