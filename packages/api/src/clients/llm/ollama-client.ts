import { embedInBatches } from "./embedding-util.js";
import {
  LlmRequestError,
  LlmStreamError,
  ModelUnavailableError,
  type ChatChunk,
  type EmbeddingKind,
  type Embeddings,
  type LlmClient,
  type Message,
} from "./llm-types.js";
import { OllamaRuntime } from "./ollama-runtime.js";

const DEFAULT_EMBEDDING_MODEL = "nomic-embed-text";
/** What a model expects before each text. */
const PREFIXES: Record<string, Record<EmbeddingKind, string>> = {
  "nomic-embed-text": { document: "search_document: ", query: "search_query: " },
};

export interface OllamaClientOptions {
  baseUrl: string;
  model: string;
  /** Defaults to nomic-embed-text. */
  embeddingModel?: string;
}

export class OllamaClient implements LlmClient {
  readonly embeddingModel: string;
  /** Settles when the embedding model is there. Shared, so that it is pulled once. */
  private embeddingModelReady?: Promise<void>;

  constructor(private readonly options: OllamaClientOptions) {
    this.embeddingModel = options.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
  }

  async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    const response = await this.post("/api/chat", {
      model: this.options.model,
      stream: true,
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    });
    if (!response.body) throw requestError(response);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        // The last line may have no line break.
        buffer = done ? "" : (lines.pop() ?? "");

        for (const line of lines) {
          if (!line.trim()) continue;
          const parsed = JSON.parse(line) as { message?: { content?: string }; done?: boolean; error?: unknown };
          // With status 200, because the answer had begun.
          if (parsed.error) throw new LlmStreamError("Ollama reported an error during its answer");
          if (parsed.message?.content) {
            yield { content: parsed.message.content, done: false };
          }
          if (parsed.done) {
            yield { content: "", done: true };
            return;
          }
        }
        if (done) throw new LlmStreamError("Ollama's answer ended too early");
      }
    } finally {
      // Otherwise a provider that keeps the connection open after an error would hold it. Fails if the stream did.
      void reader.cancel().catch(() => undefined);
    }
  }

  /** Pulls the embedding model first if it is missing, which can take minutes. */
  async embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<Embeddings> {
    const model = this.embeddingModel;
    const prefix = PREFIXES[model.split(":")[0]]?.[kind] ?? "";
    const ready = (this.embeddingModelReady ??= new OllamaRuntime({
      baseUrl: this.options.baseUrl,
      model,
    }).requireModel());
    try {
      await ready;
      const vectors = await embedInBatches(
        texts.map((text) => `${prefix}${text}`),
        async (input, limited) => {
          const response = await this.post("/api/embed", { model, input }, limited);
          const { embeddings } = (await response.json()) as { embeddings: number[][] };
          return embeddings;
        },
        signal,
      );
      return { model, vectors };
    } catch (error) {
      // The model may be missing, or have been removed since: the next call looks again.
      if (this.embeddingModelReady === ready) this.embeddingModelReady = undefined;
      const isMissing = error instanceof LlmRequestError && error.status === 404;
      throw isMissing ? new ModelUnavailableError(`Model ${model} is not installed`) : error;
    }
  }

  /** Throws LlmRequestError unless the answer is a success. */
  private async post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(`${this.options.baseUrl.replace(/\/$/, "")}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw requestError(response);
    return response;
  }
}

function requestError({ status }: Response): LlmRequestError {
  return new LlmRequestError(`Ollama request failed: ${status}`, { status });
}
