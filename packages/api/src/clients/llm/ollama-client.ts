import { embedInBatches } from "./embedding-util.js";
import { LlmRequestError, type ChatChunk, type LlmClient, type Message } from "./llm-types.js";
import { OllamaRuntime } from "./ollama-runtime.js";

const DEFAULT_EMBEDDING_MODEL = "nomic-embed-text";

export interface OllamaClientOptions {
  baseUrl: string;
  model: string;
  /** Defaults to nomic-embed-text. */
  embeddingModel?: string;
}

export class OllamaClient implements LlmClient {
  /** Settles when the embedding model is there. Shared, so that it is pulled once. */
  private embeddingModelReady?: Promise<void>;

  constructor(private readonly options: OllamaClientOptions) {}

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

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.trim()) continue;
        const parsed = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
        if (parsed.message?.content) {
          yield { content: parsed.message.content, done: false };
        }
        if (parsed.done) {
          yield { content: "", done: true };
          return;
        }
      }
    }
  }

  /** Pulls the embedding model first if it is missing, which can take minutes. */
  async embed(texts: string[]): Promise<{ model: string; vectors: Float32Array[] }> {
    const { baseUrl, embeddingModel: model = DEFAULT_EMBEDDING_MODEL } = this.options;
    this.embeddingModelReady ??= new OllamaRuntime({ baseUrl, model }).requireModel();
    try {
      await this.embeddingModelReady;
      const vectors = await embedInBatches(texts, async (input) => {
        const response = await this.post("/api/embed", { model, input });
        const { embeddings } = (await response.json()) as { embeddings: number[][] };
        return embeddings;
      });
      return { model, vectors };
    } catch (error) {
      // The model may be missing, or have been removed since: the next call looks again.
      this.embeddingModelReady = undefined;
      throw error;
    }
  }

  /** Throws LlmRequestError unless the answer is a success. */
  private async post(path: string, body: unknown): Promise<Response> {
    const response = await fetch(`${this.options.baseUrl.replace(/\/$/, "")}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw requestError(response);
    return response;
  }
}

function requestError({ status }: Response): LlmRequestError {
  return new LlmRequestError(`Ollama request failed: ${status}`, { status });
}
