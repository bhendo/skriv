import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// Each checkout serves e2e from its own port, derived from its path, so
// runs in parallel worktrees never share a dev server: a reused server
// would test another checkout's code (#145). E2E_PORT overrides it. A
// collision fails loudly instead, since an existing server is never reused.
const checkout = fileURLToPath(new URL("..", import.meta.url));
const port =
  Number(process.env.E2E_PORT) ||
  15000 + (createHash("sha256").update(checkout).digest().readUInt16BE(0) % 1000);
const url = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: url,
    headless: true,
    launchOptions: {
      slowMo: Number(process.env.SLOWMO) || 0,
    },
  },
  webServer: {
    command: `pnpm dev --port ${port}`,
    url,
    reuseExistingServer: false,
    cwd: "..",
  },
});
