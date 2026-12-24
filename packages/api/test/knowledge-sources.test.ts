import { sql } from "drizzle-orm";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaClient } from "../src/clients/llm/ollama-client.js";
import { createPassageDao } from "../src/knowledge/passage-dao.js";
import { createSourceDao } from "../src/knowledge/source-dao.js";
import { FakeCrawler, fakePage } from "./fake-crawler.js";
import { FakeEmbedder } from "./fake-embedder.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const PATH = "/api/admin/knowledge-sources";
const PRICES = {
  type: "text",
  name: "Prices",
  text: "# Massage\nA massage costs $80.\n\n# Facial\nA facial costs $60.",
};

function send(app: Hono, method: string, path: string, body?: unknown) {
  return app.request(path, { method, body: body && JSON.stringify(body), headers: adminHeaders() });
}

/** A source as the list has it. */
function withoutText(source: Record<string, unknown>) {
  return { ...source, text: undefined };
}

async function list(app: Hono) {
  return (await send(app, "GET", PATH)).json();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Knowledge sources API", () => {
  it("adds a text source, ready with its passage count, and lists it", async () => {
    const { app } = createTestApp();

    const response = await send(app, "POST", PATH, PRICES);
    const { source } = await response.json();

    expect(response.status).toBe(201);
    expect(source).toMatchObject({
      type: "text",
      name: "Prices",
      text: PRICES.text,
      status: "ready",
      warnings: [],
      pagesFound: 0,
      pagesRead: 0,
      passageCount: 2,
    });
    expect(source).not.toHaveProperty("url");
    expect(source).not.toHaveProperty("error");
    const listed = await list(app);
    expect(listed).toEqual({ sources: [withoutText(source)], searchByMeaning: false, demoLeftOut: true });
    expect(listed.sources[0]).not.toHaveProperty("text");
  });

  it("returns one source with its text", async () => {
    const { app } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();

    const response = await send(app, "GET", `${PATH}/${source.id}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ source });
    expect(source.text).toBe(PRICES.text);
  });

  it("returns a source only to a signed-in merchant", async () => {
    const { app } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();

    expect((await app.request(`${PATH}/${source.id}`)).status).toBe(401);
  });

  it("says that search by meaning is on when the provider has an embedding model", async () => {
    const { app } = createTestApp({ llm: new FakeEmbedder() });

    expect(await list(app)).toEqual({ sources: [], searchByMeaning: true, demoLeftOut: false });
  });

  it("adds and edits a source when embedding fails, and says so in a warning", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const llm = new FakeEmbedder();
    llm.failure = new Error("down");
    const { app } = createTestApp({ llm });
    const warnings = [expect.stringMatching(/^Search by meaning is off for this source: /)];

    const added = await send(app, "POST", PATH, PRICES);
    const { source } = await added.json();
    expect(added.status).toBe(201);
    expect(source).toMatchObject({ status: "ready", passageCount: 2, warnings });

    const edited = await send(app, "PUT", `${PATH}/${source.id}`, { name: "New", text: "A sauna costs $20." });
    expect(edited.status).toBe(200);
    expect((await edited.json()).source).toMatchObject({ name: "New", status: "ready", warnings });
  });

  it("never shows the address of the model service, which can hold a password", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const baseUrl = "http://user:secret@ollama.internal:11434";
    const message = `Request cannot be constructed from a URL that includes credentials: ${baseUrl}/api/tags`;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError(message)));
    const { app, db } = createTestApp({ llm: new OllamaClient({ baseUrl, model: "llama3.2:3b" }) });

    const answer = await (await send(app, "POST", PATH, PRICES)).text();

    const stored = createSourceDao(db).list()[0].warnings;
    expect(stored).toEqual(["Search by meaning is off for this source: the request to the model service failed"]);
    expect(`${answer} ${stored.join()} ${log.mock.calls.join()}`).not.toMatch(/secret|ollama\.internal/);
  });

  it("says whether the demo business info is being left out for the sources", async () => {
    const { app } = createTestApp();
    expect((await list(app)).demoLeftOut).toBe(false);

    await send(app, "POST", PATH, PRICES);
    expect((await list(app)).demoLeftOut).toBe(true);

    await send(app, "PUT", "/api/admin/business-info", {
      businessName: "Northern Harbor",
      phone: "",
      email: "",
      address: "",
      storeHours: "",
      services: "",
    });
    expect((await list(app)).demoLeftOut).toBe(false);
  });

  it("replaces the passages when a text source is edited", async () => {
    const { app, db } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();

    const response = await send(app, "PUT", `${PATH}/${source.id}`, {
      name: "New prices",
      text: "A sauna costs $20.",
    });

    expect(response.status).toBe(200);
    expect((await response.json()).source).toMatchObject({ name: "New prices", passageCount: 1 });
    expect(createPassageDao(db).searchByWords("massage", 20)).toEqual([]);
    expect(createPassageDao(db).searchByWords("sauna", 20)).toMatchObject([
      { passage: { pageTitle: "New prices", content: "A sauna costs $20." }, source: { id: source.id } },
    ]);
  });

  it("removes a source and its passages", async () => {
    const { app, db } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();

    expect((await send(app, "DELETE", `${PATH}/${source.id}`)).status).toBe(204);

    expect((await list(app)).sources).toEqual([]);
    expect(createPassageDao(db).countAll()).toBe(0);
    expect(createPassageDao(db).searchByWords("massage", 20)).toEqual([]);
  });

  it("answers NOT_FOUND for a source that does not exist", async () => {
    const { app } = createTestApp();

    const get = await send(app, "GET", `${PATH}/missing`);
    const update = await send(app, "PUT", `${PATH}/missing`, { name: "N", text: "T" });
    const remove = await send(app, "DELETE", `${PATH}/missing`);

    expect(get.status).toBe(404);
    await expect(get.json()).resolves.toEqual({ error: { code: "NOT_FOUND", message: "Source not found" } });
    expect(update.status).toBe(404);
    expect(remove.status).toBe(404);
    await expect(remove.json()).resolves.toEqual({ error: { code: "NOT_FOUND", message: "Source not found" } });
  });

  it("refuses to replace a website source with a text", async () => {
    const { app, db } = createTestApp();
    const website = createSourceDao(db).create({
      type: "website",
      name: "spa",
      url: "https://spa.example",
      status: "ready",
    });

    const response = await send(app, "PUT", `${PATH}/${website.id}`, { name: "N", text: "T" });

    expect(response.status).toBe(400);
    expect((await list(app)).sources).toEqual([website]);
  });

  it.each([
    ["a text over 30,000 characters", { type: "text", name: "Long", text: "a".repeat(30_001) }, /^text: /],
    ["an empty name", { type: "text", name: " ", text: "Something." }, /^name: /],
    ["an empty text", { type: "text", name: "Empty", text: " " }, /^text: /],
    ["headings without text", { type: "text", name: "Headings", text: "# Prices" }, /^text: /],
    ["a website that is not http or https", { type: "website", url: "ftp://spa.example" }, /^url: /],
    ["a website address with a username", { type: "website", url: "https://user@spa.example" }, /^url: /],
    ["a website address with a password", { type: "website", url: "https://user:secret@spa.example" }, /^url: /],
  ])("refuses %s", async (_case, body, message) => {
    const { app } = createTestApp();

    const response = await send(app, "POST", PATH, body);
    const { error } = await response.json();

    expect(response.status).toBe(400);
    expect(error.code).toBe("REQUEST_INVALID");
    expect(error.message).toMatch(message);
    expect((await list(app)).sources).toEqual([]);
  });

  it("adds a website, shows its progress in the list, and reads it again on request", async () => {
    const crawler = new FakeCrawler();
    const { app } = createTestApp({ crawler });

    const added = await send(app, "POST", PATH, { type: "website", url: "https://spa.example:8443/en#top" });
    const { source } = await added.json();
    expect(added.status).toBe(201);
    expect(source).toMatchObject({
      ...{ type: "website", name: "spa.example:8443", url: "https://spa.example:8443/en" },
      ...{ status: "waiting", passageCount: 0 },
    });

    crawler.crawls[0].progress(12, 3);
    expect((await list(app)).sources).toMatchObject([{ status: "reading", pagesFound: 12, pagesRead: 3 }]);

    crawler.crawls[0].finish([fakePage("/", "A massage costs $80.")]);
    await vi.waitFor(async () => expect((await list(app)).sources).toMatchObject([{ status: "ready" }]));

    const again = await send(app, "POST", `${PATH}/${source.id}/recrawl`);
    expect(again.status).toBe(200);
    expect((await again.json()).source).toMatchObject({ id: source.id, status: "waiting", passageCount: 1 });
  });

  it.each([
    "https://spa.example/en",
    "https://SPA.example/en/",
    "https://spa.example:443/en#prices",
    "https://spa.example/en?utm_source=mail",
  ])("refuses %s when the website is already a source", async (url) => {
    const { app } = createTestApp();
    await send(app, "POST", PATH, { type: "website", url: "https://spa.example/en/" });

    const response = await send(app, "POST", PATH, { type: "website", url });

    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe("This website is already a source");
    expect((await list(app)).sources).toHaveLength(1);
  });

  it("accepts another part of a website that is already a source", async () => {
    const { app } = createTestApp();
    await send(app, "POST", PATH, { type: "website", url: "https://spa.example/en" });

    expect((await send(app, "POST", PATH, { type: "website", url: "https://spa.example/fr" })).status).toBe(201);
  });

  it("refuses to read a source again that is missing or a text", async () => {
    const { app } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();

    expect((await send(app, "POST", `${PATH}/missing/recrawl`)).status).toBe(404);
    expect((await send(app, "POST", `${PATH}/${source.id}/recrawl`)).status).toBe(400);
    expect((await list(app)).sources).toEqual([withoutText(source)]);
  });

  it("refuses a text that would make more than 2,000 passages", async () => {
    const { app } = createTestApp();
    const text = Array.from({ length: 2_001 }, (_, index) => `# ${index}\nx`).join("\n");

    const response = await send(app, "POST", PATH, { type: "text", name: "Many", text });

    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain("2,000");
  });

  it("refuses a text that would pass 10,000 passages in total, but lets one be edited within the limit", async () => {
    const { app, db } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();
    const other = createSourceDao(db).create({ type: "text", name: "Big", text: "big", status: "ready" });
    createPassageDao(db).replaceForSource(
      other.id,
      Array.from({ length: 9_998 }, (_, index) => ({ pageTitle: "Big", heading: "", content: `Item ${index}` })),
    );

    const added = await send(app, "POST", PATH, { type: "text", name: "One more", text: "One more." });
    const edited = await send(app, "PUT", `${PATH}/${source.id}`, PRICES);

    expect(added.status).toBe(400);
    expect((await added.json()).error.message).toContain("10,000");
    expect(edited.status).toBe(200);
  });

  it.each([
    [
      "the passages",
      sql`CREATE TRIGGER fail BEFORE INSERT ON knowledge_passages BEGIN SELECT RAISE(ABORT, 'full'); END`,
    ],
    ["the source", sql`CREATE TRIGGER fail BEFORE UPDATE ON knowledge_sources BEGIN SELECT RAISE(ABORT, 'full'); END`],
  ])("keeps the old text and passages when writing %s fails during an edit", async (_case, trigger) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp();
    const { source } = await (await send(app, "POST", PATH, PRICES)).json();
    db.run(trigger);

    const response = await send(app, "PUT", `${PATH}/${source.id}`, { name: "New", text: "A sauna costs $20." });

    expect(response.status).toBe(500);
    expect(await (await send(app, "GET", `${PATH}/${source.id}`)).json()).toEqual({ source });
    expect(createPassageDao(db).searchByWords("sauna", 20)).toEqual([]);
    expect(createPassageDao(db).searchByWords("massage", 20)).toHaveLength(1);
  });

  it("leaves no source behind when writing its passages fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp();
    db.run(sql`CREATE TRIGGER fail BEFORE INSERT ON knowledge_passages BEGIN SELECT RAISE(ABORT, 'full'); END`);

    const response = await send(app, "POST", PATH, PRICES);

    expect(response.status).toBe(500);
    expect((await list(app)).sources).toEqual([]);
  });

  it.each([
    ["GET", PATH],
    ["POST", PATH],
    ["PUT", `${PATH}/some-id`],
    ["DELETE", `${PATH}/some-id`],
    ["POST", `${PATH}/some-id/recrawl`],
  ])("answers 401 to %s %s without a session", async (method, path) => {
    const { app } = createTestApp();

    const response = await app.request(path, { method, headers: { "Content-Type": "application/json" } });

    expect(response.status).toBe(401);
  });
});
