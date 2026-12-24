import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { assertSafeWebhookUrl } from "../../clients/webhook/webhook-client.js";
import { DEFAULT_PROMPT_TEMPLATES, PROMPT_TEMPLATE_KEYS, type PromptTemplates } from "./prompt-templates.js";
import { parseAllowedOrigins } from "../http/cors.js";
import { LLM_PROVIDERS, type AppConfig } from "./config-types.js";

export { type AppConfig, type LlmProviderName } from "./config-types.js";

const DEFAULT_TRIGGER_WORDS = [
  "talk to someone",
  "get a quote",
  "interested",
  "contact me",
  "book",
  "appointment",
  "pricing",
];

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.join("\n")}`);
    this.name = "ConfigError";
  }
}

const text = z.string().optional();

const flag = z
  .enum(["true", "false", "1", "0"], { error: "must be true, false, 1 or 0" })
  .transform((value) => value === "true" || value === "1")
  .optional();

function integer(min: number, max = Number.MAX_SAFE_INTEGER) {
  const error =
    max === Number.MAX_SAFE_INTEGER
      ? `must be a whole number of at least ${min}`
      : `must be a whole number from ${min} to ${max}`;
  return z
    .string()
    .regex(/^\d+$/, { error })
    .transform(Number)
    .pipe(z.number({ error }).min(min, { error }).max(max, { error }))
    .optional();
}

const FRACTION_ERROR = "must be a number from 0 to 1";
const fraction = z
  .string()
  .regex(/^\d+(\.\d+)?$/, { error: FRACTION_ERROR })
  .transform(Number)
  .pipe(z.number().max(1, { error: FRACTION_ERROR }))
  .optional();

// The format of hashPassword in admin-auth: 64 bytes as base64url. Any other value would refuse every password.
const passwordHash = z
  .string()
  .regex(/^scrypt:[^:]+:[\w+/-]{86}={0,2}$/, { error: "must look like scrypt:<salt>:<hash>; see .env.example" })
  .optional();

const publicUrl = z
  .string()
  .refine((value) => /^https?:\/\//i.test(value) && URL.canParse(value), {
    error: "must be a URL that starts with http:// or https://",
  })
  .optional();

type WebhookUrlCheck = (value: string | undefined, context: z.RefinementCtx) => void;

/** Applies the rules of the webhook client at startup, so that a bad URL does not fail on every lead instead. */
function createWebhookUrlCheck(options: { allowPrivateNetwork: boolean }): WebhookUrlCheck {
  return (value, context) => {
    if (value === undefined) return;
    try {
      assertSafeWebhookUrl(value, options);
    } catch (error) {
      context.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid URL" });
    }
  };
}

const providerName = z.enum(LLM_PROVIDERS, { error: `must be one of ${LLM_PROVIDERS.join(", ")}` }).optional();

const envSchema = z.object({
  NODE_ENV: text,
  PORT: integer(0, 65_535),
  JANUA_DATA_DIR: text,
  JANUA_DB_PATH: text,
  JANUA_CONFIG_DIR: text,
  JANUA_MIGRATIONS_DIR: text,
  JANUA_ADMIN_DIST_DIR: text,
  JANUA_WIDGET_DIST_DIR: text,
  JANUA_PUBLIC_BASE_URL: publicUrl,
  JANUA_ALLOWED_ORIGINS: text,
  JANUA_SECURITY_HEADERS_ENABLED: flag,
  JANUA_RATE_LIMIT_ENABLED: flag,
  JANUA_RATE_LIMIT_WINDOW_MS: integer(1),
  JANUA_RATE_LIMIT_MAX: integer(0),
  JANUA_RATE_LIMIT_MAX_BUCKETS: integer(0),
  JANUA_TRUST_PROXY: flag,
  JANUA_CHAT_RATE_LIMIT_WINDOW_MS: integer(1),
  JANUA_CHAT_RATE_LIMIT_MAX: integer(0),
  JANUA_ADMIN_RATE_LIMIT_MAX: integer(0),
  JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX: integer(1),
  JANUA_ADMIN_PASSWORD: text,
  JANUA_ADMIN_PASSWORD_HASH: passwordHash,
  JANUA_ADMIN_API_KEY: text,
  JANUA_ADMIN_KEY_FILE: text,
  JANUA_LLM_PROVIDER: providerName,
  OLLAMA_BASE_URL: text,
  OLLAMA_MODEL: text,
  JANUA_OLLAMA_PREWARM: flag,
  OPENAI_BASE_URL: text,
  OPENAI_MODEL: text,
  OPENAI_API_KEY: text,
  JANUA_EMBEDDING_MODEL: text,
  JANUA_SEARCH_MIN_SIMILARITY: fraction,
  JANUA_CRAWL_MAX_PAGES: integer(1, 500),
  JANUA_CRAWL_ALLOW_PRIVATE_NETWORK: flag,
  JANUA_LEAD_WEBHOOK_URL: text,
  JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK: flag,
  JANUA_INTENT_TRIGGER_WORDS: text,
  JANUA_AGENT_TRACE: flag,
  JANUA_AGENT_TRACE_RAW: flag,
  JANUA_AGENT_TRACE_PATH: text,
  JANUA_AGENT_CONFIG_PATH: text,
  JANUA_CONVERSATION_CLEANUP_ENABLED: flag,
  JANUA_CONVERSATION_CLEANUP_INTERVAL_MS: integer(0),
});

// An empty string in the file means the same as leaving the field out.
const fileText = z
  .string()
  .transform((value) => value.trim() || undefined)
  .optional();

// Strict, so that a misspelled key is reported instead of ignored.
const createAgentFileSchema = (checkWebhookUrl: WebhookUrlCheck) =>
  z.strictObject({
    admin: z.strictObject({ password: fileText }).optional(),
    llm: z
      .strictObject({
        provider: providerName,
        ollamaBaseUrl: fileText,
        ollamaModel: fileText,
        openaiBaseUrl: fileText,
        openaiModel: fileText,
      })
      .optional(),
    leadCapture: z
      .strictObject({
        triggerWords: z
          .array(z.string())
          .transform((words) => words.map((word) => word.trim()).filter(Boolean))
          .optional(),
        webhookUrl: fileText.superRefine(checkWebhookUrl),
      })
      .optional(),
    prompts: z.partialRecord(z.enum(PROMPT_TEMPLATE_KEYS), fileText).optional(),
  });

type AgentFile = z.infer<ReturnType<typeof createAgentFileSchema>>;

/** Builds the whole configuration from `env` and the files it points to. Never reads `process.env`. */
export function loadConfig(env: NodeJS.ProcessEnv, options: { cwd?: string } = {}): AppConfig {
  const cwd = options.cwd ?? process.cwd();
  const issues: string[] = [];

  // Variables set to an empty string (docker compose does this) count as unset.
  const set: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    const trimmed = value?.trim();
    if (trimmed) set[name] = trimmed;
  }

  const webhookAllowPrivateNetwork = flag.safeParse(set.JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK).data ?? false;
  const checkWebhookUrl = createWebhookUrlCheck({ allowPrivateNetwork: webhookAllowPrivateNetwork });
  const parsedEnv = envSchema.extend({ JANUA_LEAD_WEBHOOK_URL: text.superRefine(checkWebhookUrl) }).safeParse(set);
  if (!parsedEnv.success) issues.push(...describeIssues(parsedEnv.error));

  const databasePath = set.JANUA_DB_PATH ?? resolve(cwd, "data/janua.db");
  const dataDir = set.JANUA_DATA_DIR ?? dirname(databasePath);
  const configDir = set.JANUA_CONFIG_DIR ?? resolve(cwd, "config");
  const agentConfigPath = set.JANUA_AGENT_CONFIG_PATH ?? join(configDir, "agent-config.json");
  const sourcePath = existsSync(resolve(cwd, agentConfigPath)) ? agentConfigPath : undefined;
  const file = sourcePath
    ? readAgentFile(resolve(cwd, sourcePath), createAgentFileSchema(checkWebhookUrl), issues)
    : {};
  const keyFile = set.JANUA_ADMIN_KEY_FILE ?? join(dataDir, "admin-key");
  const apiKey = set.JANUA_ADMIN_API_KEY ?? readKeyFile(resolve(cwd, keyFile), issues);

  if ((file.llm?.provider ?? set.JANUA_LLM_PROVIDER) === "openai" && !set.OPENAI_API_KEY) {
    issues.push("OPENAI_API_KEY: is required when the LLM provider is openai");
  }

  if (!parsedEnv.success || issues.length > 0) throw new ConfigError(issues);

  const vars = parsedEnv.data;
  const port = vars.PORT ?? 3000;
  const rateLimit = {
    enabled: vars.JANUA_RATE_LIMIT_ENABLED ?? true,
    windowMs: vars.JANUA_RATE_LIMIT_WINDOW_MS ?? 60_000,
    max: vars.JANUA_RATE_LIMIT_MAX ?? 60,
    trustProxy: vars.JANUA_TRUST_PROXY ?? false,
    maxBuckets: vars.JANUA_RATE_LIMIT_MAX_BUCKETS ?? 10_000,
  };

  return {
    port,
    production: vars.NODE_ENV === "production",
    dataDir,
    databasePath,
    publicBaseUrl: (vars.JANUA_PUBLIC_BASE_URL ?? "").replace(/\/$/, ""),
    allowedOrigins: parseAllowedOrigins(vars.JANUA_ALLOWED_ORIGINS),
    securityHeadersEnabled: vars.JANUA_SECURITY_HEADERS_ENABLED ?? true,
    rateLimit,
    chatRateLimit: {
      ...rateLimit,
      windowMs: vars.JANUA_CHAT_RATE_LIMIT_WINDOW_MS ?? rateLimit.windowMs,
      max: vars.JANUA_CHAT_RATE_LIMIT_MAX ?? Math.min(rateLimit.max, 10),
    },
    adminRateLimit: { ...rateLimit, max: vars.JANUA_ADMIN_RATE_LIMIT_MAX ?? 120 },
    adminLoginRateLimit: { ...rateLimit, max: vars.JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX ?? 10 },
    admin: {
      password: vars.JANUA_ADMIN_PASSWORD ?? file.admin?.password ?? "",
      passwordHash: vars.JANUA_ADMIN_PASSWORD_HASH,
      apiKey,
    },
    llm: {
      provider: file.llm?.provider ?? vars.JANUA_LLM_PROVIDER ?? "fake",
      ollamaBaseUrl: file.llm?.ollamaBaseUrl ?? vars.OLLAMA_BASE_URL ?? "http://localhost:11434",
      ollamaModel: file.llm?.ollamaModel ?? vars.OLLAMA_MODEL ?? "llama3.2:3b",
      ollamaPrewarm: vars.JANUA_OLLAMA_PREWARM ?? true,
      openaiBaseUrl: file.llm?.openaiBaseUrl ?? vars.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
      openaiModel: file.llm?.openaiModel ?? vars.OPENAI_MODEL ?? "gpt-4o-mini",
      openaiApiKey: vars.OPENAI_API_KEY,
      embeddingModel: vars.JANUA_EMBEDDING_MODEL,
    },
    search: { minSimilarity: vars.JANUA_SEARCH_MIN_SIMILARITY },
    crawl: {
      maxPages: vars.JANUA_CRAWL_MAX_PAGES ?? 50,
      allowPrivateNetwork: vars.JANUA_CRAWL_ALLOW_PRIVATE_NETWORK ?? false,
    },
    leadCapture: {
      triggerWords:
        file.leadCapture?.triggerWords ?? splitList(vars.JANUA_INTENT_TRIGGER_WORDS) ?? DEFAULT_TRIGGER_WORDS,
      webhookUrl: file.leadCapture?.webhookUrl ?? vars.JANUA_LEAD_WEBHOOK_URL ?? "",
      webhookAllowPrivateNetwork,
    },
    prompts: mergePrompts(file.prompts),
    trace: {
      enabled: vars.JANUA_AGENT_TRACE ?? false,
      raw: vars.JANUA_AGENT_TRACE_RAW ?? false,
      path: vars.JANUA_AGENT_TRACE_PATH,
    },
    conversationCleanup: {
      enabled: vars.JANUA_CONVERSATION_CLEANUP_ENABLED ?? true,
      intervalMs: vars.JANUA_CONVERSATION_CLEANUP_INTERVAL_MS ?? 60 * 60 * 1000,
    },
    staticDirs: { admin: vars.JANUA_ADMIN_DIST_DIR, widget: vars.JANUA_WIDGET_DIST_DIR },
    migrationsDir: vars.JANUA_MIGRATIONS_DIR,
    sourcePath,
  };
}

function describeIssues(error: z.ZodError, prefix = ""): string[] {
  return error.issues.map((issue) => {
    const field = issue.path.join(".");
    return `${prefix}${field ? `${field}: ` : ""}${issue.message}`;
  });
}

function readAgentFile(path: string, schema: ReturnType<typeof createAgentFileSchema>, issues: string[]): AgentFile {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    issues.push(`${path}: ${describeReadError(error)}`);
    return {};
  }

  const parsed = schema.safeParse(json);
  if (parsed.success) return parsed.data;
  issues.push(...describeIssues(parsed.error, `${path}: `));
  return {};
}

// JSON.parse quotes the source text in its message, which may hold the admin password.
function describeReadError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (!(error instanceof SyntaxError)) return `cannot be read (${message})`;
  const position = /line \d+ column \d+/.exec(message)?.[0];
  return position ? `is not valid JSON (${position})` : "is not valid JSON";
}

function readKeyFile(path: string, issues: string[]): string | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return readFileSync(path, "utf8").trim() || undefined;
  } catch (error) {
    issues.push(`${path}: ${describeReadError(error)}`);
    return undefined;
  }
}

function splitList(value: string | undefined): string[] | undefined {
  return value
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function mergePrompts(overrides: AgentFile["prompts"]): PromptTemplates {
  const prompts = { ...DEFAULT_PROMPT_TEMPLATES };
  for (const key of PROMPT_TEMPLATE_KEYS) {
    prompts[key] = overrides?.[key] ?? prompts[key];
  }
  return prompts;
}
