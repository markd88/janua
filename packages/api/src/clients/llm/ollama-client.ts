import { LlmRequestError, type ChatChunk, type LlmClient, type Message } from "./llm-types.js";

export interface OllamaClientOptions {
  baseUrl: string;
  model: string;
}

export class OllamaClient implements LlmClient {
  constructor(private readonly options: OllamaClientOptions) {}

  async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    const response = await fetch(`${this.options.baseUrl.replace(/\/$/, "")}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.options.model,
        stream: true,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
      }),
    });

    if (!response.ok || !response.body) {
      throw new LlmRequestError(`Ollama request failed: ${response.status}`, { status: response.status });
    }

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
}
