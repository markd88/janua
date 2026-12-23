import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_PROMPT_TEMPLATES } from "../src/common/config/prompt-templates.js";
import { ConfigError, loadConfig } from "../src/common/config/config.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "janua-config-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function writeAgentConfig(content: unknown): string {
  const path = join(dir, "agent-config.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

function issuesOf(env: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(env, { cwd: dir });
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  throw new Error("expected loadConfig to fail");
}

describe("loadConfig", () => {
  test("defaults match the documented quickstart", () => {
    const config = loadConfig({});

    expect(config.port).toBe(3000);
    expect(config.llm.provider).toBe("fake");
    expect(config.admin.apiKey).toBe("admin-key");
    expect(config.admin.usingDefaultCredentials).toBe(true);
    expect(config.chatRateLimit.max).toBe(10);
  });

  test("fills the remaining defaults and bases relative paths on cwd", () => {
    const config = loadConfig({}, { cwd: dir });

    expect(config).toMatchObject({
      production: false,
      dataDir: join(dir, "data"),
      databasePath: join(dir, "data/janua.db"),
      publicBaseUrl: "",
      allowedOrigins: ["*"],
      securityHeadersEnabled: true,
      rateLimit: { enabled: true, windowMs: 60_000, max: 60, trustProxy: false, maxBuckets: 10_000 },
      chatRateLimit: { enabled: true, windowMs: 60_000, max: 10, trustProxy: false, maxBuckets: 10_000 },
      adminRateLimit: { enabled: true, windowMs: 60_000, max: 120, trustProxy: false, maxBuckets: 10_000 },
      llm: {
        ollamaBaseUrl: "http://localhost:11434",
        ollamaModel: "llama3.2:3b",
        ollamaPrewarm: true,
        openaiBaseUrl: "https://api.openai.com/v1",
        openaiModel: "gpt-4o-mini",
      },
      leadCapture: { webhookUrl: "" },
      prompts: DEFAULT_PROMPT_TEMPLATES,
      trace: { enabled: false, raw: false },
      conversationCleanup: { enabled: true, intervalMs: 3_600_000 },
      staticDirs: {},
    });
    expect(config.leadCapture.triggerWords).toContain("pricing");
    expect(config.sourcePath).toBeUndefined();
  });

  test("reads environment variables", () => {
    const config = loadConfig(
      {
        NODE_ENV: "production",
        PORT: "8080",
        JANUA_DB_PATH: "/srv/janua/db.sqlite",
        JANUA_PUBLIC_BASE_URL: "https://janua.example/",
        JANUA_ALLOWED_ORIGINS: "https://a.example/, https://b.example",
        JANUA_RATE_LIMIT_MAX: "5",
        JANUA_TRUST_PROXY: "true",
        JANUA_SECURITY_HEADERS_ENABLED: "false",
        JANUA_ADMIN_API_KEY: "api-secret",
        JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/env",
        JANUA_INTENT_TRIGGER_WORDS: "demo, quote",
        JANUA_AGENT_TRACE: "1",
        JANUA_ADMIN_DIST_DIR: "/srv/admin",
        JANUA_MIGRATIONS_DIR: "/srv/migrations",
      },
      { cwd: dir },
    );

    expect(config).toMatchObject({
      production: true,
      port: 8080,
      dataDir: "/srv/janua",
      databasePath: "/srv/janua/db.sqlite",
      publicBaseUrl: "https://janua.example",
      allowedOrigins: ["https://a.example", "https://b.example"],
      securityHeadersEnabled: false,
      rateLimit: { max: 5, trustProxy: true },
      chatRateLimit: { max: 5 },
      admin: { apiKey: "api-secret" },
      leadCapture: { webhookUrl: "https://hooks.example/env", triggerWords: ["demo", "quote"] },
      trace: { enabled: true, raw: false },
      staticDirs: { admin: "/srv/admin" },
      migrationsDir: "/srv/migrations",
    });
  });

  test("never reads process.env", () => {
    vi.stubEnv("JANUA_ADMIN_API_KEY", "from-process");
    vi.stubEnv("JANUA_LLM_PROVIDER", "ollama");

    const config = loadConfig({}, { cwd: dir });

    expect(config.admin.apiKey).toBe("admin-key");
    expect(config.llm.provider).toBe("fake");
  });

  test("empty-string variables count as unset", () => {
    const config = loadConfig({ JANUA_ADMIN_PASSWORD: "", JANUA_LEAD_WEBHOOK_URL: "", OPENAI_API_KEY: "" });

    expect(config.admin.usingDefaultCredentials).toBe(true);
    expect(config.leadCapture.webhookUrl).toBe("");
  });

  test("a non-numeric number fails and names the variable", () => {
    expect(() => loadConfig({ JANUA_RATE_LIMIT_MAX: "lots" })).toThrow(/JANUA_RATE_LIMIT_MAX/);
  });

  test("an unknown provider fails and lists the valid ones", () => {
    expect(() => loadConfig({ JANUA_LLM_PROVIDER: "claude" })).toThrow(/fake.*ollama.*openai/);
  });

  test("openai without a key fails", () => {
    expect(() => loadConfig({ JANUA_LLM_PROVIDER: "openai" })).toThrow(/OPENAI_API_KEY/);
  });

  test("openai with a key succeeds", () => {
    const config = loadConfig({ JANUA_LLM_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" }, { cwd: dir });

    expect(config.llm).toMatchObject({ provider: "openai", openaiApiKey: "sk-test" });
  });

  test("reports every problem at once", () => {
    const path = writeAgentConfig({ leadCapture: { triggerWords: "price" } });

    const issues = issuesOf({
      PORT: "99999",
      JANUA_TRUST_PROXY: "yes",
      JANUA_LLM_PROVIDER: "openai",
      JANUA_AGENT_CONFIG_PATH: path,
    });

    expect(issues).toHaveLength(4);
    expect(issues.join("\n")).toMatch(/PORT/);
    expect(issues.join("\n")).toMatch(/JANUA_TRUST_PROXY/);
    expect(issues.join("\n")).toMatch(/OPENAI_API_KEY/);
    expect(issues.join("\n")).toMatch(/leadCapture\.triggerWords/);
  });

  test("malformed agent-config.json fails and names the file", () => {
    const path = writeAgentConfig("{ not json");

    expect(() => loadConfig({ JANUA_AGENT_CONFIG_PATH: path })).toThrow(new RegExp(path));
  });

  test("a malformed agent-config.json does not echo its contents", () => {
    const path = writeAgentConfig('{ "admin": { "password": hunter2 } }');

    expect(issuesOf({ JANUA_AGENT_CONFIG_PATH: path }).join("\n")).not.toContain("hunter2");
  });

  test("wrong-typed agent-config field fails and names the field", () => {
    const path = writeAgentConfig({ leadCapture: { triggerWords: "price" } });

    expect(() => loadConfig({ JANUA_AGENT_CONFIG_PATH: path })).toThrow(/leadCapture\.triggerWords/);
  });

  test("an unknown provider in agent-config fails and names the field", () => {
    const path = writeAgentConfig({ llm: { provider: "claude" } });

    expect(issuesOf({ JANUA_AGENT_CONFIG_PATH: path }).join("\n")).toMatch(/llm\.provider.*fake.*ollama.*openai/);
  });

  test("agent-config.json in the config directory wins over environment variables", () => {
    mkdirSync(join(dir, "config"));
    const path = join(dir, "config/agent-config.json");
    writeFileSync(
      path,
      JSON.stringify({
        llm: { provider: "ollama", ollamaBaseUrl: "http://ollama.internal:11434", ollamaModel: "qwen2.5:7b" },
        leadCapture: { triggerWords: ["book demo"], webhookUrl: "https://hooks.example/file", leadForm: {} },
        prompts: { "prompt.system": "Internal prompt for {{business_name}}." },
      }),
    );

    const config = loadConfig(
      { JANUA_LLM_PROVIDER: "fake", JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/env" },
      { cwd: dir },
    );

    expect(config.sourcePath).toBe(path);
    expect(config.llm).toMatchObject({
      provider: "ollama",
      ollamaBaseUrl: "http://ollama.internal:11434",
      ollamaModel: "qwen2.5:7b",
    });
    expect(config.leadCapture).toEqual({ triggerWords: ["book demo"], webhookUrl: "https://hooks.example/file" });
    expect(config.prompts["prompt.system"]).toBe("Internal prompt for {{business_name}}.");
    expect(config.prompts["prompt.handoff"]).toBe(DEFAULT_PROMPT_TEMPLATES["prompt.handoff"]);
  });

  test("empty strings in agent-config.json count as unset", () => {
    const path = writeAgentConfig({ admin: { password: "" }, leadCapture: { webhookUrl: "" } });

    const config = loadConfig(
      { JANUA_AGENT_CONFIG_PATH: path, JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/env" },
      { cwd: dir },
    );

    expect(config.admin.password).toBe("");
    expect(config.leadCapture.webhookUrl).toBe("https://hooks.example/env");
  });

  test("the old variable names are ignored", () => {
    expect(loadConfig({ ADMIN_API_KEY: "old" }).admin.apiKey).toBe("admin-key");
    expect(loadConfig({ LEAD_WEBHOOK_URL: "https://old.example" }).leadCapture.webhookUrl).toBe("");
  });

  test("uses the admin key file, and the environment variable over it", () => {
    mkdirSync(join(dir, "data"));
    writeFileSync(join(dir, "data/admin-key"), "file-key\n");
    writeFileSync(join(dir, "other-key"), "other-file-key\n");

    expect(loadConfig({}, { cwd: dir }).admin.apiKey).toBe("file-key");
    expect(loadConfig({ JANUA_ADMIN_KEY_FILE: join(dir, "other-key") }, { cwd: dir }).admin.apiKey).toBe(
      "other-file-key",
    );
    expect(loadConfig({ JANUA_ADMIN_API_KEY: "env-key" }, { cwd: dir }).admin.apiKey).toBe("env-key");
  });

  test("environment admin credentials win over the agent-config password", () => {
    const path = writeAgentConfig({ admin: { password: "file-password" } });
    const base = { JANUA_AGENT_CONFIG_PATH: path };

    expect(loadConfig(base, { cwd: dir }).admin.password).toBe("file-password");
    expect(loadConfig({ ...base, JANUA_ADMIN_PASSWORD: "env-password" }, { cwd: dir }).admin.password).toBe(
      "env-password",
    );
    expect(loadConfig({ ...base, JANUA_ADMIN_PASSWORD_HASH: "scrypt:a:b" }, { cwd: dir }).admin.passwordHash).toBe(
      "scrypt:a:b",
    );
  });

  test("default credentials are reported while either the password or the API key is the default", () => {
    const usingDefaults = (env: NodeJS.ProcessEnv) => loadConfig(env, { cwd: dir }).admin.usingDefaultCredentials;

    expect(usingDefaults({ JANUA_ADMIN_PASSWORD: "strong-password" })).toBe(true);
    expect(usingDefaults({ JANUA_ADMIN_API_KEY: "api-secret" })).toBe(true);
    expect(usingDefaults({ JANUA_ADMIN_API_KEY: "api-secret", JANUA_ADMIN_PASSWORD: "admin-key" })).toBe(true);
    expect(usingDefaults({ JANUA_ADMIN_API_KEY: "api-secret", JANUA_ADMIN_PASSWORD: "strong-password" })).toBe(false);
    expect(usingDefaults({ JANUA_ADMIN_API_KEY: "api-secret", JANUA_ADMIN_PASSWORD_HASH: "scrypt:a:b" })).toBe(false);
  });
});
