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

export interface LlmClient {
  chat(messages: Message[], options?: ChatOptions): AsyncIterable<ChatChunk>;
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
