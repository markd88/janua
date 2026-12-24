import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { LlmClient } from "../src/clients/llm/llm-types.js";
import { OllamaClient } from "../src/clients/llm/ollama-client.js";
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

describe("OpenAiClient.embed", () => {
  type EmbeddingRequest = { model: string; input: string[] };

  /** Stubs `fetch` with an embeddings endpoint that gives text number n the vector [n, 0], in reverse order. */
  function stubEmbeddings() {
    const requests: Array<{ url: string; body: EmbeddingRequest }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as EmbeddingRequest;
        requests.push({ url, body });
        const data = body.input.map((text, index) => ({ index, embedding: text === "up" ? [0, 5] : [3, 4] }));
        return Response.json({ data: data.reverse() });
      }),
    );
    return requests;
  }

  it("asks for text-embedding-3-small and returns normalised vectors in the order of the texts", async () => {
    const requests = stubEmbeddings();

    const { model, vectors } = await new OpenAiClient({ apiKey: "test-key", model: "gpt-test" }).embed(
      ["up", "b"],
      "query",
    );

    expect(model).toBe("text-embedding-3-small");
    expect(vectors).toEqual([Float32Array.from([0, 1]), Float32Array.from([0.6, 0.8])]);
    expect(requests).toEqual([
      {
        url: "https://api.openai.com/v1/embeddings",
        body: { model: "text-embedding-3-small", input: ["up", "b"] },
      },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer test-key" }) }),
    );
  });

  it("uses the embedding model and the address it is given", async () => {
    const requests = stubEmbeddings();
    const client = new OpenAiClient({
      apiKey: "test-key",
      model: "gpt-test",
      baseUrl: "https://llm.example/v1/",
      embeddingModel: "text-embedding-3-large",
    });

    expect((await client.embed(["a"], "document")).model).toBe("text-embedding-3-large");
    expect(requests).toMatchObject([
      { url: "https://llm.example/v1/embeddings", body: { model: "text-embedding-3-large" } },
    ]);
  });

  it("sends more than 64 texts in batches of 64, and keeps their order", async () => {
    const requests = stubEmbeddings();
    const texts = Array.from({ length: 130 }, (_, index) => (index === 129 ? "up" : `text ${index}`));

    const { vectors } = await new OpenAiClient({ apiKey: "test-key", model: "gpt-test" }).embed(texts, "document");

    expect(requests.map(({ body }) => body.input.length)).toEqual([64, 64, 2]);
    expect(requests.flatMap(({ body }) => body.input)).toEqual(texts);
    expect(vectors).toHaveLength(130);
    expect(vectors[129]).toEqual(Float32Array.from([0, 1]));
  });

  it("throws an LlmRequestError when OpenAI refuses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: { message: "No quota", code: "insufficient_quota" } }, { status: 429 })),
    );

    const embedding = new OpenAiClient({ apiKey: "test-key", model: "gpt-test" }).embed(["a"], "document");

    await expect(embedding).rejects.toMatchObject({ name: "LlmRequestError", status: 429, code: "insufficient_quota" });
  });

  it("throws when a vector is missing from the answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: [{ index: 0, embedding: [1] }] })),
    );

    await expect(new OpenAiClient({ apiKey: "k", model: "m" }).embed(["a", "b"], "document")).rejects.toThrow(
      "1 vectors for 2",
    );
  });
});

describe("A model provider that does not answer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Stubs `fetch` with a server that never answers. Rejects as fetch does when the request is aborted. */
  function stubHangingFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_, reject) => {
            const { signal } = init ?? {};
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      ),
    );
  }

  it.each([
    ["OpenAI", new OpenAiClient({ apiKey: "k", model: "m" })],
    ["Ollama", new OllamaClient({ baseUrl: "http://ollama.local", model: "m" })],
  ])("has 60 seconds for a batch: %s", async (_name, client) => {
    vi.useFakeTimers();
    stubHangingFetch();
    const failed = vi.fn();
    client.embed(["a"], "document").catch(failed);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ name: "TimeoutError" }));
  });

  it("is no longer asked when the caller gives up", async () => {
    stubHangingFetch();
    const caller = new AbortController();
    const embedding = new OpenAiClient({ apiKey: "k", model: "m" }).embed(["a"], "query", caller.signal);

    caller.abort(new Error("gave up"));

    await expect(embedding).rejects.toThrow("gave up");
  });
});

describe("FakeLlmClient", () => {
  it("has no embedding model", () => {
    const client: LlmClient = new FakeLlmClient();

    expect(client.embed).toBeUndefined();
  });
});
