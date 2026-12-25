import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { onTestFinished } from "vitest";
import { createApp, createServices, type AppDependencies, type AppServices } from "../src/app.js";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { LlmClient } from "../src/clients/llm/llm-types.js";
import type { Prompts } from "../src/chat/prompt-templates.js";
import { loadConfig, type AppConfig } from "../src/common/config/config.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { createJobDao } from "../src/job/job-dao.js";
import { createJobService } from "../src/job/job-service.js";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { createKnowledgeService, type KnowledgeService } from "../src/knowledge/knowledge-service.js";
import { createPassageDao } from "../src/knowledge/passage-dao.js";
import { createRetrievalService } from "../src/knowledge/retrieval-service.js";
import { createSourceDao } from "../src/knowledge/source-dao.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { FakeCrawler } from "./fake-crawler.js";

export const TEST_ADMIN_API_KEY = "test-admin-api-key";

export interface TestAppOverrides {
  /** The Admin API key is `TEST_ADMIN_API_KEY` unless set here. An empty string means that there is none. */
  env?: NodeJS.ProcessEnv;
  /** Replaces whole top-level config fields, for settings that have no environment variable. */
  config?: Partial<AppConfig>;
  /** The stored address for leads. An empty string stands for one that was removed. Unset, nothing is stored. */
  webhookUrl?: string;
  /** What is stored of the assistant's settings. The rest has its default. Unset, nothing is stored. */
  assistantSettings?: { prompts?: Partial<Prompts>; triggerWords?: string[]; dailyAnswerLimit?: number | null };
  llm?: LlmClient;
  db?: Database;
  notify?: AppDependencies["notify"];
  jobClock?: AppDependencies["jobClock"];
  now?: AppDependencies["now"];
  monotonicNow?: AppDependencies["monotonicNow"];
  /** A crawler that never finishes unless set here, so that no test reaches the network. */
  crawler?: AppDependencies["crawler"];
  requestLogging?: boolean;
}

/**
 * Call inside a test: the app gets its own temporary directory, removed when the test ends.
 * Background work runs, as on a server that has started.
 * The database is in memory unless given, and its site token is `dev-site-token` unless it already has one.
 */
export function createTestApp(overrides: TestAppOverrides = {}): {
  app: Hono;
  db: Database;
  services: AppServices;
  config: AppConfig;
} {
  const config = {
    ...testConfig({ JANUA_ADMIN_API_KEY: TEST_ADMIN_API_KEY, ...overrides.env }),
    ...overrides.config,
  };
  const db = overrides.db ?? openDatabase(":memory:");
  const settings = createSettingsDao(db);
  if (!settings.get("site_token")) settings.set("site_token", "dev-site-token");
  const { webhookUrl, assistantSettings } = overrides;
  if (webhookUrl !== undefined) settings.set("lead.notifications", JSON.stringify({ webhookUrl }));
  if (assistantSettings) settings.set("assistant.settings", JSON.stringify(assistantSettings));

  const dependencies: AppDependencies = {
    config,
    db,
    llm: overrides.llm ?? new FakeLlmClient(),
    notify: overrides.notify,
    jobClock: overrides.jobClock,
    now: overrides.now,
    monotonicNow: overrides.monotonicNow,
    crawler: overrides.crawler ?? new FakeCrawler(),
    requestLogging: overrides.requestLogging,
  };
  const services = createServices(dependencies);
  const app = createApp(dependencies, services);
  services.jobService.start();
  onTestFinished(() => void services.jobService.stop());
  return { app, db, services, config };
}

/** A knowledge service on a new in-memory database that holds the demo content. */
export function createDemoKnowledgeService(): KnowledgeService {
  const db = openDatabase(":memory:");
  const knowledgeDao = createKnowledgeDao(db);
  const passageDao = createPassageDao(db);
  const sourceDao = createSourceDao(db);
  const knowledgeService = createKnowledgeService({
    businessInfoDao: createBusinessInfoDao(db),
    knowledgeDao,
    sourceDao,
    passageDao,
    retrievalService: createRetrievalService({
      ...{ knowledgeDao, passageDao, sourceDao },
      jobService: createJobService({ jobDao: createJobDao(db) }),
      llm: new FakeLlmClient(),
    }),
  });
  knowledgeService.ensureDemoContent();
  return knowledgeService;
}

/** Config built only from `env`: its config and data paths point into a fresh temporary directory. */
export function testConfig(env: NodeJS.ProcessEnv = {}): AppConfig {
  const cwd = mkdtempSync(join(tmpdir(), "janua-test-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  return loadConfig(env, { cwd });
}

export function adminHeaders(): Record<string, string> {
  return { "Content-Type": "application/json", Authorization: `Bearer ${TEST_ADMIN_API_KEY}` };
}
