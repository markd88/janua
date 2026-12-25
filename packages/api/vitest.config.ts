import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Worker threads load their file with Node.js, not with vitest, and inherit this. As with `tsx` in development.
    execArgv: ["--import", "tsx"],
  },
});
