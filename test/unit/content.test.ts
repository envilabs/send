import { expect, test } from "bun:test";
import { safeName, sizeText, webAddress } from "../../shared/content.ts";
import { isEmail } from "../../shared/limits.ts";

test("a hostile file name becomes a harmless one", () => {
  expect(safeName("../../etc/passwd")).toBe("_.._etc_passwd");
  expect(safeName("invoice\u202Efdp.exe")).toBe("invoicefdp.exe");
  expect(safeName("a\u0000\n.txt")).toBe("a.txt");
  expect(safeName(" . ")).toBe("file");
  expect(safeName(`${"a".repeat(300)}.tar`)).toHaveLength(150);
  expect(safeName("résumé 1.pdf")).toBe("résumé 1.pdf");
});

test("only web addresses become links", () => {
  expect(webAddress("https://maple.example/a")).toBe("https://maple.example/a");
  for (const bad of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,x", "maple.example", "http://", "file:///etc"]) expect(webAddress(bad)).toBeNull();
});

test("emails and sizes", () => {
  for (const good of ["ada@maple.example", "a.b+c@x.co"]) expect(isEmail(good)).toBe(true);
  for (const bad of ["ada", "ada@maple", "a b@x.co", "a@x.co,b@x.co", "<a@x.co>", "a@@x.co", `${"a".repeat(250)}@x.co`]) expect(isEmail(bad)).toBe(false);
  expect([0, 1, 1023, 1536, 25 * 1024 * 1024].map(sizeText)).toEqual(["0 bytes", "1 byte", "1023 bytes", "1.5 KB", "25 MB"]);
});
