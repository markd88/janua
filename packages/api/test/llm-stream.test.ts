import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { LlmClient } from "../src/clients/llm/llm-types.js";
import { modelFailureKind } from "../src/clients/llm/model-failure-kind.js";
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

/** The same bytes as the network may cut them: as they are written, all at once, and in pieces of a few sizes. */
function networkChunks(pieces: string[]): string[][] {
  const whole = pieces.join("");
  const cut = (size: number) => whole.match(new RegExp(`[^]{1,${size}}`, "g")) ?? [];
  return [pieces, [whole], ...[1, 2, 3, 7, 16, 64].map(cut)];
}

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
    [
      "OpenAI, with a cut event after the finish reason",
      openAi,
      [sse("Hello"), 'data: {"choices":[{"finish_reason":"stop"}]}\n\n', 'data: {"choices":[],"usage":{"total_to'],
    ],
    ["OpenAI, with something else after its last line", openAi, [sse("Hello"), "data: [DONE]\n\n", "data: bye"]],
    ["OpenAI, with a whole event after its last line", openAi, [sse("Hello"), "data: [DONE]\n\n", "data: bye\n\n"]],
    ["OpenAI, with a space after its last line", openAi, [sse("Hello"), "data: [DONE] "]],
    ["Ollama", ollama, [line("Hel"), line("lo"), '{"done":true}\n']],
    ["Ollama, without a line break at the end", ollama, [line("Hello"), '{"done":true}']],
  ])("is complete: %s", async (_, client, pieces) => {
    for (const chunks of networkChunks(pieces)) {
      vi.stubGlobal("fetch", async () => streamOf(...chunks));

      expect(await read(client), JSON.stringify(chunks)).toBe("Hello");
    }
  });

  describe.each([
    ["OpenAI, an error", openAi, [sse("Hel"), `data: ${ERROR}\n\n`, "data: [DONE]\n\n"]],
    ["OpenAI, an error at the very end", openAi, [sse("Hel"), `data: ${ERROR}`]],
    [
      "OpenAI, an error as the finish reason",
      openAi,
      [
        sse("Hel"),
        'data: {"choices":[{"delta":{"content":""},"finish_reason":"error","error":{"message":"sk-secret"}}]}\n\n',
        "data: [DONE]\n\n",
      ],
    ],
    [
      "OpenAI, an error in place of a piece",
      openAi,
      [sse("Hel"), 'data: {"object":"error","message":"sk-secret","code":50001}\n\n', "data: [DONE]\n\n"],
    ],
    ["OpenAI, no end", openAi, [sse("Hel")]],
    ["OpenAI, cut in the middle of a piece", openAi, [sse("Hel"), 'data: {"choices":[{"delta":{"content":"sk-secret']],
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
      for (const chunks of networkChunks(pieces)) {
        vi.stubGlobal("fetch", async () => streamOf(...chunks));

        const error = await read(client).catch((caught: unknown) => caught);

        expect(error, JSON.stringify(chunks)).toMatchObject({ name: "LlmStreamError" });
        expect(String(error)).not.toContain("sk-secret");
      }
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

  it.each([
    ["OpenAI", openAi, [sse("Hel"), `data: ${ERROR}\n\n`]],
    ["Ollama", ollama, [line("Hel"), '{"error":"out of memory"}\n']],
  ])("is given up after an error, also when the provider keeps it open: %s", async (_, client, pieces) => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
      },
      cancel,
    });
    vi.stubGlobal("fetch", async () => new Response(body));

    await expect(read(client)).rejects.toMatchObject({ name: "LlmStreamError" });

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("the connection to a model provider", () => {
  const OPENAI_ANSWER = [sse("Hel"), sse("lo"), "data: [DONE]\n\n"];
  const OLLAMA_ANSWER = [line("Hel"), line("lo"), '{"done":true}\n'];

  /** A provider on this machine. `handle` gets each request once its body has been read. */
  async function listen(handle: RequestListener) {
    let connections = 0;
    const server = createServer((request, response) => {
      request.resume().on("end", () => handle(request, response));
    }).on("connection", () => (connections += 1));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => {
      server.close();
      server.closeAllConnections();
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { baseUrl, connections: () => connections };
  }

  const PROVIDERS = [
    ["OpenAI", (baseUrl: string) => new OpenAiClient({ apiKey: "k", model: "m", baseUrl }), OPENAI_ANSWER],
    ["Ollama", (baseUrl: string) => new OllamaClient({ model: "m", baseUrl }), OLLAMA_ANSWER],
  ] as const;

  it.each(PROVIDERS)("is used again for the next answer: %s", async (_, createClient, answer) => {
    let end = () => undefined as unknown;
    const { baseUrl, connections } = await listen((_request, response) => {
      for (const piece of answer) response.write(piece);
      end = () => response.end();
    });
    const client = createClient(baseUrl);

    for (let index = 0; index < 10; index += 1) {
      expect(await read(client)).toBe("Hello");
      // A moment after the last piece, as most providers do.
      end();
    }

    // Not always 1: an answer is complete a moment before its connection is free.
    expect(connections()).toBeLessThanOrEqual(3);
  });

  it.each([
    ["OpenAI", openAi, OPENAI_ANSWER],
    ["Ollama", ollama, OLLAMA_ANSWER],
  ])("does not hold up a complete answer when it stays open, and is closed after a while: %s", async (...args) => {
    const [, client, answer] = args;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        for (const piece of answer) controller.enqueue(encoder.encode(piece));
      },
      cancel,
    });
    vi.stubGlobal("fetch", async () => new Response(body));

    expect(await read(client)).toBe("Hello");

    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["OpenAI", openAi, OPENAI_ANSWER],
    ["Ollama", ollama, OLLAMA_ANSWER],
  ])("cannot make a complete answer fail when it breaks afterwards: %s", async (_, client, answer) => {
    const pieces = answer.map((piece) => encoder.encode(piece));
    const body = new ReadableStream({
      pull(controller) {
        const piece = pieces.shift();
        if (piece) controller.enqueue(piece);
        else controller.error(new TypeError("terminated"));
      },
    });
    vi.stubGlobal("fetch", async () => new Response(body));

    expect(await read(client)).toBe("Hello");
  });

  it.each([
    ["before its first byte", "unreachable", undefined],
    ["after its first bytes", "other", "piece"],
  ])("counts by when it breaks: %s", async (_, kind, start) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [, createClient, [piece]] of PROVIDERS) {
      const { baseUrl } = await listen((request, response) => {
        const cut = () => void request.socket.destroy();
        if (start) response.write(piece, cut);
        else cut();
      });
      const client = createClient(baseUrl);
      const { app, db } = createTestApp({ llm: { chat: (messages) => client.chat(messages) } });

      expect(await chat(app, "What do you sell?")).toContain("event: error");

      // The check of the topic, and the answer.
      expect(
        db.$client.prepare("SELECT metric, count FROM daily_counts WHERE metric LIKE 'model_failure_%'").all(),
      ).toEqual([{ metric: `model_failure_${kind}`, count: 2 }]);
    }
  });

  it("counts vectors that break off as the same kind", async () => {
    const { baseUrl } = await listen((request, response) => {
      response.write('{"data":[', () => void request.socket.destroy());
    });
    const client = new OpenAiClient({ apiKey: "k", model: "m", baseUrl });

    const error = await client.embed(["a"], "query").catch((caught: unknown) => caught);

    expect(modelFailureKind(error)).toBe("other");
  });
});
