// A Postgres of our own on this computer, for tests and `bun run dev`. It never touches one that is already running.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

function programs(): string {
  // Some packages have initdb without the server itself.
  const whole = (place: string) => ["initdb", "postgres", "pg_ctl"].every((name) => existsSync(join(place, name)));
  const places = (process.env.PATH ?? "").split(":");
  for (const place of ["/opt/homebrew/opt", "/usr/local/opt", "/usr/lib/postgresql"]) {
    if (existsSync(place)) places.push(...readdirSync(place).filter((n) => /^(postgresql(@\d+)?|\d+)$/.test(n)).sort().reverse().map((n) => join(place, n, "bin")));
  }
  const found = places.find(whole);
  if (!found) throw new Error("Install Postgres 16 or newer first, for example with: brew install postgresql@18");
  return found;
}

const run = (command: string[]) => {
  const done = Bun.spawnSync(command, { env: { ...process.env, LC_ALL: "C" }, stdout: "ignore", stderr: "pipe" });
  if (done.exitCode) throw new Error(`${command[0]} failed: ${done.stderr}`);
};

/** Starts it in `folder` and applies the migrations it doesn't have yet. */
export async function startPostgres(folder: string, port: number) {
  const bin = programs();
  if (!existsSync(join(folder, "PG_VERSION"))) run([join(bin, "initdb"), "-D", folder, "-U", "send", "-A", "trust", "-E", "UTF8"]);
  run([join(bin, "pg_ctl"), "-D", folder, "-w", "-l", join(folder, "log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off`, "start"]);
  const address = `postgres://send@127.0.0.1:${port}/postgres`;
  await migrate(address);
  return { address, stop: () => run([join(bin, "pg_ctl"), "-D", folder, "-m", "immediate", "stop"]) };
}

export async function migrate(address: string) {
  const db = new pg.Client({ connectionString: address });
  await db.connect();
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const have = new Set((await db.query(`SELECT name FROM migrations`)).rows.map((r) => r.name));
    const place = join(import.meta.dir, "../migrations");
    for (const name of readdirSync(place).filter((n) => n.endsWith(".sql")).sort()) {
      if (have.has(name)) continue;
      await db.query("BEGIN");
      try {
        await db.query(readFileSync(join(place, name), "utf8"));
        await db.query(`INSERT INTO migrations (name) VALUES ($1)`, [name]);
        await db.query("COMMIT");
      } catch (e) {
        await db.query("ROLLBACK");
        throw e;
      }
      console.log(`applied ${name}`);
    }
  } finally {
    await db.end();
  }
}

if (import.meta.main) await migrate(process.env.DATABASE_URL ?? (console.error("Set DATABASE_URL first."), process.exit(1)));
