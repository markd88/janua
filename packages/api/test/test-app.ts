import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { onTestFinished } from "vitest";
import { createApp, type AppDependencies } from "../src/app.js";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { LlmClient } from "../src/clients/llm/llm-types.js";
import { DEFAULT_ADMIN_KEY } from "../src/common/config/config-types.js";
import { loadConfig, type AppConfig } from "../src/common/config/config.js";
import { InMemoryStore, type JanuaStore } from "../src/db/store.js";

export interface TestAppOverrides {
  env?: NodeJS.ProcessEnv;
  /** Replaces whole top-level config fields, for settings that have no environment variable. */
  config?: Partial<AppConfig>;
  llm?: LlmClient;
  store?: JanuaStore;
  notify?: AppDependencies["notify"];
  requestLogging?: boolean;
}

/** Call inside a test: the app gets its own temporary directory, removed when the test ends. */
export function createTestApp(overrides: TestAppOverrides = {}): {
  app: Hono;
  store: JanuaStore;
  config: AppConfig;
} {
  const config = { ...testConfig(overrides.env), ...overrides.config };
  const store = overrides.store ?? new InMemoryStore();
  const app = createApp({
    config,
    store,
    llm: overrides.llm ?? new FakeLlmClient(),
    notify: overrides.notify,
    requestLogging: overrides.requestLogging,
  });
  return { app, store, config };
}

/** Config built only from `env`: its config and data paths point into a fresh temporary directory. */
export function testConfig(env: NodeJS.ProcessEnv = {}): AppConfig {
  const cwd = mkdtempSync(join(tmpdir(), "janua-test-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  return loadConfig(env, { cwd });
}

export function adminHeaders(): Record<string, string> {
  return { "Content-Type": "application/json", Authorization: `Bearer ${DEFAULT_ADMIN_KEY}` };
}
