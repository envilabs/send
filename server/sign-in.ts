// Signs people in with Envi Auth. The long-lived sign-in is in a cookie that the page can't read, and that only goes to
// this one address. The page gets a token that works for ten minutes.
import { json } from "./http.ts";

export type SignInEnv = { AUTH_URL: string; AUTH_API_URL: string; SHARE_ORIGIN: string };

const CLIENT = "send";
const SIGN_IN = "__Host-sign-in";
const ATTEMPT = "__Host-attempt";
const HOUR = 3600;
const HALF_YEAR = 180 * 24 * HOUR;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const cookie = (name: string, value: string, life: number) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${life}`;
const readCookie = (request: Request, name: string) =>
  request.headers.get("Cookie")?.split(/; */).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || null;

const reply = (status: number, body: unknown, cookies: string[] = []) => {
  const headers = new Headers();
  cookies.forEach((c) => headers.append("Set-Cookie", c));
  return json(body, status, headers);
};

function goTo(place: string, cookies: string[]) {
  const headers = new Headers({ Location: place, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  cookies.forEach((c) => headers.append("Set-Cookie", c));
  return new Response(null, { status: 302, headers });
}

type Tokens = { access_token: string; refresh_token: string; expires_in: number; id_token?: string };
type Claims = { iss: string; aud: string; exp: number; sub: string; email: string; username: string | null; nonce?: string };

/** Asks Envi Auth. Null means it said no. It throws when Envi Auth can't be reached. */
async function auth(env: SignInEnv, path: string, form: Record<string, string>): Promise<Tokens | null> {
  const response = await fetch(env.AUTH_API_URL + path, { method: "POST", body: new URLSearchParams({ client_id: CLIENT, ...form }), signal: AbortSignal.timeout(15_000) });
  if (response.status >= 500 || response.status === 429) throw new Error(`Envi Auth answered ${response.status}`);
  return response.ok ? response.json() : null;
}

/** What a token says. It came straight from Envi Auth, so its signature needs no check here. */
function claims(env: SignInEnv, token: string): Claims | null {
  try {
    const bytes = Uint8Array.from(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const said = JSON.parse(new TextDecoder().decode(bytes)) as Claims;
    return said.iss === env.AUTH_URL && said.aud === CLIENT && said.exp > Date.now() / 1000 && said.sub ? said : null;
  } catch {
    return null;
  }
}

export async function startSignIn(env: SignInEnv, url: URL) {
  const attempt = { state: random(), nonce: random(), verifier: random() };
  const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(attempt.verifier)));
  const query = new URLSearchParams({
    client_id: CLIENT, redirect_uri: `${url.origin}/callback`, response_type: "code", state: attempt.state, nonce: attempt.nonce,
    code_challenge: base64url(fingerprint), code_challenge_method: "S256",
  });
  // An hour, because making an account includes waiting for an email.
  return goTo(`${env.AUTH_URL}/authorize?${query}`, [cookie(ATTEMPT, Object.values(attempt).join("."), HOUR)]);
}

export async function finishSignIn(env: SignInEnv, request: Request, url: URL) {
  const done = cookie(ATTEMPT, "", 0);
  const failed = () => goTo("/?sign-in=failed", [done]);
  const [state, nonce, verifier] = readCookie(request, ATTEMPT)?.split(".") ?? [];
  const code = url.searchParams.get("code");
  if (!state || !nonce || !verifier || !code || url.searchParams.get("state") !== state) return failed();
  const tokens = await auth(env, "/token", { grant_type: "authorization_code", code, redirect_uri: `${url.origin}/callback`, code_verifier: verifier }).catch(() => null);
  if (!tokens?.id_token || claims(env, tokens.id_token)?.nonce !== nonce) return failed();
  // This sign-in takes the place of the one this browser had.
  const old = readCookie(request, SIGN_IN);
  if (old) await auth(env, "/revoke", { token: old }).catch(() => null);
  return goTo("/", [done, cookie(SIGN_IN, tokens.refresh_token, HALF_YEAR)]);
}

/** Swaps the cookie for a short-lived token. Envi Auth gives a new cookie value each time. */
export async function session(env: SignInEnv, request: Request) {
  const token = readCookie(request, SIGN_IN);
  const tokens = token && (await auth(env, "/token", { grant_type: "refresh_token", refresh_token: token }));
  const person = tokens && claims(env, tokens.access_token);
  if (!tokens || !person) return reply(401, { code: "sign_in" }, token ? [cookie(SIGN_IN, "", 0)] : []);
  return reply(200, {
    token: tokens.access_token, seconds: tokens.expires_in, person: { id: person.sub, email: person.email, username: person.username ?? null }, shareOrigin: env.SHARE_ORIGIN,
  }, [cookie(SIGN_IN, tokens.refresh_token, HALF_YEAR)]);
}

export async function signOut(env: SignInEnv, request: Request) {
  const token = readCookie(request, SIGN_IN);
  if (token) await auth(env, "/revoke", { token }).catch(() => null);
  return reply(200, {}, [cookie(SIGN_IN, "", 0)]);
}
