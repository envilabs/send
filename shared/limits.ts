// What can be sent, and the rules both the page and the server check.

export const KINDS = ["text", "login", "env", "file"] as const;
export type Kind = (typeof KINDS)[number];
export type Mode = "private" | "open";

export const HOUR = 3600;
export const DAY = 24 * HOUR;
const MB = 1024 * 1024;

/** The most a person can put in. Text counts characters, the rest count bytes. */
export const MOST_TEXT = 10_000;
export const MOST_ENV = 256 * 1024;
export const MOST_FILE = 25 * MB;

/** Text, logins and .env files are filled up to a multiple of this, so their size says little. */
export const PAD = 1024;
/** What AES-GCM adds: a nonce and a tag. */
export const BOX = 28;

/** The largest locked box the server takes. A character can be four bytes, or six when JSON escapes it. */
export const MOST_BYTES: Record<Kind, number> = {
  text: MOST_TEXT * 6 + 2 * PAD,
  login: MOST_TEXT * 6 + 2 * PAD,
  env: MOST_ENV * 6 + 2 * PAD,
  file: MOST_FILE + BOX,
};

export const MOST_RECIPIENTS = 20;
export const MOST_OPENS = { private: 10, open: 1000 };
export const EXPIRY = { least: HOUR, most: 30 * DAY, private: DAY, open: 7 * DAY };
export const MOST_LABEL = 100;

/** For each account. */
export const SENDS_A_DAY = 20;
export const MOST_STORED = 500 * MB;

/** A password must not go to anyone who happens to have the link. */
export const allowed = (kind: Kind, mode: Mode) => mode === "private" || kind === "text" || kind === "file";

export const tidyEmail = (text: string) => text.trim().toLowerCase();
export const isEmail = (text: string) => text.length <= 254 && /^[^\s@<>"(),:;\\[\]]+@[^\s@<>"(),:;\\[\]]+\.[^\s@<>"(),:;\\[\]]{2,}$/.test(text);
