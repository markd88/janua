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
