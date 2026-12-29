// bun run dev: builds the pages and starts everything at http://send.localhost:8896. Emails, with their codes, are
// printed here. Signing in needs Envi Auth to run as well (see the README). Data stays in .local.
import { resolve } from "node:path";
import { startServers } from "./local";
import { startPostgres } from "./postgres";

const folder = resolve(import.meta.dir, "../.local");
if (await Bun.spawn(["bun", "run", "build"], { stdout: "inherit", stderr: "inherit" }).exited) process.exit(1);
const postgres = await startPostgres(resolve(folder, "db"), 5496);
const servers = startServers({ folder, port: 8896, inspector: 9346, database: postgres.address, auth: "http://auth.localhost:8788", authApi: "http://api.auth.localhost:8788" });
const stop = () => { servers.stop(); postgres.stop(); process.exit(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await servers.ended;
stop();
