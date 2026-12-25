import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, which sets the root to src/ for the build.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
    restoreMocks: true,
    // Above the 5 seconds a test may wait for the page, see test/setup.ts.
    testTimeout: 15_000,
  },
});
