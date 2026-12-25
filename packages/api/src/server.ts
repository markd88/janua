import { serve } from "@hono/node-server";
import { cpus, totalmem } from "node:os";
import { createLlmClient } from "./clients/llm/create-llm-client.js";
import { OllamaRuntime } from "./clients/llm/ollama-runtime.js";
import { NewerDatabaseError, openDatabase, OutdatedDatabaseError, type Database } from "./db/database.js";
import { recommendOllamaModel } from "./clients/llm/hardware-util.js";
import { createApp, createServices, type AppDependencies } from "./app.js";
import { ConfigError, loadConfig, type AppConfig } from "./common/config/config.js";
import { logFailure } from "./common/error/log-failure.js";
import { runFirstRunSetup } from "./site/first-run-service.js";

const INSIGHT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

const config = loadConfigOrExit();
const dependencies: AppDependencies = {
  config,
  db: openDatabaseOrExit(config),
  llm: createLlmClient(config.llm),
  requestLogging: true,
};
const services = createServices(dependencies);
const { adminAuthService, conversationService, insightService, jobService, siteService } = services;
const ollamaRuntime = createOllamaRuntime(config.llm);
const hardwareRecommendation = detectHardwareRecommendation();
const adminAccount = adminAuthService.ensureAccount();
const usingDefaultCredentials = adminAuthService.usingDefaultCredentials();

await runFirstRunSetup(siteService, {
  version: config.version,
  isRelease: config.isRelease,
  publicBaseUrl: config.publicBaseUrl || `http://localhost:${config.port}`,
  llmProvider: config.llm.provider,
  ollamaBaseUrl: config.llm.ollamaBaseUrl,
  ollamaModel: config.llm.ollamaModel,
  adminAccount,
  usingDefaultCredentials,
});
startConversationCleanup(config.conversationCleanup);
startInsightCleanup();

const server = serve(
  {
    fetch: createApp(dependencies, services).fetch,
    port: config.port,
  },
  (info) => {
    console.log(`Janua API listening on http://localhost:${info.port}`);
    if (usingDefaultCredentials) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "warn",
          event: "admin.default_credentials",
          message:
            "The Admin password or API key is the default one. Set JANUA_ADMIN_PASSWORD, and JANUA_ADMIN_API_KEY if you use one, before exposing Janua.",
        }),
      );
    }
    if (adminAuthService.hasShortApiKey()) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "warn",
          event: "admin.short_api_key",
          message: "The Admin API key has fewer than 16 characters. Use a long random key, which cannot be guessed.",
        }),
      );
    }
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        event: "agent.config",
        source: config.sourcePath ?? "env/defaults",
        provider: config.llm.provider,
      }),
    );
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        event: "hardware.recommendation",
        ...hardwareRecommendation,
      }),
    );
    if (ollamaRuntime && config.llm.ollamaPrewarm) {
      void ollamaRuntime.prewarm().then((result) => {
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: result.ok ? "info" : "error",
            event: "ollama.prewarm",
            ...result,
          }),
        );
      });
    }
    jobService.start();
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        event: "admin.auth",
        source: adminAccount.source,
      }),
    );
  },
);
stopOnShutdown();

/**
 * Ends the background work. Waits for the lead that is being sent, which the timeout of the webhook client limits to a
 * few seconds, and then ends the process as the signal would without a handler. The same signal once more ends it at
 * once.
 */
function stopOnShutdown(): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, async () => {
      server.close();
      await jobService.stop();
      process.kill(process.pid, signal);
    });
  }
}

function loadConfigOrExit(): AppConfig {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    for (const issue of error.issues) console.error(`Configuration error: ${issue}`);
    process.exit(1);
  }
}

function openDatabaseOrExit({ databasePath, migrationsDir }: AppConfig): Database {
  try {
    return openDatabase(databasePath, { migrationsDir });
  } catch (error) {
    if (!(error instanceof OutdatedDatabaseError || error instanceof NewerDatabaseError)) throw error;
    console.error(`Database error: ${error.message}`);
    process.exit(1);
  }
}

function createOllamaRuntime(llm: AppConfig["llm"]): OllamaRuntime | undefined {
  if (llm.provider !== "ollama") return undefined;
  return new OllamaRuntime({
    baseUrl: llm.ollamaBaseUrl,
    model: llm.ollamaModel,
  });
}

function detectHardwareRecommendation() {
  const profile = {
    cpuCount: Math.max(cpus().length, 1),
    totalMemoryGb: Number((totalmem() / 1024 / 1024 / 1024).toFixed(1)),
  };
  return {
    profile,
    recommendation: recommendOllamaModel(profile),
  };
}

function startConversationCleanup(cleanup: AppConfig["conversationCleanup"]): void {
  if (!cleanup.enabled) return;
  runConversationCleanup();

  if (cleanup.intervalMs <= 0) return;

  const timer = setInterval(() => runConversationCleanup(), cleanup.intervalMs);
  timer.unref?.();
}

function runConversationCleanup(): void {
  const result = conversationService.cleanupExpired(new Date());
  const adminSessionsDeleted = adminAuthService.cleanupExpiredSessions(new Date());
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "conversation.cleanup",
      ...result,
      adminSessionsDeleted,
    }),
  );
}

/** Not turned off or timed by the settings for conversations: Janua promises to keep questions for 30 days only. */
function startInsightCleanup(): void {
  runInsightCleanup();
  setInterval(runInsightCleanup, INSIGHT_CLEANUP_INTERVAL_MS).unref();
}

function runInsightCleanup(): void {
  try {
    const result = insightService.cleanupExpired();
    console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "insight.cleanup", ...result }));
  } catch (error) {
    logFailure("insight.failed", error, { step: "cleanup" });
  }
}
