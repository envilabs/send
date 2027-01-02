// Checks the repository rules that a machine can check: bun scripts/rules.ts. GitHub runs it on every push.
// Old code breaks some of them. rules.json says how often each file may, and a file may never get worse.
// Envi's other repositories have the same file. Settings that differ are in rules.json.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..");

export type Settings = {
  /** Files that can't change once they are on main, as patterns: migrations that ran, test vectors, files people already have. */
  frozen: string[];
  /** The packages each manifest may use. */
  packages: Record<string, string[]>;
  /** How often a file breaks a rule today. */
  allowed: Record<string, Record<string, number>>;
};

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const isTest = (file: string) => /\.(test|spec)\.[jt]sx?$|_test\.go$|(^|\/)(tests?|examples)\//.test(file);
const isScript = (file: string) => /(^|\/)scripts\//.test(file);
// Made by a program, or taken from elsewhere.
const isMade = (file: string) => /(^|\/)(made|gen|dist|core)\/.*\.(js|d\.ts)$|\/made\//.test(file);
// CSS without comments and without the lines that define a token, which are where plain values belong.
const styles = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[\w-]+\s*:[^;}]*/g, "");

type Rule = { files: (file: string) => boolean; count: (text: string) => number; fix: string };

// Each of these counts how often one file breaks a rule.
export const counted: Record<string, Rule> = {
  "css-colour": {
    files: (f) => f.endsWith(".css"),
    count: (t) => count(styles(t), /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch)\(|:\s*(white|black)\b/gi),
    fix: "Use a colour token from the top of the stylesheet, such as var(--text) or var(--line).",
  },
  "tsx-colour": {
    files: (f) => /\.[jt]sx$/.test(f) && !isTest(f),
    count: (t) => count(t, /["'`]#[0-9a-f]{3,8}["'`]|\brgba?\(/gi),
    fix: "Use a class with a colour token, or useColours() in the phone app.",
  },
  "inline-style": {
    files: (f) => /\.[jt]sx$/.test(f) && !isTest(f) && !f.startsWith("mobile/"),
    count: (t) => count(t, /style=\{\{/g),
    fix: "Move the style to a class in the stylesheet.",
  },
  "silenced-check": {
    files: (f) => /\.([jt]sx?|go|rs)$/.test(f),
    count: (t) => count(t, /eslint-disable|@ts-(ignore|nocheck|expect-error)|\b(test|it|describe)\.(skip|only|todo|fixme)\b|\bt\.Skip|\/\/nolint|#!?\[(cfg_attr\([^\]]*)?(allow|ignore|expect)\b/g),
    fix: "Fix the cause. Don't switch off a type, a lint rule or a test.",
  },
  "raw-html": {
    files: (f) => /\.[jt]sx?$/.test(f) && !isTest(f) && !isScript(f),
    count: (t) => count(t, /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=|insertAdjacentHTML|\beval\(|new Function\(|\braw\(/g),
    fix: "Show text as text. Text that is run as code can read everything on the page.",
  },
  "weak-random": {
    files: (f) => /\.[jt]sx?$/.test(f) && !isTest(f),
    count: (t) => count(t, /Math\.random\(/g),
    fix: "Use crypto.getRandomValues or crypto.randomUUID.",
  },
  log: {
    files: (f) => /\.[jt]sx?$/.test(f) && !isTest(f) && !isScript(f),
    count: (t) => count(t, /\bconsole\.\w+\(/g),
    fix: "Logs are easy to leak. Answer with an error the person can act on, and leave the log out.",
  },
  "sql-value": {
    files: (f) => f.endsWith(".ts") && !isTest(f) && !isScript(f),
    count: (t) => [...t.matchAll(/`[^`]*`/g)].filter(([q]) => /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM)\b/.test(q)).reduce((n, [q]) => n + count(q, /\$\{/g), 0),
    fix: "Bind values (? or $1). Only fixed text from our own code may be put into SQL.",
  },
};

export const hasEmoji = (text: string) => /[\u{1F300}-\u{1FAFF}\u{2705}\u{274C}\u{2728}\u{2B50}]/u.test(text);

// The direct packages in a package.json, Cargo.toml or go.mod.
export function packagesIn(file: string, text: string): string[] {
  if (file.endsWith(".json")) {
    const { dependencies, devDependencies, peerDependencies, optionalDependencies } = JSON.parse(text);
    return Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies, ...optionalDependencies }).sort();
  }
  if (file.endsWith("go.mod")) return [...text.matchAll(/^(?:require )?\s*([\w.-]+\.[\w./-]+) v\S+$/gm)].map(([, name]) => name!).sort();
  const names = new Set<string>();
  let inside = false;
  for (const line of text.split("\n")) {
    const heading = /^\[(.+)\]\s*$/.exec(line)?.[1];
    if (heading) {
      inside = /dependencies$/.test(heading);
      const one = /dependencies\.([\w-]+)$/.exec(heading)?.[1];
      if (one) names.add(one);
    } else if (inside) {
      const name = /^([\w-]+)\s*[.=]/.exec(line)?.[1];
      if (name) names.add(name);
    }
  }
  return [...names].sort();
}

// Files that a rules file names in backticks, so the rules can't point at something that is gone.
export const named = (text: string) =>
  [...text.matchAll(/`([^`\n]+)`/g)].map(([, t]) => t!).filter((t) => /^[\w.-]+(\/[\w.-]+)+\/?$/.test(t) && !/^(https?:|@|\d)/.test(t));

const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

function git(...args: string[]): string | null {
  const run = Bun.spawnSync(["git", ...args], { cwd: ROOT, stderr: "ignore" });
  return run.success ? run.stdout.toString().trim() : null;
}

// What the files are compared with. GitHub says what main was before a push; on a computer it is origin/main.
function before(): string | null {
  const given = process.env.RULES_BEFORE;
  if (given && git("cat-file", "-e", `${given}^{commit}`) !== null) return given;
  return git("merge-base", "origin/main", "HEAD") || null;
}

function check(settings: Settings): string[] {
  const problems: string[] = [];
  const files = git("ls-files", "-co", "--exclude-standard")!.split("\n").filter((f) => existsSync(join(ROOT, f)) && !isMade(f) && !f.startsWith("scripts/rules"));

  for (const [rule, { files: applies, count, fix }] of Object.entries(counted)) {
    for (const file of files.filter(applies)) {
      const found = count(read(file)), allowed = settings.allowed[rule]?.[file] ?? 0;
      if (found > allowed) problems.push(`${file}: ${rule}, found ${found}, allowed ${allowed}. ${fix}`);
    }
  }

  for (const file of files.filter((f) => /\.([jt]sx?|rs|go|md|css|html|sql)$/.test(f) && !isTest(f)))
    if (hasEmoji(read(file))) problems.push(`${file}: has an emoji. Envi uses none in the product, docs or code.`);

  for (const file of files.filter((f) => /(^|\/)(package\.json|Cargo\.toml|go\.mod)$/.test(f)))
    for (const name of packagesIn(file, read(file)))
      if (!settings.packages[file]?.includes(name)) problems.push(`${file}: ${name} is a new package. Write it without one, or ask the maintainer to add it to scripts/rules.json.`);

  const frozen = settings.frozen.map((p) => new RegExp(p));
  const base = frozen.length ? before() : null;
  if (frozen.length && !base) problems.push("Nothing to compare the frozen files with. Run: git fetch origin main");
  if (base) {
    const then = git("ls-tree", "-r", "--name-only", base)!.split("\n").filter((f) => frozen.some((p) => p.test(f)));
    const changed = then.length ? git("diff", "--name-only", "--no-renames", base, "--", ...then)!.split("\n").filter(Boolean) : [];
    for (const file of changed) problems.push(`${file}: can't change any more, because real data or released apps depend on it. Put it back and add a new file.`);
  }

  const numbers = files.filter((f) => /migrations\/\d+_.*\.sql$/.test(f)).map((f) => `${dirname(f)}/${/(\d+)_[^/]*$/.exec(f)![1]}`);
  for (const n of new Set(numbers.filter((n, i) => numbers.indexOf(n) !== i))) problems.push(`${n}: two migrations have this number.`);

  for (const file of files.filter((f) => /(^|\/)AGENTS\.md$|^\.agent\/.*\.md$/.test(f)))
    for (const path of named(read(file)))
      if (!existsSync(join(ROOT, path))) problems.push(`${file}: names ${path}, which does not exist.`);

  return problems;
}

if (import.meta.main) {
  const problems = check(JSON.parse(read("scripts/rules.json")) as Settings);
  if (problems.length) {
    console.error(problems.map((p) => `- ${p}`).join("\n"));
    console.error(`\n${problems.length} broken rule${problems.length === 1 ? "" : "s"}. Fix the code. Don't raise a number in scripts/rules.json.`);
    process.exit(1);
  }
  console.log("All rules hold.");
}
