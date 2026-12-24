import { withTimeLimit } from "../../common/time/time-limit.js";
import { REQUEST_TIMEOUT_MS } from "./embedding-util.js";
import { LlmRequestError, ModelUnavailableError } from "./llm-types.js";

export interface OllamaRuntimeOptions {
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
}

export interface OllamaHealth {
  ok: boolean;
  modelInstalled: boolean;
  message: string;
}

export interface OllamaBenchmark {
  ok: boolean;
  model: string;
  tokensPerSecond: number;
  durationMs: number;
  outputTokens: number;
  warning?: string;
}

export class OllamaRuntime {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: OllamaRuntimeOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async health(): Promise<OllamaHealth> {
    try {
      const modelInstalled = await this.isInstalled();
      return {
        ok: true,
        modelInstalled,
        message: modelInstalled ? "Ollama is ready" : `Model ${this.options.model} is not installed`,
      };
    } catch (error) {
      return { ok: false, modelInstalled: false, message: errorMessage(error) };
    }
  }

  async ensureModel(): Promise<OllamaHealth> {
    const health = await this.health();
    if (!health.ok || health.modelInstalled) return health;

    try {
      await this.pull();
    } catch (error) {
      return { ok: false, modelInstalled: false, message: errorMessage(error) };
    }
    return this.health();
  }

  /** Pulls the model if it is missing. Unlike `ensureModel`, throws what went wrong. */
  async requireModel(): Promise<void> {
    if (await this.isInstalled()) return;
    await this.pull();
    if (!(await this.isInstalled())) throw new ModelUnavailableError(`Model ${this.options.model} is not installed`);
  }

  async prewarm(): Promise<OllamaHealth> {
    const ensured = await this.ensureModel();
    if (!ensured.ok || !ensured.modelInstalled) return ensured;

    const response = await this.fetchImpl(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: this.options.model, prompt: "ping", stream: false, keep_alive: "24h" }),
    });
    if (!response.ok) {
      return { ok: false, modelInstalled: true, message: `Ollama prewarm failed: ${response.status}` };
    }
    return { ok: true, modelInstalled: true, message: "Ollama model is loaded" };
  }

  async benchmark(): Promise<OllamaBenchmark> {
    const startedAt = Date.now();
    const response = await this.fetchImpl(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.options.model,
        prompt: "Write one concise sentence about a helpful AI assistant.",
        stream: false,
        keep_alive: "24h",
      }),
    });
    if (!response.ok) {
      throw new Error(`Ollama benchmark failed: ${response.status}`);
    }

    const durationMs = Math.max(1, Date.now() - startedAt);
    const body = (await response.json()) as { response?: string; eval_count?: number; eval_duration?: number };
    const outputTokens = body.eval_count ?? countApproxTokens(body.response ?? "");
    const seconds = body.eval_duration ? body.eval_duration / 1_000_000_000 : durationMs / 1_000;
    const tokensPerSecond = outputTokens / Math.max(seconds, 0.001);

    return {
      ok: true,
      model: this.options.model,
      tokensPerSecond: Number(tokensPerSecond.toFixed(2)),
      durationMs,
      outputTokens,
      warning:
        tokensPerSecond < 8
          ? "This model may feel slow on your hardware. Consider OpenAI or a smaller Ollama model."
          : undefined,
    };
  }

  private isInstalled(): Promise<boolean> {
    return withTimeLimit(REQUEST_TIMEOUT_MS, async (signal) => {
      const response = await this.fetchImpl(`${this.baseUrl}/api/tags`, { signal });
      if (!response.ok) {
        throw new LlmRequestError(`Ollama tags failed: ${response.status}`, { status: response.status });
      }
      const body = (await response.json()) as { models?: Array<{ name?: string }> };
      return (body.models ?? []).some(({ name }) => this.isModel(name));
    });
  }

  /** Can take minutes, so it has only the limit of `fetch` itself: 5 minutes without an answer. */
  private async pull(): Promise<void> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: this.options.model, stream: false }),
    });
    if (!response.ok) {
      throw new LlmRequestError(`Ollama pull failed: ${response.status}`, { status: response.status });
    }
  }

  /** Ollama lists a model that was pulled without a tag as its latest version. */
  private isModel(name: string | undefined): boolean {
    return name === this.options.model || name === `${this.options.model}:latest`;
  }

  private get baseUrl(): string {
    return this.options.baseUrl.replace(/\/$/, "");
  }
}

function countApproxTokens(text: string): number {
  return Math.max(1, text.trim().split(/\s+/).filter(Boolean).length);
}

/** Not the message of a failed fetch: it can repeat the address, which may hold a password. */
function errorMessage(error: unknown): string {
  return error instanceof LlmRequestError ? error.message : "Ollama could not be reached";
}
