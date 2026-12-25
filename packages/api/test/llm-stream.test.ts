import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmClient } from "../src/clients/llm/llm-types.js";
import { OllamaClient } from "../src/clients/llm/ollama-client.js";
import { OpenAiClient } from "../src/clients/llm/openai-client.js";
import { chat } from "./chat-fixtures.js";
import { createTestApp } from "./test-app.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const encoder = new TextEncoder();
/** An answer with status 200 that arrives in these pieces, and then ends. */
const streamOf = (...pieces: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
        controller.close();
      },
    }),
  );

const openAi = new OpenAiClient({ apiKey: "k", model: "m" });
const ollama = new OllamaClient({ baseUrl: "http://ollama.local", model: "m" });
const sse = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const withCrlf = (text: string) => text.replaceAll("\n", "\r\n");
const line = (content: string) => `${JSON.stringify({ message: { content }, done: false })}\n`;
const ERROR = JSON.stringify({ error: { message: "sk-secret is over its quota", code: "ECONNREFUSED" } });

async function read(client: LlmClient): Promise<string> {
  let content = "";
  for await (const chunk of client.chat([{ role: "user", content: "Hi" }])) content += chunk.content;
  return content;
}

describe("the stream of a model provider", () => {
  it.each([
    ["OpenAI, with its last line", openAi, [sse("Hel"), sse("lo"), "data: [DONE]\n\n"]],
    ["OpenAI, without a line break at the end", openAi, [sse("Hello"), "data: [DONE]"]],
    ["OpenAI, with a finish reason only", openAi, [sse("Hello"), 'data: {"choices":[{"finish_reason":"stop"}]}\n\n']],
    [
      "OpenAI, with an empty error field",
      openAi,
      ['data: {"choices":[{"delta":{"content":"Hello"}}],"error":null}\n\n', "data: [DONE]\n\n"],
    ],
    ["OpenAI, with CRLF", openAi, [sse("Hel"), sse("lo"), "data: [DONE]\n\n"].map(withCrlf)],
    ["Ollama", ollama, [line("Hel"), line("lo"), '{"done":true}\n']],
    ["Ollama, without a line break at the end", ollama, [line("Hello"), '{"done":true}']],
  ])("is complete: %s", async (_, client, pieces) => {
    vi.stubGlobal("fetch", async () => streamOf(...pieces));

    expect(await read(client)).toBe("Hello");
  });

  describe.each([
    ["OpenAI, an error", openAi, [sse("Hel"), `data: ${ERROR}\n\n`, "data: [DONE]\n\n"]],
    ["OpenAI, an error at the very end", openAi, [sse("Hel"), `data: ${ERROR}`]],
    ["OpenAI, no end", openAi, [sse("Hel")]],
    ["OpenAI, nothing at all", openAi, []],
    ["Ollama, an error", ollama, [line("Hel"), '{"error":"sk-secret ran out of memory"}\n', '{"done":true}\n']],
    ["Ollama, an error at the very end", ollama, [line("Hel"), '{"error":"sk-secret ran out of memory"}']],
    ["Ollama, no end", ollama, [line("Hel")]],
    ["Ollama, nothing at all", ollama, []],
  ])("fails: %s", (_, client, pieces) => {
    beforeEach(() => {
      vi.stubGlobal("fetch", async () => streamOf(...pieces));
    });

    it("and the error has no text of the provider", async () => {
      const error = await read(client).catch((caught: unknown) => caught);

      expect(error).toMatchObject({ name: "LlmStreamError" });
      expect(String(error)).not.toContain("sk-secret");
    });

    it("which counts once for each request, and ends the visitor's answer as any other failure", async () => {
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { app, db, services } = createTestApp({ llm: { chat: (messages) => client.chat(messages) } });

      const answer = await chat(app, "What do you sell?");

      expect(answer).toContain("event: error");
      expect(answer).not.toContain("event: done");
      expect(services.conversationService.loadAll("conv_1").map(({ role }) => role)).toEqual(["user"]);
      // The check of the topic, and the answer.
      const failures = db.$client.prepare("SELECT metric, count FROM daily_counts WHERE metric LIKE 'model%'").all();
      expect(failures).toEqual([
        { metric: "model_failure", count: 2 },
        { metric: "model_failure_other", count: 2 },
      ]);
      expect(db.$client.prepare("SELECT * FROM answer_times").all()).toEqual([]);
      expect(errorLog.mock.calls.join()).not.toContain("sk-secret");
    });
  });
});
