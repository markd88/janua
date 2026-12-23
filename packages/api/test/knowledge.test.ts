import { describe, expect, it } from "vitest";
import { createBusinessInfoDao } from "../src/knowledge/business-info-dao.js";
import { createKnowledgeDao } from "../src/knowledge/knowledge-dao.js";
import { adminHeaders, createDemoKnowledgeService, createTestApp } from "./test-app.js";

describe("KnowledgeContextBuilder", () => {
  it("returns prompt text and provenance before generation", () => {
    const { context } = createDemoKnowledgeService().buildContext("What services do you offer?");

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
        business_name: "Ada Repairs",
        phone: "+1-555-0199",
        email: "hello@adarepairs.test",
        address: "42 Analytical Engine Way",
        store_hours: "Always",
        services: "Ada Repairs fixes analytical engines and related equipment.",
        custom_fields: { warranty: "90 days" },
      }),
      headers: adminHeaders(),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ businessInfo: { business_name: "Ada Repairs" } });

    const widgetConfig = await app.request("/api/widget-config?siteToken=dev-site-token");
    await expect(widgetConfig.json()).resolves.toMatchObject({ siteName: "Ada Repairs" });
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
    await expect(remove.json()).resolves.toEqual({ deleted: true });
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
    expect(body.qaPairs).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 1, limit: 1, total: 3 });
  });
});

describe("Demo content", () => {
  it("fills a new database with the demo business info and FAQ", () => {
    const { db } = createTestApp();

    expect(createBusinessInfoDao(db).get().business_name).toBe("Janua Spa");
    expect(
      createKnowledgeDao(db)
        .list()
        .find((pair) => pair.id === "qa_demo_1")?.answer,
    ).toContain("Janua Spa");
  });

  it("keeps customized business info when the app starts again", () => {
    const { db, services } = createTestApp();
    services.knowledgeService.setBusinessInfo({
      business_name: "Custom Wellness",
      phone: "+1-555-0199",
      email: "hello@custom.example",
      address: "99 Custom Street",
      store_hours: "Daily 9am-6pm",
      services: "Custom Wellness offers massage services.",
      custom_fields: {},
    });
    services.knowledgeService.upsertQaPair({ id: "qa_demo_1", question: "Custom?", answer: "Yes.", tags: [] });

    const { knowledgeService } = createTestApp({ db }).services;

    expect(knowledgeService.getBusinessInfo().business_name).toBe("Custom Wellness");
    expect(knowledgeService.getBusinessInfo().phone).toBe("+1-555-0199");
    expect(knowledgeService.listQaPairs()).toEqual([expect.objectContaining({ id: "qa_demo_1", answer: "Yes." })]);
  });
});
