import type { ChatChunk, LlmClient, Message } from "./llm-types.js";

export class FakeLlmClient implements LlmClient {
  async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    if (messages[0]?.content.includes("You classify whether a visitor message is related")) {
      yield {
        content: JSON.stringify({
          related: true,
          confidence: 0.9,
          reason: "Fake provider treats test messages as related by default.",
          redirectMessage: null,
        }),
        done: false,
      };
      yield { content: "", done: true };
      return;
    }

    const lastUserMessage = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
    const response =
      `I can help with that. Based on the business info I have, here is a quick answer to "${lastUserMessage}". ` +
      "If you want pricing or a follow-up, I can collect your contact details.";

    const words = response.split(/(\s+)/).filter(Boolean);
    for (const word of words) {
      await delay(20);
      yield { content: word, done: false };
    }
    yield { content: "", done: true, usage: { totalTokens: words.length } };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
