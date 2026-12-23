import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAiClient } from "../src/clients/llm/openai-client.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OpenAiClient", () => {
  it("streams chat completion deltas", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  [
                    'data: {"choices":[{"delta":{"content":"Hello"}}]}',
                    "",
                    'data: {"choices":[{"delta":{"content":" world"}}]}',
                    "",
                    "data: [DONE]",
                    "",
                    "",
                  ].join("\n"),
                ),
              );
              controller.close();
            },
          }),
          { status: 200 },
        );
      }),
    );

    const provider = new OpenAiClient({ apiKey: "test-key", model: "gpt-test" });
    const chunks = [];
    for await (const chunk of provider.chat([{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks.map((chunk) => chunk.content).join("")).toBe("Hello world");
    expect(fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
  });

  it("reports the status, code and message of an OpenAI error response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: "Invalid API key", code: "invalid_api_key" } }), {
            status: 401,
          }),
      ),
    );

    const provider = new OpenAiClient({ apiKey: "bad-key", model: "gpt-test" });

    await expect(async () => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for await (const _chunk of provider.chat([{ role: "user", content: "hello" }])) {
        // Consume the stream to trigger provider errors.
      }
    }).rejects.toMatchObject({
      message: "OpenAI request failed: 401 - Invalid API key",
      status: 401,
      code: "invalid_api_key",
    });
  });
});
