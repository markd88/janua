import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaRuntime } from "../src/clients/llm/ollama-runtime.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OllamaRuntime", () => {
  it("pulls a missing model before prewarming", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "success" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: "llama3.2:3b" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ response: "pong" }), { status: 200 }));

    const runtime = new OllamaRuntime({ baseUrl: "http://ollama.local", model: "llama3.2:3b", fetchImpl });
    const result = await runtime.prewarm();

    expect(result).toMatchObject({ ok: true, modelInstalled: true });
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "http://ollama.local/api/pull",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      4,
      "http://ollama.local/api/generate",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("takes a model without a tag for its latest version, as Ollama does", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ models: [{ name: "nomic-embed-text:latest" }] }));
    const runtime = (model: string) => new OllamaRuntime({ baseUrl: "http://ollama.local", model, fetchImpl });

    expect((await runtime("nomic-embed-text").health()).modelInstalled).toBe(true);
    expect((await runtime("nomic-embed-text:v1").health()).modelInstalled).toBe(false);
  });

  it("does not repeat the address, which can hold a password, when Ollama cannot be reached", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValue(
        new TypeError("Request cannot be constructed from a URL that includes credentials: http://u:secret@o"),
      );

    const { ok, message } = await new OllamaRuntime({ baseUrl: "http://u:secret@o", model: "m", fetchImpl }).health();

    expect({ ok, message }).toEqual({ ok: false, message: "Ollama could not be reached" });
  });

  it("reports benchmark throughput and slow warnings", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ response: "hello world", eval_count: 4, eval_duration: 1_000_000_000 }), {
        status: 200,
      }),
    );
    const runtime = new OllamaRuntime({ baseUrl: "http://ollama.local", model: "tiny", fetchImpl });

    const result = await runtime.benchmark();

    expect(result.tokensPerSecond).toBe(4);
    expect(result.warning).toContain("may feel slow");
  });
});
