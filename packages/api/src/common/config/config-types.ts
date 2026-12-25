import type { RateLimitOptions } from "../http/rate-limit.js";

/** The Admin password until another one is set. There is no default Admin API key. */
export const DEFAULT_ADMIN_KEY = "admin-key";

export const LLM_PROVIDERS = ["fake", "ollama", "openai"] as const;

export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

/** A setting that has moved to the Admin, as it was found in its old place. */
export interface OldSetting<T> {
  value: T;
  /** For the log, such as `JANUA_LEAD_WEBHOOK_URL` or `agent-config.json: leadCapture.webhookUrl`. */
  place: string;
}

export interface AppConfig {
  /** The version of the code, such as `0.2.0`. */
  version: string;
  /** Whether this is a published image. Anything else was built from source, and may differ from that version. */
  isRelease: boolean;
  port: number;
  production: boolean;
  dataDir: string;
  databasePath: string;
  /** Empty when JANUA_PUBLIC_BASE_URL is unset; callers then derive the URL from the port or the request. */
  publicBaseUrl: string;
  allowedOrigins: string[];
  securityHeadersEnabled: boolean;
  rateLimit: RateLimitOptions;
  chatRateLimit: RateLimitOptions;
  adminRateLimit: RateLimitOptions;
  adminLoginRateLimit: RateLimitOptions;
  admin: {
    password: string;
    passwordHash?: string;
    /** No API key is accepted when this is undefined. */
    apiKey: string | undefined;
  };
  llm: {
    provider: LlmProviderName;
    ollamaBaseUrl: string;
    ollamaModel: string;
    ollamaPrewarm: boolean;
    openaiBaseUrl: string;
    openaiModel: string;
    openaiApiKey?: string;
    /** Undefined for the default of the provider's client. */
    embeddingModel?: string;
  };
  search: {
    /** Undefined for the value that suits the embedding model. */
    minSimilarity?: number;
  };
  crawl: { maxPages: number; allowPrivateNetwork: boolean };
  leadCapture: { webhookAllowPrivateNetwork: boolean };
  /**
   * Only read to copy them into the database once. Each lists every old place that has a value, the one that wins
   * first: the file before the environment. An empty text is none. An empty list of trigger words is a value: it says that
   * only the model decides.
   */
  oldSettings: {
    webhookUrl: OldSetting<string>[];
    triggerWords: OldSetting<string[]>[];
    /** With the keys of the file, such as `prompt.system`. */
    prompts: OldSetting<Record<string, string>>[];
  };
  trace: { enabled: boolean; raw: boolean; path?: string };
  conversationCleanup: { enabled: boolean; intervalMs: number };
  staticDirs: { admin?: string; widget?: string };
  migrationsDir?: string;
  /** The agent-config.json that was read, if there was one. */
  sourcePath?: string;
}
