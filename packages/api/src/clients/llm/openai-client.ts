import { embedInBatches } from "./embedding-util.js";
import {
  LlmRequestError,
  type ChatChunk,
  type EmbeddingKind,
  type Embeddings,
  type LlmClient,
  type Message,
} from "./llm-types.js";

const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";

export interface OpenAiClientOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** Defaults to text-embedding-3-small. */
  embeddingModel?: string;
}

export class OpenAiClient implements LlmClient {
  readonly embeddingModel: string;

  constructor(private readonly options: OpenAiClientOptions) {
    this.embeddingModel = options.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
  }

  async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    const response = await this.post("/chat/completions", {
      model: this.options.model,
      stream: true,
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    });
    if (!response.body) {
      throw new Error(`OpenAI request failed: ${response.status} missing response body`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? "";

      for (const event of events) {
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.replace(/^data:\s*/, ""))
          .join("");
        if (!data || data === "[DONE]") {
          continue;
        }

        const parsed = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
        const content = parsed.choices?.[0]?.delta?.content;
        if (content) {
          yield { content, done: false };
        }
      }
    }

    yield { content: "", done: true };
  }

  async embed(texts: string[], _kind: EmbeddingKind, signal?: AbortSignal): Promise<Embeddings> {
    const model = this.embeddingModel;
    const vectors = await embedInBatches(
      texts,
      async (input, limited) => {
        const response = await this.post("/embeddings", { model, input }, limited);
        const { data } = (await response.json()) as { data: Array<{ index: number; embedding: number[] }> };
        return data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
      },
      signal,
    );
    return { model, vectors };
  }

  /** Throws LlmRequestError unless the answer is a success. */
  private async post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const baseUrl = (this.options.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
    if (response.ok) return response;
    const { status } = response;
    const { suffix, code } = await readErrorResponse(response);
    throw new LlmRequestError(`OpenAI request failed: ${status}${suffix}`, { status, code });
  }
}

async function readErrorResponse(response: Response): Promise<{ suffix: string; code?: string }> {
  const body = await response.text().catch(() => "");
  if (!body) return { suffix: "" };

  try {
    const { error } = JSON.parse(body) as { error?: { message?: string; code?: unknown } };
    const message = error?.message?.trim();
    // Only an identifier such as invalid_api_key: free text could quote the request.
    const code = typeof error?.code === "string" && /^\w{1,64}$/.test(error.code) ? error.code : undefined;
    return { suffix: message ? ` - ${message}` : "", code };
  } catch {
    return { suffix: ` - ${body.slice(0, 500)}` };
  }
}
