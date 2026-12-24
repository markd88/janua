import type { PromptTemplates } from "./prompt-templates.js";
import type { RateLimitOptions } from "../http/rate-limit.js";

/** The Admin password until another one is set. There is no default Admin API key. */
export const DEFAULT_ADMIN_KEY = "admin-key";

export const LLM_PROVIDERS = ["fake", "ollama", "openai"] as const;

export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

export interface AppConfig {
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
  leadCapture: { triggerWords: string[]; webhookUrl: string; webhookAllowPrivateNetwork: boolean };
  prompts: PromptTemplates;
  trace: { enabled: boolean; raw: boolean; path?: string };
  conversationCleanup: { enabled: boolean; intervalMs: number };
  staticDirs: { admin?: string; widget?: string };
  migrationsDir?: string;
  /** The agent-config.json that was read, if there was one. */
  sourcePath?: string;
}
