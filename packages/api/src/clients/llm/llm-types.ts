export type Role = "user" | "assistant" | "system";

export interface Message {
  role: Role;
  content: string;
}

export interface ChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ChatChunk {
  content: string;
  done: boolean;
  usage?: { totalTokens: number };
}

/** Some models want to know whether a text is to be found, or is what to look for. */
export type EmbeddingKind = "document" | "query";

export interface Embeddings {
  model: string;
  vectors: Float32Array[];
}

export interface LlmClient {
  /** Throws if the answer breaks off, also when the provider says so in the middle of a success. */
  chat(messages: Message[], options?: ChatOptions): AsyncIterable<ChatChunk>;
  /** The model that `embed` uses. Absent, like `embed`, when the provider has no embedding model. */
  readonly embeddingModel?: string;
  /** Vectors are normalised to length 1, in the order of the texts. */
  embed?(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<Embeddings>;
}

/** The provider does not have the model, also after trying to get it. */
export class ModelUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelUnavailableError";
  }
}

/**
 * The provider accepted a request and then did not finish its answer. The message never holds the provider's own text.
 */
export class LlmStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmStreamError";
  }
}

/** The model provider refused a request. The message may hold the provider's own text; status and code never do. */
export class LlmRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, { status, code }: { status: number; code?: string }) {
    super(message);
    this.name = "LlmRequestError";
    this.status = status;
    this.code = code;
  }
}
