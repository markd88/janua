import { LlmRequestError, type ChatChunk, type LlmClient, type Message } from "./llm-types.js";

export interface OpenAiClientOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export class OpenAiClient implements LlmClient {
  constructor(private readonly options: OpenAiClientOptions) {}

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
      const { status } = response;
      const { suffix, code } = await readErrorResponse(response);
      throw new LlmRequestError(`OpenAI request failed: ${status}${suffix}`, { status, code });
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
