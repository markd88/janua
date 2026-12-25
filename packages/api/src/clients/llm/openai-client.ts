import { embedInBatches } from "./embedding-util.js";
import {
  LlmRequestError,
  LlmStreamError,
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

interface StreamEvent {
  object?: string;
  choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null; error?: unknown }>;
  error?: unknown;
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
    let isComplete = false;

    try {
      reading: while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const texts = buffer.split(/\r?\n\r?\n/);
        // The last event may have no empty line after it. Then it can also be cut off.
        buffer = texts.pop() ?? "";
        const complete = texts.length;
        if (done) texts.push(buffer);

        for (const [index, text] of texts.entries()) {
          // One at a time: what comes after [DONE] is not read, also when it arrived together with it.
          const event = readEvent(text, { mayBeCut: index === complete });
          if (!event) continue;
          if (event === "[DONE]") {
            isComplete = true;
            break reading;
          }
          const choice = event.choices?.[0];
          // With status 200, because the answer had begun.
          if (event.error || event.object === "error" || choice?.error || choice?.finish_reason === "error") {
            throw new LlmStreamError("OpenAI reported an error during its answer");
          }
          // Not every compatible provider ends with [DONE].
          if (choice?.finish_reason) isComplete = true;
          const content = choice?.delta?.content;
          if (content) yield { content, done: false };
        }
        if (done) break;
      }
    } finally {
      // Otherwise a provider that keeps the connection open after an error would hold it. Fails if the stream did.
      void reader.cancel().catch(() => undefined);
    }
    if (!isComplete) throw new LlmStreamError("OpenAI's answer ended too early");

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

/** Undefined for an event without data, and for one that is cut off. */
function readEvent(text: string, { mayBeCut = false } = {}): StreamEvent | "[DONE]" | undefined {
  const data = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .join("");
  if (!data) return undefined;
  if (data === "[DONE]") return data;
  try {
    return JSON.parse(data) as StreamEvent;
  } catch (error) {
    if (mayBeCut) return undefined;
    throw error;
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
