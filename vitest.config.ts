import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    // Files that need no DOM opt out with `// @vitest-environment node`,
    // which skips building a jsdom window for them.
    environment: "jsdom",
    include: ["ui/__tests__/**/*.test.{ts,tsx}"],
    // Each file runs in a fresh VM context on a reused worker instead of a
    // new process: about 1.1 s for the suite against 2.4 s with forks. The
    // costs: contexts leak some memory on a reused worker (vmMemoryLimit
    // recycles it), and values from Node built-ins fail instanceof checks
    // against the test context's globals (e.g. Uint8Array, Error).
    pool: "vmThreads",
    setupFiles: ["ui/__tests__/setup.ts"],
    // Undo vi.spyOn (e.g. stubPlatform) before each test.
    restoreMocks: true,
  },
});
