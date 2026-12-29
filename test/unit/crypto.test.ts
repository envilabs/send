import { expect, test } from "bun:test";
import { type Content, linkAddress, lock, newLink, newSendId, openContent, openKey, openMeta, readSecret } from "../../shared/crypto.ts";
import { BOX, MOST_BYTES, MOST_ENV, MOST_FILE, MOST_TEXT, PAD } from "../../shared/limits.ts";

const big = new Uint8Array(MOST_FILE);
for (let i = 0; i < big.length; i += 65_536) crypto.getRandomValues(big.subarray(i, i + 65_536));
const contents: Content[] = [
  { kind: "text", text: "Olá 👋🏾 <script>alert(1)</script>\n" },
  { kind: "login", login: { website: "https://maple.example", username: "ada", password: "päss word ", notes: "" } },
  { kind: "env", text: "A=1\r\nB='two'\n" },
  { kind: "file", bytes: big, name: "plans.pdf", type: "application/pdf" },
  { kind: "file", bytes: new Uint8Array(), name: "empty", type: "" },
];

async function there(content: Content) {
  const id = newSendId();
  const locked = await lock(id, content);
  const link = await newLink(locked.contentKey, id);
  return { id, link, ...locked };
}

test("everything comes back as it was", async () => {
  for (const content of contents) {
    const { id, link, payload, meta } = await there(content);
    const secret = readSecret(new URL(linkAddress("https://share.example", link)).hash)!;
    const key = await openKey(secret, id, link.id, link.wrappedKey);
    expect(await openContent(key, id, content.kind, payload, await openMeta(key, id, meta))).toEqual(content);
  }
});

test("a changed byte anywhere is refused", async () => {
  const { id, link, payload, meta, contentKey } = await there(contents[0]!);
  const info = { name: "", type: "", size: 0 };
  const broken = (box: Uint8Array, at: number) => { const copy = box.slice(); copy[at]! ^= 1; return copy; };
  for (const at of [0, 12, 40, -1]) {
    const place = (box: Uint8Array) => (at < 0 ? box.length + at : at);
    await expect(openKey(link.secret, id, link.id, broken(link.wrappedKey, place(link.wrappedKey)))).rejects.toThrow();
    await expect(openMeta(contentKey, id, broken(meta, place(meta)))).rejects.toThrow();
    await expect(openContent(contentKey, id, "text", broken(payload, place(payload)), info)).rejects.toThrow();
  }
});

test("a box can't be used for another send, link or part", async () => {
  const [one, two] = [await there(contents[0]!), await there(contents[0]!)];
  const info = { name: "", type: "", size: 0 };
  await expect(openKey(one.link.secret, two.id, one.link.id, one.link.wrappedKey)).rejects.toThrow();
  await expect(openKey(one.link.secret, one.id, two.link.id, one.link.wrappedKey)).rejects.toThrow();
  await expect(openKey(two.link.secret, one.id, one.link.id, one.link.wrappedKey)).rejects.toThrow();
  await expect(openContent(one.contentKey, two.id, "text", one.payload, info)).rejects.toThrow();
  await expect(openContent(one.contentKey, one.id, "text", one.meta, info)).rejects.toThrow();
});

test("a new link opens the same content and the old secret doesn't open it", async () => {
  const { id, link, contentKey } = await there(contents[0]!);
  const next = await newLink(contentKey, id);
  expect(next.id).not.toBe(link.id);
  expect(await openKey(next.secret, id, next.id, next.wrappedKey)).toEqual(contentKey);
  await expect(openKey(link.secret, id, next.id, next.wrappedKey)).rejects.toThrow();
});

test("short secrets all look the same size, and the largest ones fit", async () => {
  const size = async (content: Content) => (await lock(newSendId(), content)).payload.length;
  expect(await size({ kind: "text", text: "a" })).toBe(PAD + BOX);
  expect(await size({ kind: "text", text: "a".repeat(900) })).toBe(PAD + BOX);
  expect(await size({ kind: "text", text: "\u0001".repeat(MOST_TEXT) })).toBeLessThanOrEqual(MOST_BYTES.text);
  expect(await size({ kind: "env", text: "\u0001".repeat(MOST_ENV) })).toBeLessThanOrEqual(MOST_BYTES.env);
  expect(await size(contents[3]!)).toBe(MOST_BYTES.file);
  // The name of a file is hidden too.
  const name = async (n: string) => (await lock(newSendId(), { kind: "file", bytes: new Uint8Array(1), name: n, type: "" })).meta.length;
  expect(await name("a")).toBe(await name("a much longer file name.pdf"));
});

test("an incomplete link is noticed", () => {
  for (const part of ["", "#", "#abc", `#${"a".repeat(42)}`, `#${"a".repeat(44)}`, `#${"a".repeat(42)}!`]) expect(readSecret(part)).toBeNull();
});
