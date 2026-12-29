import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/browser",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 3,
  fullyParallel: true,
  reporter: "list",
  use: { channel: "chromium", baseURL: "http://send.localhost:8906", viewport: { width: 390, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] },
  webServer: { command: "bun test/browser/servers.ts", url: "http://127.0.0.1:8905/ready", timeout: 90_000, reuseExistingServer: !process.env.CI, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
});
