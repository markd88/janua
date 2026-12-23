import type { ChatChunk, LlmClient, Message } from "./llm-types.js";

export interface OpenAIProviderOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export class OpenAiClient implements LlmClient {
  constructor(private readonly options: OpenAIProviderOptions) {}

  async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    const response = await fetch(
      `${(this.options.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.options.model,
          stream: true,
          messages: messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
        }),
      },
    );

    if (!response.ok) {
      throw new Error(`OpenAI request failed: ${response.status}${await responseErrorSuffix(response)}`);
    }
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
}

async function responseErrorSuffix(response: Response): Promise<string> {
  const body = await response.text().catch(() => "");
  if (!body) return "";

  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    const message = parsed.error?.message?.trim();
    return message ? ` - ${message}` : "";
  } catch {
    return ` - ${body.slice(0, 500)}`;
  }
}
