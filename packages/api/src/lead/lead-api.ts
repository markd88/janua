import { Hono } from "hono";
import { z } from "zod";
import { readJsonBody } from "../common/http/json-body.js";
import { paginate, parsePagination } from "../common/http/pagination.js";
import { visitorRequestSchema } from "../conversation/conversation-types.js";
import type { LeadService } from "./lead-service.js";
import { LEAD_STATUSES } from "./lead-types.js";

const leadSchema = visitorRequestSchema.extend({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254).or(z.literal("")).optional(),
  phone: z.string().trim().max(256).optional(),
  company: z.string().trim().max(256).optional(),
  message: z.string().trim().min(1).max(2_000),
});

const leadStatusSchema = z.object({
  status: z.enum(LEAD_STATUSES),
});

export function createLeadApi({ leadService }: { leadService: LeadService }): Hono {
  const api = new Hono();

  api.post("/api/lead", async (c) => {
    const body = leadSchema.parse(await readJsonBody(c));
    const { id, notificationStatus } = await leadService.submit(body);
    return c.json({ success: true, leadId: id, notificationStatus });
  });

  api.get("/api/admin/leads", (c) => {
    const { items, pagination } = paginate(leadService.list(), parsePagination(c));
    return c.json({ leads: items, pagination });
  });

  api.patch("/api/admin/leads/:id/status", async (c) => {
    const { status } = leadStatusSchema.parse(await readJsonBody(c));
    return c.json({ lead: leadService.updateStatus(c.req.param("id"), status) });
  });

  return api;
}
