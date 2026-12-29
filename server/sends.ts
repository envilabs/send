// What a signed-in person can do with their own sends. Someone else's look as if they don't exist.
import { allowed, EXPIRY, isEmail, type Kind, KINDS, type Mode, MOST_BYTES, MOST_LABEL, MOST_OPENS, MOST_RECIPIENTS, MOST_STORED, PAD, SENDS_A_DAY, tidyEmail } from "../shared/limits.ts";
import type { Person } from "./auth.ts";
import type { Db } from "./db.ts";
import { body, isId, isLinkId, json, notFound, Problem, wrong } from "./http.ts";

type Boxes = Pick<R2Bucket, "put" | "head" | "delete">;

const whole = (value: unknown, least: number, most: number) => {
  if (!Number.isSafeInteger(value) || (value as number) < least || (value as number) > most) throw wrong();
  return value as number;
};
const bytes = (value: unknown, least: number, most: number) => {
  if (typeof value !== "string" || !/^[\w-]+$/.test(value)) throw wrong();
  const read = Buffer.from(value, "base64url");
  if (read.length < least || read.length > most) throw wrong();
  return read;
};
const label = (value: unknown) => {
  const text = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
  if (!text || text.length > MOST_LABEL) throw wrong();
  return text;
};
const link = (value: unknown) => {
  const given = (value ?? {}) as { id?: unknown; wrappedKey?: unknown };
  if (!isLinkId(given.id)) throw wrong();
  return { id: given.id, wrappedKey: bytes(given.wrappedKey, 60, 60) };
};
const taken = (e: unknown) => (e as { code?: string }).code === "23505";
const event = (db: Db, id: string, type: string, recipient: string | null = null) =>
  db.exec(`INSERT INTO events (send_id, recipient_id, type) VALUES ($1, $2, $3)`, [id, recipient, type]);

/** Someone can still open it: it isn't over, and not everyone has used up their opens. */
const RUNNING = `s.cancelled_at IS NULL AND s.turned_off_at IS NULL AND s.purged_at IS NULL AND s.expires_at > now() AND s.finished_at IS NOT NULL`;
const LEFT = `CASE s.mode WHEN 'private' THEN EXISTS (SELECT 1 FROM recipients r WHERE r.send_id = s.id AND r.opens < s.max_opens)
  ELSE s.max_opens IS NULL OR s.opens < s.max_opens END`;

export async function create(db: Db, person: Person, request: Request) {
  const given = await body(request);
  const { id, kind, mode } = given as { id: unknown; kind: Kind; mode: Mode };
  if (!isId(id) || !KINDS.includes(kind) || (mode !== "private" && mode !== "open")) throw wrong();
  if (!allowed(kind, mode)) throw wrong("private_only");
  const size = whole(given.size, 1, MOST_BYTES[kind]);
  const seconds = whole(given.seconds, EXPIRY.least, EXPIRY.most);
  const opens = mode === "open" && given.maxOpens === null ? null : whole(given.maxOpens, 1, MOST_OPENS[mode]);
  const [name, meta, first] = [label(given.label), bytes(given.meta, PAD + 28, 4 * PAD + 28), link(given.link)];
  if (!Array.isArray(given.recipients)) throw wrong();
  const people = [...new Set(given.recipients.map((r) => (typeof r === "string" ? tidyEmail(r) : "")))];
  if (!people.every(isEmail)) throw wrong("email");
  if (mode === "private" ? !people.length || people.length > MOST_RECIPIENTS : people.length) throw wrong();

  await db.together(async () => {
    // This row also makes two sends by one person take turns, so the limits hold.
    const sender = (await db.one<{ sent: number; blocked: boolean }>(
      `INSERT INTO senders (id, email, sent) VALUES ($1, $2, 1)
       ON CONFLICT (id) DO UPDATE SET email = $2, day = current_date, sent = CASE WHEN senders.day = current_date THEN senders.sent + 1 ELSE 1 END
       RETURNING sent, blocked_at IS NOT NULL AS blocked`, [person.id, person.email]))!;
    if (sender.blocked) throw new Problem(403, "blocked");
    if (sender.sent > SENDS_A_DAY) throw new Problem(429, "daily_limit");
    const { stored } = (await db.one<{ stored: string }>(`SELECT coalesce(sum(size_bytes), 0) AS stored FROM sends WHERE owner_id = $1 AND purged_at IS NULL`, [person.id]))!;
    if (Number(stored) + size > MOST_STORED) throw new Problem(422, "storage_full");
    await db.exec(
      `INSERT INTO sends (id, owner_id, label, kind, mode, size_bytes, meta, max_opens, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + $9 * interval '1 second')`,
      [id, person.id, name, kind, mode, size, meta, opens, seconds]);
    await db.exec(`INSERT INTO links (id, send_id, wrapped_key) VALUES ($1, $2, $3)`, [first.id, id, first.wrappedKey]);
    if (people.length) await db.exec(`INSERT INTO recipients (send_id, email) SELECT $1, unnest($2::text[])`, [id, people]);
    await event(db, id, "created");
  }).catch((e) => { throw taken(e) ? new Problem(409, "taken") : e; });
  return json({}, 201);
}

const UPLOADING = `SELECT size_bytes AS size FROM sends WHERE id = $1 AND owner_id = $2 AND finished_at IS NULL AND cancelled_at IS NULL AND purged_at IS NULL`;

export async function upload(db: Db, boxes: Boxes, person: Person, id: string, request: Request) {
  const found = await db.one<{ size: string }>(UPLOADING, [id, person.id]);
  if (!found) throw notFound();
  if (request.headers.get("Content-Length") !== found.size || !request.body) throw wrong("size");
  await boxes.put(id, request.body);
  // It may have been cancelled or cleaned up in the meantime.
  if (!(await db.one(UPLOADING, [id, person.id]))) await boxes.delete(id);
  return json({});
}

export async function finish(db: Db, boxes: Boxes, person: Person, id: string) {
  const found = await db.one<{ size: string }>(UPLOADING, [id, person.id]);
  if (!found) throw notFound();
  const box = await boxes.head(id);
  if (box?.size !== Number(found.size)) throw new Problem(409, "not_uploaded");
  await db.exec(`UPDATE sends SET finished_at = now() WHERE id = $1 AND finished_at IS NULL`, [id]);
  return json({});
}

// The first that fits.
const STATUS = `CASE WHEN s.turned_off_at IS NOT NULL THEN 'turned_off' WHEN s.cancelled_at IS NOT NULL THEN 'cancelled' WHEN s.expires_at <= now() THEN 'expired'
  WHEN EXISTS (SELECT 1 FROM recipients r WHERE r.send_id = s.id AND r.locked_at IS NOT NULL) THEN 'locked'
  WHEN s.opens > 0 OR EXISTS (SELECT 1 FROM recipients r WHERE r.send_id = s.id AND r.opens > 0) THEN 'opened' ELSE 'waiting' END`;
const SHOWN = `s.id, s.label, s.kind, s.mode, s.max_opens AS "maxOpens", s.created_at AS "createdAt", s.expires_at AS "expiresAt", ${STATUS} AS status,
  s.opens + (SELECT coalesce(sum(r.opens), 0) FROM recipients r WHERE r.send_id = s.id)::int AS opens, (${RUNNING}) AS running, (${RUNNING} AND ${LEFT}) AS "canReplace",
  (SELECT l.id FROM links l WHERE l.send_id = s.id AND l.revoked_at IS NULL) AS "linkId",
  ARRAY(SELECT r.email FROM recipients r WHERE r.send_id = s.id ORDER BY r.email) AS emails`;
const PAGE = 50;

export async function list(db: Db, person: Person, url: URL) {
  const before = url.searchParams.get("before");
  if (before !== null && !isId(before)) throw wrong();
  const found = await db.query(
    `SELECT ${SHOWN} FROM sends s WHERE s.owner_id = $1 AND s.finished_at IS NOT NULL
        AND ($2::uuid IS NULL OR (s.created_at, s.id) < (SELECT b.created_at, b.id FROM sends b WHERE b.id = $2 AND b.owner_id = $1))
      ORDER BY s.created_at DESC, s.id DESC LIMIT ${PAGE + 1}`, [person.id, before]);
  return json({ sends: found.slice(0, PAGE), more: found.length > PAGE });
}

export async function details(db: Db, person: Person, id: string) {
  const found = await db.one(`SELECT ${SHOWN} FROM sends s WHERE s.id = $1 AND s.owner_id = $2 AND s.finished_at IS NOT NULL`, [id, person.id]);
  if (!found) throw notFound();
  const recipients = await db.query(`SELECT id, email, opens, locked_at IS NOT NULL AS locked FROM recipients WHERE send_id = $1 ORDER BY email`, [id]);
  const events = await db.query(
    `SELECT e.id::text, e.type, r.email, e.created_at AS at FROM events e LEFT JOIN recipients r ON r.id = e.recipient_id WHERE e.send_id = $1 ORDER BY e.id DESC LIMIT 200`, [id]);
  return json({ ...found, recipients, events });
}

export async function change(db: Db, person: Person, id: string, request: Request) {
  const given = await body(request);
  const name = given.label === undefined ? null : label(given.label);
  const seconds = given.seconds === undefined ? null : whole(given.seconds, EXPIRY.least, EXPIRY.most);
  if (name === null && seconds === null) throw wrong();
  await mine(db, person, id);
  await db.together(async () => {
    if (name !== null) await db.exec(`UPDATE sends SET label = $2 WHERE id = $1`, [id, name]);
    if (seconds !== null) {
      if (!(await db.exec(`UPDATE sends s SET expires_at = now() + $2 * interval '1 second' WHERE s.id = $1 AND ${RUNNING}`, [id, seconds]))) throw new Problem(409, "over");
      await event(db, id, "expiry_changed");
    }
  });
  return json({});
}

async function mine(db: Db, person: Person, id: string) {
  if (!(await db.one(`SELECT 1 FROM sends WHERE id = $1 AND owner_id = $2`, [id, person.id]))) throw notFound();
}

export async function replaceLink(db: Db, person: Person, id: string, request: Request) {
  const next = link(await body(request));
  await mine(db, person, id);
  await db.together(async () => {
    // Holds the send, so that it can't end, and two new links can't be made, in the middle of this.
    if (!(await db.one(`SELECT 1 FROM sends s WHERE s.id = $1 AND ${RUNNING} AND ${LEFT} FOR UPDATE`, [id]))) throw new Problem(409, "over");
    const old = await db.query<{ id: string }>(`UPDATE links SET revoked_at = now() WHERE send_id = $1 AND revoked_at IS NULL RETURNING id`, [id]);
    for (const table of ["grants", "views"]) await db.exec(`DELETE FROM ${table} WHERE link_id = ANY($1)`, [old.map((l) => l.id)]);
    await db.exec(`INSERT INTO links (id, send_id, wrapped_key) VALUES ($1, $2, $3)`, [next.id, id, next.wrappedKey]);
    await event(db, id, "link_replaced");
  }).catch((e) => { throw taken(e) ? new Problem(409, "taken") : e; });
  return json({});
}

export async function unlock(db: Db, person: Person, id: string, recipient: string) {
  await mine(db, person, id);
  if (!isId(recipient)) throw notFound();
  if (await db.exec(`UPDATE recipients SET locked_at = NULL, cleared_at = now() WHERE id = $1 AND send_id = $2 AND locked_at IS NOT NULL`, [recipient, id])) await event(db, id, "unlocked", recipient);
  return json({});
}

export async function cancel(db: Db, person: Person, id: string) {
  await mine(db, person, id);
  if (await db.exec(`UPDATE sends SET cancelled_at = now() WHERE id = $1 AND cancelled_at IS NULL AND expires_at > now()`, [id])) await event(db, id, "cancelled");
  return json({});
}

export async function remove(db: Db, boxes: Boxes, person: Person, id: string) {
  await mine(db, person, id);
  // Closed first: if deleting the box fails, the link has stopped working all the same.
  await db.exec(`UPDATE sends SET cancelled_at = coalesce(cancelled_at, now()) WHERE id = $1`, [id]);
  await boxes.delete(id);
  await db.exec(`DELETE FROM sends WHERE id = $1`, [id]);
  return json({});
}

/** Deletes boxes that nobody can open any more, and old records. Safe to run twice, or to stop halfway. */
export async function cleanUp(db: Db, boxes: Boxes): Promise<{ boxes: number; records: number }> {
  let cleaned = 0;
  for (;;) {
    const over = await db.query<{ id: string; finished: boolean }>(
      `SELECT s.id, s.finished_at IS NOT NULL AS finished FROM sends s WHERE s.purged_at IS NULL AND (
         s.expires_at <= now() OR s.cancelled_at IS NOT NULL OR s.turned_off_at IS NOT NULL
         OR (s.finished_at IS NULL AND s.created_at < now() - interval '1 hour')
         OR (s.finished_at IS NOT NULL AND NOT (${LEFT}) AND NOT EXISTS (SELECT 1 FROM views v JOIN links l ON l.id = v.link_id WHERE l.send_id = s.id AND v.expires_at > now())))
       LIMIT 500`);
    if (!over.length) break;
    await boxes.delete(over.map((s) => s.id));
    await db.exec(`DELETE FROM sends WHERE id = ANY($1) AND finished_at IS NULL`, [over.filter((s) => !s.finished).map((s) => s.id)]);
    await db.exec(`UPDATE sends SET purged_at = now() WHERE id = ANY($1)`, [over.filter((s) => s.finished).map((s) => s.id)]);
    cleaned += over.length;
  }
  await db.exec(`DELETE FROM grants WHERE expires_at < now()`);
  await db.exec(`DELETE FROM views WHERE expires_at < now()`);
  await db.exec(`DELETE FROM handovers WHERE expires_at < now()`);
  const records = await db.exec(`DELETE FROM sends WHERE purged_at IS NOT NULL AND expires_at < now() - interval '30 days'`);
  return { boxes: cleaned, records };
}

/** When the clean-up has something to do again. Null when nothing is left at all. */
export async function nextCleanUp(db: Db): Promise<Date | null> {
  const { at } = (await db.one<{ at: Date | null }>(
    `SELECT least(min(CASE WHEN purged_at IS NOT NULL THEN expires_at + interval '30 days' WHEN finished_at IS NULL THEN created_at + interval '1 hour' ELSE expires_at END),
                  (SELECT min(expires_at) FROM views), (SELECT min(expires_at) FROM handovers)) AS at FROM sends`))!;
  return at;
}
