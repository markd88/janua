import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaClient } from "../src/clients/llm/ollama-client.js";

const PULLED = { models: [{ name: "nomic-embed-text:latest" }] };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Stubs `fetch` with an Ollama that has the models and answers each path as given. */
function stubOllama(answers: Record<string, (body: { input: string[]; model: string; name: string }) => Response>) {
  const calls: Array<{ path: string; body: { input: string[]; model: string; name: string } }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ path, body });
      return answers[path](body);
    }),
  );
  return calls;
}

const embedAll = ({ input }: { input: string[] }) => Response.json({ embeddings: input.map(() => [3, 4]) });

function createClient(embeddingModel?: string) {
  return new OllamaClient({ baseUrl: "http://ollama.local/", model: "llama3.2:3b", embeddingModel });
}

describe("OllamaClient.embed", () => {
  it("asks for the embeddings of nomic-embed-text and normalises them", async () => {
    const calls = stubOllama({ "/api/tags": () => Response.json(PULLED), "/api/embed": embedAll });

    const { model, vectors } = await createClient().embed(["a", "b"], "document");

    expect(model).toBe("nomic-embed-text");
    expect(vectors).toEqual([Float32Array.from([0.6, 0.8]), Float32Array.from([0.6, 0.8])]);
    expect(calls).toEqual([
      { path: "/api/tags", body: undefined },
      { path: "/api/embed", body: { model: "nomic-embed-text", input: ["search_document: a", "search_document: b"] } },
    ]);
  });

  it("pulls a missing model once, also for calls at the same time", async () => {
    let pulled = false;
    const calls = stubOllama({
      "/api/tags": () => Response.json({ models: pulled ? [{ name: "all-minilm:latest" }] : [] }),
      "/api/pull": () => {
        pulled = true;
        return Response.json({ status: "success" });
      },
      "/api/embed": embedAll,
    });
    const client = createClient("all-minilm");

    await Promise.all([client.embed(["a"], "document"), client.embed(["b"], "document")]);
    await client.embed(["c"], "document");

    expect(calls.filter(({ path }) => path === "/api/pull").map(({ body }) => body.name)).toEqual(["all-minilm"]);
    expect(calls.filter(({ path }) => path === "/api/embed")).toHaveLength(3);
  });

  it("throws when the pull fails, and tries again on the next call", async () => {
    let tags: unknown = { models: [] };
    stubOllama({
      "/api/tags": () => Response.json(tags),
      "/api/pull": () => new Response("no space", { status: 500 }),
      "/api/embed": embedAll,
    });
    const client = createClient();

    await expect(client.embed(["a"], "document")).rejects.toThrow("Ollama pull failed: 500");

    tags = PULLED;
    await expect(client.embed(["a"], "document")).resolves.toMatchObject({ model: "nomic-embed-text" });
  });

  it("sends more than 64 texts in batches of 64", async () => {
    const calls = stubOllama({ "/api/tags": () => Response.json(PULLED), "/api/embed": embedAll });

    const { vectors } = await createClient().embed(
      Array.from({ length: 65 }, (_, index) => `text ${index}`),
      "document",
    );

    expect(vectors).toHaveLength(65);
    expect(calls.flatMap(({ body }) => (body ? [body.input.length] : []))).toEqual([64, 1]);
  });

  it("throws an LlmRequestError when Ollama refuses", async () => {
    stubOllama({ "/api/tags": () => Response.json(PULLED), "/api/embed": () => new Response("", { status: 503 }) });

    await expect(createClient().embed(["a"], "document")).rejects.toMatchObject({
      name: "LlmRequestError",
      status: 503,
    });
  });

  it("says that the model is not there when it was removed, and gets it again on the next call", async () => {
    let isInstalled = false;
    const calls = stubOllama({
      "/api/tags": () => Response.json(PULLED),
      "/api/embed": (body) => (isInstalled ? embedAll(body) : new Response("", { status: 404 })),
    });
    const client = createClient();

    await expect(client.embed(["a"], "document")).rejects.toMatchObject({ name: "ModelUnavailableError" });

    isInstalled = true;
    await client.embed(["a"], "document");
    expect(calls.filter(({ path }) => path === "/api/tags")).toHaveLength(2);
  });

  it("marks a question as one for nomic-embed-text, in any version, and for no other model", async () => {
    const models = ["nomic-embed-text:latest", "nomic-embed-text:v1.5", "all-minilm:latest"];
    const calls = stubOllama({
      "/api/tags": () => Response.json({ models: models.map((name) => ({ name })) }),
      "/api/embed": embedAll,
    });

    for (const model of [undefined, "nomic-embed-text:v1.5", "all-minilm"]) {
      await createClient(model).embed(["how much"], "query");
    }

    expect(calls.flatMap(({ body }) => (body ? [body.input[0]] : []))).toEqual([
      "search_query: how much",
      "search_query: how much",
      "how much",
    ]);
  });
});
