// Everything Send needs, on this computer: a stand-in for Envi Auth, an empty Postgres, and both real servers.
// Playwright starts it. The emails are at http://127.0.0.1:8905/mails.
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServers } from "../../scripts/local.ts";
import { startPostgres } from "../../scripts/postgres.ts";

const AUTH = 8905, PORT = 8906;
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (typ: string, name: string, more = {}) => {
  const text = `${part({ alg: "ES256", typ, kid: "k" })}.${part({ iss: `http://127.0.0.1:${AUTH}`, aud: "send", sub: name, email: `${name}@maple.example`, username: name, exp: Date.now() / 1000 + 600, ...more })}`;
  return `${text}.${sign("sha256", Buffer.from(text), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
};

let printed = "";
const live = new Map<string, string>();
const up = async () => (await Promise.all([["send", "/health"], ["share", `/api/s/${"a".repeat(22)}`]].map(([host, path]) => fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { Host: `${host}.localhost:${PORT}` } }).then((r) => r.status, () => 0)))).join() === "200,404";
Bun.serve({
  port: AUTH, hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ready") return new Response("", { status: (await up()) ? 200 : 503 });
    if (url.pathname === "/mails") return new Response(printed);
    if (url.pathname === "/keys") return Response.json({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "k" }] });
    // Whoever the cookie `person` names is signed in. A refresh token works once, as with the real one.
    if (url.pathname === "/authorize") {
      const name = /person=(\w+)/.exec(request.headers.get("Cookie") ?? "")?.[1] ?? "nobody";
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", url.searchParams.get("state")!);
      back.searchParams.set("code", [name, url.searchParams.get("nonce"), url.searchParams.get("code_challenge")].join("."));
      return Response.redirect(back.toString());
    }
    const form = new URLSearchParams(await request.text());
    if (url.pathname === "/revoke") return Response.json({ ok: live.delete(form.get("token")!) });
    let name, nonce;
    if (form.get("grant_type") === "authorization_code") {
      let challenge;
      [name, nonce, challenge] = form.get("code")!.split(".");
      if (new Bun.CryptoHasher("sha256").update(form.get("code_verifier")!).digest("base64url") !== challenge) name = undefined;
    } else {
      const given = form.get("refresh_token")!;
      name = live.get(given);
      live.delete(given);
    }
    if (!name) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const next = crypto.randomUUID();
    live.set(next, name);
    return Response.json({ access_token: token("at+jwt", name), refresh_token: next, expires_in: 600, ...(nonce ? { id_token: token("JWT", name, { nonce }) } : {}) });
  },
});

const folder = mkdtempSync(join(tmpdir(), "envi-send-"));
const postgres = await startPostgres(join(folder, "db"), 5498);
const auth = `http://127.0.0.1:${AUTH}`;
const servers = startServers({ folder, port: PORT, inspector: 9351, database: postgres.address, auth, authApi: auth, onText: (text) => { printed += text; } });
const stop = () => {
  servers.stop();
  postgres.stop();
  rmSync(folder, { recursive: true, force: true });
  process.exit();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
