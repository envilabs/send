// What to do about abuse. Needs DATABASE_URL. None of it can show what was sent.
//   bun run admin reports              the newest reports
//   bun run admin off <link id>        turns off a send, for good
//   bun run admin block <email>        closes all links of a person, and stops new ones
//   bun run admin unblock <email>
import { connect } from "../server/db.ts";

const [what, who = ""] = process.argv.slice(2);
if (!process.env.DATABASE_URL || !["reports", "off", "block", "unblock"].includes(what ?? "") || (what !== "reports" && !who)) {
  console.error("Usage: DATABASE_URL=... bun run admin reports | off <link id> | block <email> | unblock <email>");
  process.exit(1);
}
const db = await connect(process.env.DATABASE_URL);
if (what === "reports") {
  console.table(await db.query(
    `SELECT r.created_at AS at, r.link_id AS link, o.email AS sender, s.kind, s.turned_off_at IS NOT NULL AS off, o.blocked_at IS NOT NULL AS blocked, r.reason
       FROM reports r LEFT JOIN sends s ON s.id = r.send_id LEFT JOIN senders o ON o.id = r.owner_id ORDER BY r.id DESC LIMIT 50`));
} else {
  const changed = what === "off"
    ? await db.exec(`UPDATE sends SET turned_off_at = now() WHERE turned_off_at IS NULL AND id = (SELECT send_id FROM links WHERE id = $1)`, [who])
    : await db.exec(`UPDATE senders SET blocked_at = ${what === "block" ? "coalesce(blocked_at, now())" : "NULL"} WHERE email = lower($1)`, [who]);
  console.log(changed ? "Done." : "Nothing found.");
}
await db.end();
