// Small, careful readers for things that came out of a box. Whoever sent them may not be a friend.

export type Row = { key: string; value: string };

/** The keys and values of an .env file. Lines that aren't one are left out here, but stay in the copy and the download. */
export function readEnv(text: string): Row[] {
  const rows: Row[] = [];
  const line = /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*("(?:\\[\s\S]|[^"\\])*"|'[^']*'|`[^`]*`|[^\r\n]*)/gm;
  for (const [, key, raw] of text.matchAll(line)) {
    const quoted = /^(["'`])([\s\S]*)\1$/.exec(raw!);
    const value = quoted ? (quoted[1] === '"' ? quoted[2]!.replace(/\\([nrt"\\])/g, (_, c) => ({ n: "\n", r: "\r", t: "\t" })[c as string] ?? c) : quoted[2]!) : raw!.replace(/\s+#.*$/, "").trim();
    rows.push({ key: key!, value });
  }
  return rows;
}

/** A name that is safe to save under: no folders, no control characters, no tricks that turn text around. */
export function safeName(name: string): string {
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[/\\:*?"<>|]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  if (clean.length <= 150) return clean || "file";
  const ending = /\.[^.]{1,10}$/.exec(clean)?.[0] ?? "";
  return clean.slice(0, 150 - ending.length) + ending;
}

/** Only a real web address may become a link. */
export function webAddress(text: string): string | null {
  if (!/^https?:\/\//i.test(text.trim())) return null;
  try {
    return new URL(text.trim()).href;
  } catch {
    return null;
  }
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} ${unit}`;
}
