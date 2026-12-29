// Once, when Send is first put online: applies the tables, makes a login that can only read and change rows, and hands
// the secrets to Cloudflare. Nothing secret is shown or saved. Needs OWNER_URL, the address of the database's owner.
import pg from "pg";
import { migrate } from "./postgres.ts";

const owner = process.env.OWNER_URL;
if (!owner) throw new Error("Set OWNER_URL first.");
await migrate(owner);

const password = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const db = new pg.Client({ connectionString: owner });
await db.connect();
const { rowCount } = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'send_app'`);
// The password is letters, digits, - and _ only, so it can't end the quotes.
await db.query(`${rowCount ? "ALTER" : "CREATE"} ROLE send_app LOGIN PASSWORD '${password}'`);
await db.query(`ALTER ROLE send_app SET statement_timeout = '20s'`);
await db.query(`GRANT USAGE ON SCHEMA public TO send_app`);
await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON senders, sends, links, recipients, challenges, grants, views, events, reports, handovers TO send_app`);
await db.end();

const address = new URL(owner);
address.username = "send_app";
address.password = password;
// Many short connections: Neon's pooler is made for that.
if (!address.hostname.includes("-pooler")) address.hostname = address.hostname.replace(/^([^.]+)/, "$1-pooler");
address.search = "?sslmode=verify-full";

const check = new pg.Client({ connectionString: address.href });
await check.connect();
await check.query(`SELECT count(*) FROM sends`);
const refused = await check.query(`DROP TABLE reports`).then(() => false, () => true);
await check.end();
if (!refused) throw new Error("The new login can drop tables. Stop here.");
console.log("The new login works, and can't drop tables.");

async function put(config: string, name: string, value: string) {
  const child = Bun.spawn(["bunx", "wrangler", "secret", "put", name, "-c", config, "--env", "production"], { stdin: "pipe", stdout: "ignore", stderr: "pipe" });
  child.stdin.write(value);
  await child.stdin.end();
  if (await child.exited) throw new Error(`${name} wasn't saved for ${config}`);
  console.log(`saved ${name} for ${config}`);
}
await put("wrangler.app.jsonc", "DATABASE_URL", address.href);
await put("wrangler.share.jsonc", "DATABASE_URL", address.href);
await put("wrangler.share.jsonc", "CODE_SECRET", Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"));
