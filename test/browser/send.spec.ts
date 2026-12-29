import { readFileSync, writeFileSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";

const SHARE = "http://share.localhost:8906";
let count = 0;
const problems: string[] = [];

const newPerson = () => `ada${test.info().workerIndex}x${Date.now()}${count++}`;
async function signedIn(browser: Browser, name = newPerson()): Promise<Page> {
  const context = await browser.newContext();
  await context.addCookies([{ name: "person", value: name, domain: "127.0.0.1", path: "/" }]);
  const page = await context.newPage();
  watch(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in to send" }).click();
  await expect(page.getByRole("button", { name: "Your account" })).toBeVisible();
  return page;
}
const watch = (page: Page) => {
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(m.text()));
};
async function visitor(browser: Browser, options = {}) {
  const page = await (await browser.newContext(options)).newPage();
  watch(page);
  return page;
}
const inbox = () => `ben${test.info().workerIndex}x${Date.now()}${count++}@birch.example`;
async function makeLink(page: Page) {
  await page.getByRole("button", { name: "Lock it and make a link" }).click();
  await expect(page.getByRole("heading", { name: "Your link is ready" })).toBeVisible({ timeout: 25_000 });
  const link = await page.getByLabel("Link", { exact: true }).inputValue();
  expect(link).toMatch(/^http:\/\/share\.localhost:8906\/s\/[\w-]{22}#[\w-]{43}$/);
  return link;
}
const codeFor = async (email: string) => {
  let code = "";
  await expect(async () => {
    const mails = await (await fetch("http://127.0.0.1:8905/mails")).text();
    code = [...mails.matchAll(new RegExp(`email to ${email.replaceAll(".", "\\.")}\\s+Your code\\s+(\\d{6})`, "g"))].at(-1)?.[1] ?? "";
    expect(code).toMatch(/^\d{6}$/);
  }).toPass();
  return code;
};
async function verify(page: Page, link: string, email: string) {
  await page.goto(link);
  await page.getByLabel("Your email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("Code").fill(await codeFor(email));
  await expect(page.getByRole("button", { name: "Reveal" })).toBeVisible();
}
test.afterEach(() => { expect(problems.splice(0)).toEqual([]); });

test("text, from one person to another", async ({ browser }) => {
  const [ada, ben, email] = [await signedIn(browser), await visitor(browser), inbox()];
  const secret = "maple <img src=x onerror=alert(1)> 🍁";
  await ada.getByLabel("Text", { exact: true }).fill(secret);
  await ada.getByRole("textbox", { name: "Their email" }).fill(email);
  const link = await makeLink(ada);
  await ada.getByRole("button", { name: "Copy" }).click();
  await expect(ada.getByRole("button", { name: "Copied" })).toBeVisible();

  const asked: string[] = [];
  ben.on("request", (r) => asked.push(r.url() + (r.postData() ?? "")));
  await verify(ben, link, email);
  // The secret part has left the address bar, and a reload still works.
  expect(ben.url()).not.toContain("#");
  await ben.reload();
  await ben.getByRole("button", { name: "Reveal" }).click();
  await expect(ben.locator(".shown")).toHaveText(secret);
  expect(await ben.locator("main img").count()).toBe(0);
  expect(asked.join()).not.toContain(link.split("#")[1]!);
  expect(new Set(asked.map((a) => new URL(a.split("{")[0]!).origin))).toEqual(new Set([SHARE]));
  // Neither the sender's cookie nor anything else of the other address.
  expect((await ada.context().cookies(SHARE)).map((c) => c.name)).toEqual([]);

  await ada.getByRole("button", { name: "See details" }).click();
  await expect(ada.locator(".facts").getByText("Opened", { exact: true }).last()).toBeVisible();
  await expect(ada.getByLabel("Link", { exact: true })).toHaveValue(link);
  await expect(ada.getByRole("button", { name: "Replace link" })).toBeDisabled();
  // Once each: another visit ends here.
  const again = await visitor(browser);
  await expect(async () => { await again.goto(link); await expect(again.getByLabel("Your email")).toBeVisible(); }).toPass();
});

test("a login keeps its password covered", async ({ browser }) => {
  const [ada, ben, email] = [await signedIn(browser), await visitor(browser), inbox()];
  await ada.locator(".kinds").getByRole("button", { name: "Login", exact: true }).click();
  await expect(ada.getByRole("radio", { name: /Anyone with the link/ })).toBeDisabled();
  await ada.getByLabel("Website").fill("https://birch.example/login");
  await ada.getByLabel("Username").fill("ben");
  await ada.getByLabel("Password").fill("quiet river 9");
  await ada.getByRole("textbox", { name: "Their email" }).fill(`${email} `);
  const link = await makeLink(ada);
  await verify(ben, link, email);
  await ben.getByRole("button", { name: "Reveal" }).click();
  await expect(ben.getByRole("link", { name: "https://birch.example/login" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(ben.getByText("quiet river 9")).toHaveCount(0);
  await ben.getByRole("button", { name: "Show password" }).click();
  await expect(ben.getByText("quiet river 9")).toBeVisible();
});

test("an .env file, chosen from disk", async ({ browser }) => {
  const [ada, ben, email] = [await signedIn(browser), await visitor(browser), inbox()];
  await ada.locator(".kinds").getByRole("button", { name: ".env", exact: true }).click();
  await ada.locator('input[type="file"]').setInputFiles({ name: ".env", mimeType: "", buffer: Buffer.from('A_KEY="one"\n# note\nB_KEY=two\n') });
  await expect(ada.getByRole("textbox", { name: ".env file" })).toHaveValue(/A_KEY/);
  await ada.getByRole("textbox", { name: "Their email" }).fill(email);
  const link = await makeLink(ada);
  await verify(ben, link, email);
  await ben.getByRole("button", { name: "Reveal" }).click();
  await expect(ben.locator("dt")).toHaveText(["A_KEY", "B_KEY"]);
  await expect(ben.getByText("one", { exact: true })).toHaveCount(0);
  const [download] = await Promise.all([ben.waitForEvent("download"), ben.getByRole("button", { name: "Download" }).click()]);
  expect(readFileSync(await download.path(), "utf8")).toBe('A_KEY="one"\n# note\nB_KEY=two\n');
});

test("a 25 MB file for anyone with the link", async ({ browser }, info) => {
  const [ada, ben] = [await signedIn(browser), await visitor(browser)];
  const file = Buffer.alloc(25 * 1024 * 1024, "maple");
  writeFileSync(info.outputPath("big plan.bin"), file);
  await ada.locator(".kinds").getByRole("button", { name: "File", exact: true }).click();
  await ada.locator('input[type="file"]').setInputFiles(info.outputPath("big plan.bin"));
  await ada.getByRole("radio", { name: /Anyone with the link/ }).check();
  await expect(ada.getByText("Don't use it for passwords.")).toBeVisible();
  const link = await makeLink(ada);
  await ben.goto(link);
  await ben.getByRole("button", { name: "Reveal" }).click();
  await expect(ben.getByText("big plan.bin")).toBeVisible({ timeout: 20_000 });
  const [download] = await Promise.all([ben.waitForEvent("download"), ben.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe("big plan.bin");
  expect(readFileSync(await download.path()).equals(file)).toBe(true);
});

test("replace, unlock, cancel and delete", async ({ browser }) => {
  const name = newPerson();
  const [ada, ben, email] = [await signedIn(browser, name), await visitor(browser), inbox()];
  await ada.getByLabel("Text", { exact: true }).fill("birch");
  await ada.getByRole("textbox", { name: "Their email" }).fill(email);
  await ada.getByLabel("Name (optional)").fill("For Ben");
  const link = await makeLink(ada);
  await ada.getByRole("button", { name: "See details" }).click();
  await ada.getByRole("button", { name: "Replace link" }).click();
  await ada.getByRole("button", { name: "Replace link" }).click();
  await expect(ada.getByLabel("Link", { exact: true })).not.toHaveValue(link);
  const next = await ada.getByLabel("Link", { exact: true }).inputValue();
  await ben.goto(link);
  await expect(ben.getByRole("heading", { name: "This link isn't available" })).toBeVisible();
  await verify(ben, next, email);

  // Another browser of the same person can see it, but doesn't have the link.
  const other = await signedIn(browser, name);
  await other.goto(ada.url());
  await expect(other.getByText("Only the browser that made this has the link.")).toBeVisible();

  await ada.reload();
  await ada.getByRole("combobox", { name: "End it" }).selectOption({ label: "7 days from now" });
  await expect(ada.getByText("You changed when it ends")).toBeVisible();
  await ada.getByRole("button", { name: "Cancel it" }).click();
  await ada.getByRole("button", { name: "Cancel it" }).click();
  await expect(ada.getByText("You cancelled it")).toBeVisible();
  await ben.getByRole("button", { name: "Reveal" }).click();
  await expect(ben.getByRole("heading", { name: "This link isn't available" })).toBeVisible();
  await ada.getByRole("button", { name: "Delete" }).click();
  await ada.getByRole("button", { name: "Delete" }).click();
  await expect(ada.getByRole("heading", { name: "What do you want to send?" })).toBeVisible();
});

test("what was sent can be saved to Vault", async ({ browser }) => {
  const [ada, ben, email] = [await signedIn(browser), await visitor(browser), inbox()];
  await ada.locator(".kinds").getByRole("button", { name: "Login" }).click();
  await ada.getByLabel("Website").fill("https://birch.example/login");
  await ada.getByLabel("Username").fill("ben");
  await ada.getByLabel("Password").fill("quiet river 9");
  await ada.getByRole("textbox", { name: "Their email" }).fill(email);
  await verify(ben, await makeLink(ada), email);
  await ben.getByRole("button", { name: "Reveal" }).click();
  await ben.context().route("http://vault.localhost:8892/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>Vault</title>" }));
  const [vault] = await Promise.all([ben.waitForEvent("popup"), ben.getByRole("button", { name: "Save to Vault" }).click()]);
  await vault.waitForURL(/vault\.localhost/);
  const [, id, key] = /^http:\/\/vault\.localhost:8892\/#save=([\w-]{22})\.([\w-]{43})$/.exec(vault.url())!;
  expect(await vault.evaluate(() => window.opener)).toBeNull();
  // Vault's server collects it once, and only the key in the address opens it.
  const collect = () => ben.request.post(`${SHARE}/api/handovers/${id}`);
  const box = Buffer.from((await (await collect()).json()).box, "base64url");
  const opener = await crypto.subtle.importKey("raw", Buffer.from(key!, "base64url"), "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.subarray(0, 12), additionalData: new TextEncoder().encode(`envi-send|handover|v1|${id}`) }, opener, box.subarray(12));
  expect(JSON.parse(new TextDecoder().decode(plain))).toMatchObject({ type: "login", name: "birch.example", username: "ben", password: "quiet river 9" });
  expect((await collect()).status()).toBe(404);
});

test("on a desk: a dropped file, the keyboard, and the table beside one send", async ({ browser }) => {
  const ada = await signedIn(browser);
  await ada.setViewportSize({ width: 1280, height: 800 });
  await expect(ada.getByRole("heading", { name: "What do you want to send?" })).toBeVisible();
  const drop = (name: string, text: string) => ada.evaluate(([n, t]) => { const data = new DataTransfer(); data.items.add(new File([t!], n!)); window.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true })); }, [name, text]);
  await drop(".env.local", "A=1\nB=2\n");
  await expect(ada.getByText("2 values")).toBeVisible();
  await drop("plan.txt", "maple");
  await expect(ada.getByText("plan.txt")).toBeVisible();
  await ada.getByRole("radio", { name: /Anyone with the link/ }).check();
  await ada.getByLabel("Name (optional)").fill("The plan");
  await ada.keyboard.press("ControlOrMeta+Enter");
  await expect(ada.getByRole("heading", { name: "Your link is ready" })).toBeVisible();
  await expect(ada.getByText("Anyone with the link", { exact: true })).toBeVisible();
  await ada.getByRole("button", { name: "Sent", exact: true }).click();
  await ada.getByLabel("Search").fill("nothing like it");
  await expect(ada.getByText("Nothing found")).toBeVisible();
  await ada.getByLabel("Search").fill("plan");
  await ada.getByRole("button", { name: /The plan/ }).first().click();
  // Both are there at once, and the table uses the room it has.
  await expect(ada.getByRole("heading", { name: "The plan" })).toBeVisible();
  await expect(ada.getByLabel("Search")).toBeVisible();
  const [row, side] = [await ada.locator(".list li").first().boundingBox(), await ada.locator(".side").boundingBox()];
  expect(row!.width).toBeGreaterThan(side!.width - 40);
  await ada.getByRole("button", { name: "Ended" }).click();
  await expect(ada.getByText("Nothing found")).toBeVisible();
});

test("wrong turns are explained", async ({ browser }) => {
  const [ada, ben, email] = [await signedIn(browser), await visitor(browser), inbox()];
  await ada.getByRole("button", { name: "Lock it and make a link" }).click();
  await expect(ada.getByRole("alert")).toHaveText("Write something to send first.");
  await ada.getByLabel("Text", { exact: true }).fill("oak");
  await ada.getByRole("button", { name: "Lock it and make a link" }).click();
  await expect(ada.getByRole("alert")).toHaveText("Add the email of at least one person.");
  await ada.getByRole("textbox", { name: "Their email" }).fill("nope");
  await ada.getByRole("button", { name: "Lock it and make a link" }).click();
  await expect(ada.getByRole("alert")).toHaveText('"nope" isn\'t an email address.');
  await ada.getByRole("textbox", { name: "Their email" }).fill(email);
  const link = await makeLink(ada);

  await ben.goto(link.split("#")[0]!);
  await expect(ben.getByRole("heading", { name: "This link is incomplete" })).toBeVisible();
  // Right length, wrong secret.
  await ben.goto("about:blank");
  await verify(ben, `${link.slice(0, -5)}AAAAA`, email);
  await ben.getByRole("button", { name: "Reveal" }).click();
  await expect(ben.getByRole("heading", { name: "This can't be opened" })).toBeVisible();

  const eve = await visitor(browser);
  await eve.goto(link);
  await eve.getByLabel("Your email").fill("eve@oak.example");
  await eve.getByRole("button", { name: "Email me a code" }).click();
  await eve.getByLabel("Code").fill("123456");
  await expect(eve.getByRole("alert")).toHaveText("That code isn't right. You can try 4 more times.");
  await expect(eve.getByLabel("Code")).toHaveValue("");
});

test("each address has its own pages and strict headers", async ({ request }) => {
  const page = await request.get(`${SHARE}/s/${"a".repeat(22)}`);
  expect(page.status()).toBe(200);
  expect(page.headers()["content-security-policy"]).toContain("default-src 'none'; script-src 'self'");
  expect(page.headers()).toMatchObject({ "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "cache-control": "no-store", "x-robots-tag": "noindex" });
  for (const path of [`${SHARE}/s/${"a".repeat(22)}`, "/new"]) expect((await request.head(path)).status()).toBe(200);
  for (const path of ["/", "/new", "/sends/abc"]) {
    const reply = await request.get(path);
    expect([reply.status(), reply.headers()["cache-control"]]).toEqual([200, "no-store"]);
    expect(reply.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  }
  for (const path of [`/s/${"a".repeat(22)}`, `/api/s/${"a".repeat(22)}`, "/nothing"]) expect((await request.get(path)).status()).toBe(404);
  for (const path of ["/new", "/api/sends", "/session"]) expect((await request.get(SHARE + path)).status()).toBe(404);
});

test("signing out forgets the links in this browser", async ({ browser }) => {
  const ada = await signedIn(browser);
  await ada.getByLabel("Text", { exact: true }).fill("elm");
  await ada.getByRole("radio", { name: /Anyone with the link/ }).check();
  await makeLink(ada);
  expect(await ada.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual(["envi-send"]);
  await ada.getByRole("button", { name: "Your account" }).click();
  await ada.getByRole("button", { name: "Sign out" }).click();
  await ada.getByRole("button", { name: "Sign out" }).click();
  await expect(ada.getByRole("link", { name: "Sign in to send" })).toBeVisible();
  expect(await ada.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
});
