// Runs both servers on this computer behind one port: http://send.localhost and http://share.localhost.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
type Options = { folder: string; port: number; inspector: number; database: string; auth: string; authApi: string; onText?: (text: string) => void };

export function startServers({ folder, port, inspector, database, auth, authApi, onText }: Options) {
  mkdirSync(folder, { recursive: true });
  const origins = { SEND_ORIGIN: `http://send.localhost:${port}`, SHARE_ORIGIN: `http://share.localhost:${port}` };
  const write = (name: string, config: object) => {
    const path = join(folder, `${name}.json`);
    writeFileSync(path, JSON.stringify(config));
    return ["-c", path];
  };
  const vault = "http://vault.localhost:8892";
  const read = (name: string, vars: object) => {
    const config = Bun.JSONC.parse(readFileSync(join(root, `wrangler.${name}.jsonc`), "utf8")) as Record<string, any>;
    delete config.env;
    return write(name, { ...config,
      // Tests are many people at one address.
      ratelimits: config.ratelimits.map((r: object) => ({ ...r, simple: { limit: 1000, period: 60 } })), main: join(root, config.main), assets: { ...config.assets, directory: join(root, config.assets.directory) }, vars: { ...config.vars, ...origins, DATABASE_URL: database, ...vars } });
  };
  const configs = [
    ...write("router", { name: "router", main: join(root, "scripts/local-router.ts"), compatibility_date: "2026-11-01", services: [{ binding: "SEND", service: "envi-send" }, { binding: "SHARE", service: "envi-share" }] }),
    ...read("app", { AUTH_URL: auth, AUTH_API_URL: authApi }),
    ...read("share", { VAULT_ORIGIN: vault, CODE_SECRET: "only-for-a-developers-own-computer-0123456789" }),
  ];
  const child = spawn("bunx", ["wrangler", "dev", ...configs, "--port", String(port), "--ip", "127.0.0.1", "--persist-to", join(folder, "state"), "--inspector-port", String(inspector), "--show-interactive-dev-session=false"],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1" } });
  for (const [out, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) out.on("data", (text) => { onText?.(String(text)); to.write(text); });
  return { ...origins, stop: () => child.kill(), ended: new Promise<void>((done) => child.on("exit", () => done())) };
}
