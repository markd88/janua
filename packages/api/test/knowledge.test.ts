import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { FakeEmbedder } from "./fake-embedder.js";
import { adminHeaders, createDemoKnowledgeService, createTestApp } from "./test-app.js";

describe("KnowledgeContextBuilder", () => {
  it("returns prompt text and provenance before generation", async () => {
    const { context } = await createDemoKnowledgeService().buildContext("What services do you offer?");

    expect(context.promptPart).toContain("Business Info:");
    expect(context.promptPart).toContain("Q&A:");
    expect(context.sources.some((source) => source.type === "qa")).toBe(true);
  });
});

describe("Knowledge API", () => {
  it("updates business info and uses it in widget-safe config paths", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/admin/business-info", {
      method: "PUT",
      body: JSON.stringify({
        businessName: "Ada Repairs",
        phone: "+1-555-0199",
        email: "hello@adarepairs.test",
        address: "42 Analytical Engine Way",
        storeHours: "Always",
        services: "Ada Repairs fixes analytical engines and related equipment.",
        customFields: { warranty: "90 days" },
      }),
      headers: adminHeaders(),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ businessInfo: { businessName: "Ada Repairs" } });

    const widgetConfig = await app.request("/api/widget-config?siteToken=dev-site-token");
    await expect(widgetConfig.json()).resolves.toMatchObject({ siteName: "Ada Repairs" });
  });

  it("accepts 20 custom fields and refuses 21, saying how many are allowed", async () => {
    const { app } = createTestApp();
    const save = (count: number) =>
      app.request("/api/admin/business-info", {
        method: "PUT",
        body: JSON.stringify({
          businessName: "Ada Repairs",
          phone: "",
          email: "",
          address: "",
          storeHours: "",
          services: "",
          customFields: Object.fromEntries(Array.from({ length: count }, (_, index) => [`field ${index}`, "value"])),
        }),
        headers: adminHeaders(),
      });

    expect((await save(20)).status).toBe(200);

    const refused = await save(21);
    expect(refused.status).toBe(400);
    await expect(refused.json()).resolves.toEqual({
      error: { code: "REQUEST_INVALID", message: "customFields: At most 20 custom fields are allowed" },
    });
  });

  it("creates, updates, and deletes Q&A pairs", async () => {
    const { app } = createTestApp();
    const create = await app.request("/api/admin/knowledge", {
      method: "POST",
      body: JSON.stringify({ question: "Do you repair clocks?", answer: "Yes.", tags: ["repair"] }),
      headers: adminHeaders(),
    });
    const created = await create.json();

    expect(create.status).toBe(201);
    expect(created.qaPair.question).toBe("Do you repair clocks?");

    const update = await app.request(`/api/admin/knowledge/${created.qaPair.id}`, {
      method: "PUT",
      body: JSON.stringify({ question: "Do you repair clocks?", answer: "Yes, every weekday.", tags: ["repair"] }),
      headers: adminHeaders(),
    });
    const updated = await update.json();

    expect(update.status).toBe(200);
    expect(updated.qaPair.answer).toBe("Yes, every weekday.");

    const remove = await app.request(`/api/admin/knowledge/${created.qaPair.id}`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(remove.status).toBe(204);
    await expect(remove.text()).resolves.toBe("");

    const list = await app.request("/api/admin/knowledge", { headers: adminHeaders() });
    expect((await list.json()).items.map((pair: { id: string }) => pair.id)).toEqual(["qa_demo_1"]);
  });

  it("does not send the vector of an FAQ", async () => {
    const { app, services } = createTestApp({ llm: new FakeEmbedder() });
    await services.retrievalService.reembedOutdated();

    const { items } = await (await app.request("/api/admin/knowledge", { headers: adminHeaders() })).json();

    expect(Object.keys(items[0]).sort()).toEqual(["answer", "createdAt", "id", "question", "tags", "updatedAt"]);
  });

  it("returns NOT_FOUND when updating a missing FAQ, without creating it", async () => {
    const { app, services } = createTestApp();
    const response = await app.request("/api/admin/knowledge/missing", {
      method: "PUT",
      body: JSON.stringify({ question: "Do you repair clocks?", answer: "Yes.", tags: [] }),
      headers: adminHeaders(),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: { code: "NOT_FOUND", message: "FAQ not found" } });
    expect(services.knowledgeService.listQaPairs().map((pair) => pair.id)).toEqual(["qa_demo_1"]);
  });

  it("paginates FAQ pairs", async () => {
    const { app } = createTestApp();
    await app.request("/api/admin/knowledge", {
      method: "POST",
      body: JSON.stringify({ question: "Do you offer emergency plumbing?", answer: "Yes.", tags: ["urgent"] }),
      headers: adminHeaders(),
    });
    await app.request("/api/admin/knowledge", {
      method: "POST",
      body: JSON.stringify({ question: "Do you install cabinets?", answer: "Yes.", tags: ["renovation"] }),
      headers: adminHeaders(),
    });

    const response = await app.request("/api/admin/knowledge?page=1&limit=1", {
      headers: adminHeaders(),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 1, total: 3 });
  });
});

describe("Demo content", () => {
  it("fills a new database with the demo business info and FAQ", () => {
    const { db } = createTestApp();

    expect(createBusinessInfoDao(db).get().businessName).toBe("Janua Spa");
    expect(
      createKnowledgeDao(db)
        .list()
        .find((pair) => pair.id === "qa_demo_1")?.answer,
    ).toContain("Janua Spa");
  });

  it("does not bring the demo FAQ back after a restart once every FAQ is deleted", () => {
    const { db, services } = createTestApp();
    services.knowledgeService.deleteQaPair("qa_demo_1");

    expect(createTestApp({ db }).services.knowledgeService.listQaPairs()).toEqual([]);
  });

  it("does not add the demo FAQ to a database that already has FAQs", () => {
    const db = openDatabase(":memory:");
    createKnowledgeDao(db).create({ id: "qa_own", question: "Do you repair clocks?", answer: "Yes.", tags: [] });

    expect(
      createTestApp({ db })
        .services.knowledgeService.listQaPairs()
        .map((pair) => pair.id),
    ).toEqual(["qa_own"]);
  });

  it("keeps customized business info when the app starts again", () => {
    const { db, services } = createTestApp();
    services.knowledgeService.setBusinessInfo({
      businessName: "Custom Wellness",
      phone: "+1-555-0199",
      email: "hello@custom.example",
      address: "99 Custom Street",
      storeHours: "Daily 9am-6pm",
      services: "Custom Wellness offers massage services.",
      customFields: {},
    });
    services.knowledgeService.updateQaPair("qa_demo_1", { question: "Custom?", answer: "Yes.", tags: [] });

    const { knowledgeService } = createTestApp({ db }).services;

    expect(knowledgeService.getBusinessInfo().businessName).toBe("Custom Wellness");
    expect(knowledgeService.getBusinessInfo().phone).toBe("+1-555-0199");
    expect(knowledgeService.listQaPairs()).toEqual([expect.objectContaining({ id: "qa_demo_1", answer: "Yes." })]);
  });
});
