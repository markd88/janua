import { Hono } from "hono";
import { z } from "zod";
import { readJsonBody } from "../common/http/json-body.js";
import { paginate, parsePagination } from "../common/http/pagination.js";
import type { KnowledgeService } from "./knowledge-service.js";

const businessInfoSchema = z.object({
  business_name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(256),
  email: z.string().trim().email().max(254).or(z.literal("")),
  address: z.string().trim().max(500),
  store_hours: z.string().trim().max(500),
  services: z.string().trim().max(4_000),
  custom_fields: z.record(z.string().trim().max(120), z.string().trim().max(1_000)).default({}),
});

const qaPairSchema = z.object({
  question: z.string().trim().min(1).max(1_000),
  answer: z.string().trim().min(1).max(8_000),
  tags: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
});

export function createKnowledgeApi({ knowledgeService }: { knowledgeService: KnowledgeService }): Hono {
  const api = new Hono();

  api.get("/api/admin/business-info", (c) => c.json({ businessInfo: knowledgeService.getBusinessInfo() }));

  api.put("/api/admin/business-info", async (c) => {
    const body = businessInfoSchema.parse(await readJsonBody(c));
    return c.json({ businessInfo: knowledgeService.setBusinessInfo(body) });
  });

  api.get("/api/admin/knowledge", (c) => {
    const { items, pagination } = paginate(knowledgeService.listQaPairs(), parsePagination(c));
    return c.json({ qaPairs: items, pagination });
  });

  api.post("/api/admin/knowledge", async (c) => {
    const body = qaPairSchema.parse(await readJsonBody(c));
    return c.json({ qaPair: knowledgeService.upsertQaPair(body) }, 201);
  });

  api.put("/api/admin/knowledge/:id", async (c) => {
    const body = qaPairSchema.parse(await readJsonBody(c));
    return c.json({ qaPair: knowledgeService.upsertQaPair({ ...body, id: c.req.param("id") }) });
  });

  api.delete("/api/admin/knowledge/:id", (c) => {
    knowledgeService.deleteQaPair(c.req.param("id"));
    return c.json({ deleted: true });
  });

  return api;
}
