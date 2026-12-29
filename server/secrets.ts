// Codes, tokens and their fingerprints. Only fingerprints are stored.
const text = new TextEncoder();

export const randomToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
export const hashToken = async (token: string) => Buffer.from(await crypto.subtle.digest("SHA-256", text.encode(token)));

/** Six digits, each as likely as the others. */
export function newCode(): string {
  const box = new Uint32Array(1);
  // Numbers above the last full million would make some codes a little more likely.
  do crypto.getRandomValues(box); while (box[0]! >= 4_294_000_000);
  return String(box[0]! % 1_000_000).padStart(6, "0");
}

/** With a secret that isn't in the database: a million codes are quick to try, so a plain hash would hide nothing. */
async function keyed(secret: string, message: string) {
  if (!secret || secret.length < 32) throw new Error("CODE_SECRET is missing or too short");
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Buffer.from(await crypto.subtle.sign("HMAC", key, text.encode(message)));
}
export const codeHash = (secret: string, challenge: string, code: string) => keyed(secret, `code|${challenge}|${code}`);
export const emailTag = (secret: string, sendId: string, email: string) => keyed(secret, `email|${sendId}|${email}`);

/** Shows that someone has opened this link, without keeping a list. Good until `until`, in seconds since 1970. */
export const saveTicket = async (secret: string, link: string, until: number) => `${until}.${(await keyed(secret, `save|${link}|${until}`)).toString("base64url")}`;
export async function goodTicket(secret: string, link: string, ticket: unknown): Promise<boolean> {
  const until = typeof ticket === "string" ? /^(\d{10})\./.exec(ticket)?.[1] : undefined;
  return until !== undefined && Number(until) > Date.now() / 1000 && same(Buffer.from(ticket as string), Buffer.from(await saveTicket(secret, link, Number(until))));
}

/** Takes the same time wherever the first difference is. */
export function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  return difference === 0;
}
