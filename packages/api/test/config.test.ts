import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { hashPassword } from "../src/admin-auth/password-util.js";
import { DEFAULT_PROMPT_TEMPLATES } from "../src/common/config/prompt-templates.js";
import { ConfigError, loadConfig } from "../src/common/config/config.js";

// The format of a scrypt hash: 64 bytes as base64url.
const PASSWORD_HASH = `scrypt:salt:${"a".repeat(86)}`;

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

function readRepositoryFile(path: string): string {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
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
    const config = loadConfig({}, { cwd: dir });

    expect(config.port).toBe(3000);
    expect(config.llm.provider).toBe("fake");
    expect(config.admin.apiKey).toBeUndefined();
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
      adminLoginRateLimit: { enabled: true, windowMs: 60_000, max: 10, trustProxy: false, maxBuckets: 10_000 },
      llm: {
        ollamaBaseUrl: "http://localhost:11434",
        ollamaModel: "llama3.2:3b",
        ollamaPrewarm: true,
        openaiBaseUrl: "https://api.openai.com/v1",
        openaiModel: "gpt-4o-mini",
      },
      crawl: { maxPages: 50, allowPrivateNetwork: false },
      leadCapture: { webhookUrl: "", webhookAllowPrivateNetwork: false },
      prompts: DEFAULT_PROMPT_TEMPLATES,
      trace: { enabled: false, raw: false },
      conversationCleanup: { enabled: true, intervalMs: 3_600_000 },
      staticDirs: {},
    });
    expect(config.leadCapture.triggerWords).toContain("pricing");
    expect(config.sourcePath).toBeUndefined();
    // Each provider has its own default.
    expect(config.llm.embeddingModel).toBeUndefined();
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
        JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX: "3",
        JANUA_TRUST_PROXY: "true",
        JANUA_SECURITY_HEADERS_ENABLED: "false",
        JANUA_ADMIN_API_KEY: "api-secret",
        JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/env",
        JANUA_INTENT_TRIGGER_WORDS: "demo, quote",
        JANUA_EMBEDDING_MODEL: "all-minilm",
        JANUA_SEARCH_MIN_SIMILARITY: "0.6",
        JANUA_CRAWL_MAX_PAGES: "500",
        JANUA_CRAWL_ALLOW_PRIVATE_NETWORK: "true",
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
      adminLoginRateLimit: { max: 3, trustProxy: true },
      admin: { apiKey: "api-secret" },
      leadCapture: { webhookUrl: "https://hooks.example/env", triggerWords: ["demo", "quote"] },
      llm: { embeddingModel: "all-minilm" },
      search: { minSimilarity: 0.6 },
      crawl: { maxPages: 500, allowPrivateNetwork: true },
      trace: { enabled: true, raw: false },
      staticDirs: { admin: "/srv/admin" },
      migrationsDir: "/srv/migrations",
    });
  });

  test("never reads process.env", () => {
    vi.stubEnv("JANUA_ADMIN_API_KEY", "from-process");
    vi.stubEnv("JANUA_LLM_PROVIDER", "ollama");

    const config = loadConfig({}, { cwd: dir });

    expect(config.admin.apiKey).toBeUndefined();
    expect(config.llm.provider).toBe("fake");
  });

  test("the empty variables that Docker Compose passes count as unset", () => {
    const names = [...readRepositoryFile("docker-compose.yml").matchAll(/^ +(\w+): "\$\{\1:-\}"$/gm)].map(
      ([, name]) => name,
    );
    expect(names).toEqual(
      expect.arrayContaining([
        "JANUA_ADMIN_PASSWORD",
        "JANUA_ADMIN_RATE_LIMIT_MAX",
        "JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX",
        "JANUA_SECURITY_HEADERS_ENABLED",
        "JANUA_EMBEDDING_MODEL",
        "JANUA_SEARCH_MIN_SIMILARITY",
        "JANUA_CRAWL_MAX_PAGES",
        "JANUA_CRAWL_ALLOW_PRIVATE_NETWORK",
        "JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK",
      ]),
    );

    const config = loadConfig(Object.fromEntries(names.map((name) => [name, ""])), { cwd: dir });

    expect(config).toEqual(loadConfig({}, { cwd: dir }));
  });

  test("a variable that holds only spaces counts as unset", () => {
    const config = loadConfig({ PORT: " ", JANUA_AGENT_TRACE: "  " }, { cwd: dir });

    expect(config).toEqual(loadConfig({}, { cwd: dir }));
  });

  test("a password hash in the wrong format fails and names the variable, without echoing it", () => {
    for (const hash of ["hunter2", "scrypt:salt", "scrypt:salt:tooshort", "bcrypt:salt:" + "a".repeat(86)]) {
      const issues = issuesOf({ JANUA_ADMIN_PASSWORD_HASH: hash });
      expect(issues).toEqual([expect.stringMatching(/^JANUA_ADMIN_PASSWORD_HASH: must /)]);
      expect(issues[0]).not.toContain(hash);
    }
  });

  test("accepts the password hashes that the server makes", () => {
    const hash = hashPassword("strong-password");

    expect(loadConfig({ JANUA_ADMIN_PASSWORD_HASH: hash }, { cwd: dir }).admin.passwordHash).toBe(hash);
  });

  test.each(["not a url", "janua.example.com", "localhost:3000", "ftp://janua.example"])(
    "the public URL %s fails and names the variable",
    (url) => {
      expect(issuesOf({ JANUA_PUBLIC_BASE_URL: url })).toEqual([
        "JANUA_PUBLIC_BASE_URL: must be a URL that starts with http:// or https://",
      ]);
    },
  );

  test.each(["not a url", "ftp://hooks.example/lead", "http://localhost/lead", "http://10.0.0.1/lead"])(
    "the webhook URL %s fails and names the variable or the field",
    (url) => {
      const path = writeAgentConfig({ leadCapture: { webhookUrl: url } });

      expect(issuesOf({ JANUA_LEAD_WEBHOOK_URL: url, JANUA_AGENT_CONFIG_PATH: path })).toEqual([
        expect.stringMatching(/^JANUA_LEAD_WEBHOOK_URL: /),
        expect.stringContaining("agent-config.json: leadCapture.webhookUrl: "),
      ]);
    },
  );

  test.each(["http://localhost:5678/lead", "http://127.0.0.1:5678/lead", "http://100.64.0.1/lead"])(
    "the webhook URL %s needs the setting for private addresses, which the error names",
    (url) => {
      const setting = "JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK";
      const path = writeAgentConfig({ leadCapture: { webhookUrl: url } });

      for (const env of [{ JANUA_LEAD_WEBHOOK_URL: url }, { JANUA_AGENT_CONFIG_PATH: path }]) {
        expect(issuesOf(env)).toEqual([expect.stringContaining(setting)]);
        expect(issuesOf({ ...env, [setting]: "false" })).toEqual([expect.stringContaining(setting)]);
        expect(loadConfig({ ...env, [setting]: "true" }, { cwd: dir }).leadCapture).toMatchObject({
          webhookUrl: url,
          webhookAllowPrivateNetwork: true,
        });
      }
    },
  );

  test("a webhook URL with credentials fails without echoing them", () => {
    for (const url of ["https://bob:hunter2@hooks.example/lead", "https://hunter2@hooks.example/lead"]) {
      const path = writeAgentConfig({ leadCapture: { webhookUrl: url } });
      const issues = issuesOf({ JANUA_LEAD_WEBHOOK_URL: url, JANUA_AGENT_CONFIG_PATH: path });

      expect(issues).toEqual([
        "JANUA_LEAD_WEBHOOK_URL: Lead webhook URL must not contain a username or password",
        `${path}: leadCapture.webhookUrl: Lead webhook URL must not contain a username or password`,
      ]);
    }
  });

  test.each(["http://n8n:5678/webhook/lead", "http://host.docker.internal:5678/webhook/lead"])(
    "accepts the webhook URL %s of a service near the container",
    (url) => {
      expect(loadConfig({ JANUA_LEAD_WEBHOOK_URL: url }, { cwd: dir }).leadCapture.webhookUrl).toBe(url);
    },
  );

  test.each([
    [{ leadcapture: {} }, "leadcapture"],
    [{ admin: { pasword: "x" } }, "pasword"],
    [{ llm: { model: "gpt" } }, "model"],
    [{ leadCapture: { webhookURL: "https://hooks.example" } }, "webhookURL"],
    [{ prompts: { "prompt.sytem": "Hello" } }, "prompt.sytem"],
  ])("a misspelled agent-config.json key fails and is named: %j", (content, key) => {
    const issues = issuesOf({ JANUA_AGENT_CONFIG_PATH: writeAgentConfig(content) });

    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain(key);
  });

  test("the example agent-config.json is valid", () => {
    const path = writeAgentConfig(readRepositoryFile("config/agent-config.example.json"));

    expect(loadConfig({ JANUA_AGENT_CONFIG_PATH: path }, { cwd: dir }).sourcePath).toBe(path);
  });

  test("a non-numeric number fails and names the variable", () => {
    expect(() => loadConfig({ JANUA_RATE_LIMIT_MAX: "lots" }, { cwd: dir })).toThrow(/JANUA_RATE_LIMIT_MAX/);
  });

  test.each(["0", "-1", "lots"])("a login limit of %s fails and names the variable", (value) => {
    expect(() => loadConfig({ JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX: value }, { cwd: dir })).toThrow(
      /JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX/,
    );
  });

  test.each(["0", "501", "many"])("a page limit of %s fails and names the variable", (value) => {
    expect(issuesOf({ JANUA_CRAWL_MAX_PAGES: value })).toEqual([
      "JANUA_CRAWL_MAX_PAGES: must be a whole number from 1 to 500",
    ]);
  });

  test.each(["0", "0.42", "1"])("accepts a minimum similarity of %s", (value) => {
    expect(loadConfig({ JANUA_SEARCH_MIN_SIMILARITY: value }, { cwd: dir }).search.minSimilarity).toBe(Number(value));
  });

  test.each(["1.1", "-0.1", "35%", "0x1", "high"])(
    "a minimum similarity of %s fails and names the variable",
    (value) => {
      expect(issuesOf({ JANUA_SEARCH_MIN_SIMILARITY: value })).toEqual([
        "JANUA_SEARCH_MIN_SIMILARITY: must be a number from 0 to 1",
      ]);
    },
  );

  test("an unknown provider fails and lists the valid ones", () => {
    expect(() => loadConfig({ JANUA_LLM_PROVIDER: "claude" }, { cwd: dir })).toThrow(/fake.*ollama.*openai/);
  });

  test("openai without a key fails", () => {
    expect(() => loadConfig({ JANUA_LLM_PROVIDER: "openai" }, { cwd: dir })).toThrow(/OPENAI_API_KEY/);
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

    expect(() => loadConfig({ JANUA_AGENT_CONFIG_PATH: path }, { cwd: dir })).toThrow(new RegExp(path));
  });

  test("a malformed agent-config.json does not echo its contents", () => {
    const path = writeAgentConfig('{ "admin": { "password": hunter2 } }');

    expect(issuesOf({ JANUA_AGENT_CONFIG_PATH: path }).join("\n")).not.toContain("hunter2");
  });

  test("wrong-typed agent-config field fails and names the field", () => {
    const path = writeAgentConfig({ leadCapture: { triggerWords: "price" } });

    expect(() => loadConfig({ JANUA_AGENT_CONFIG_PATH: path }, { cwd: dir })).toThrow(/leadCapture\.triggerWords/);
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
        leadCapture: { triggerWords: ["book demo"], webhookUrl: "https://hooks.example/file" },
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
    expect(config.leadCapture).toEqual({
      triggerWords: ["book demo"],
      webhookUrl: "https://hooks.example/file",
      webhookAllowPrivateNetwork: false,
    });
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
    expect(loadConfig({ ADMIN_API_KEY: "old" }, { cwd: dir }).admin.apiKey).toBeUndefined();
    expect(loadConfig({ LEAD_WEBHOOK_URL: "https://old.example" }, { cwd: dir }).leadCapture.webhookUrl).toBe("");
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
    expect(loadConfig({ ...base, JANUA_ADMIN_PASSWORD_HASH: PASSWORD_HASH }, { cwd: dir }).admin.passwordHash).toBe(
      PASSWORD_HASH,
    );
  });
});
