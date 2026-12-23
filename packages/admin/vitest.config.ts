import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, which sets the root to src/ for the build.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
    restoreMocks: true,
  },
});
