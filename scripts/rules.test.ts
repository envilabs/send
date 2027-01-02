import { expect, test } from "bun:test";
import { counted, hasEmoji, named, packagesIn } from "./rules";

const found = (rule: string, text: string) => counted[rule]!.count(text);

test("plain colours count, tokens and comments don't", () => {
  expect(found("css-colour", "/* #fff */ :root { --bg: light-dark(#fff, #000); }\n.a { color: #1b1b19; background: rgba(0, 0, 0, .1); border: 1px solid var(--line) }\n.b { color: white }")).toBe(3);
  expect(found("tsx-colour", `<a href="#top" /><path fill="#ff5a1f" />`)).toBe(1);
  expect(found("inline-style", "<p style={{ margin: 4 }} />")).toBe(1);
});

test("switched-off checks count, in every language", () => {
  const off = ["// @ts-" + "ignore", "test." + "skip('x', () => {})", "t." + 'Skip("later")', "#[" + "allow(dead_code)]", "#[" + "ignore]"];
  expect(found("silenced-check", off.join("\n"))).toBe(5);
});

test("code made from text, weak random numbers and logs count", () => {
  expect(found("raw-html", "box.innerHTML = name; box.textContent = name;")).toBe(1);
  expect(found("weak-random", "Math.random()")).toBe(1);
  expect(found("log", "console.error(problem)")).toBe(1);
});

test("a value put into SQL counts, other templates don't", () => {
  expect(found("sql-value", "db.prepare(`SELECT 1 FROM users WHERE id = '${id}'`)")).toBe(1);
  expect(found("sql-value", "db.prepare(`SELECT 1 FROM users WHERE id = ?`).bind(id); `hello ${name}`")).toBe(0);
});

test("reads the packages of every kind of manifest", () => {
  expect(packagesIn("web/package.json", '{"dependencies":{"react":"19"},"devDependencies":{"vite":"8"}}')).toEqual(["react", "vite"]);
  expect(packagesIn("Cargo.toml", '[package]\nname = "x"\n[dependencies]\nserde = "1"\nhex.workspace = true\n[target."cfg(unix)".dependencies]\nnix = "1"\n[features]\na = []\n[dev-dependencies.rand]\nversion = "1"')).toEqual(["hex", "nix", "rand", "serde"]);
  expect(packagesIn("go.mod", "module x\n\ngo 1.26\n\nrequire (\n\tgolang.org/x/crypto v0.61.0\n\tgolang.org/x/sys v0.51.0 // indirect\n)")).toEqual(["golang.org/x/crypto"]);
});

test("finds the files that a rules file names", () => {
  expect(named("Read `docs/design.md` and `.agent/ui.md`. Run `bun test`, call `GET /me`, use `var(--text)`.")).toEqual(["docs/design.md", ".agent/ui.md"]);
});

test("emoji are found, ordinary symbols aren't", () => {
  expect([hasEmoji("Done \u{1F389}"), hasEmoji("Save… © ✓ →")]).toEqual([true, false]);
});
