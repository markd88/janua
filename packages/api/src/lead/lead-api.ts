import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { ADMIN_SECURITY, errorResponses, idParamsSchema, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { pageSchema, paginate, paginationQuerySchema } from "../common/http/pagination.js";
import { visitorRequestSchema } from "../conversation/conversation-types.js";
import type { LeadService } from "./lead-service.js";
import {
  LEAD_STATUSES,
  leadCountsSchema,
  leadFilterSchema,
  leadSchema,
  leadSortSchema,
  NOTIFICATION_STATUSES,
} from "./lead-types.js";

const leadSubmissionSchema = visitorRequestSchema
  .extend({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(254).or(z.literal("")).optional(),
    phone: z.string().trim().max(256).optional(),
    company: z.string().trim().max(256).optional(),
    message: z.string().trim().min(1).max(2_000),
  })
  .meta({ id: "LeadSubmission" });

const submitLeadRoute = createRoute({
  method: "post",
  path: "/api/lead",
  operationId: "submitLead",
  tags: ["Leads"],
  summary: "Submit the widget's lead form",
  description:
    "A visitor who submits again in the same conversation, or with the same email within 24 hours, " +
    "updates the earlier lead. The response is the same as for a new lead.",
  request: { body: jsonBody(leadSubmissionSchema) },
  responses: {
    201: jsonResponse(
      "The lead is saved.",
      z.object({
        success: z.literal(true),
        leadId: z.string(),
        notificationStatus: z.enum(NOTIFICATION_STATUSES),
      }),
    ),
    ...errorResponses(400, 401, 413),
  },
});

const listLeadsRoute = createRoute({
  method: "get",
  path: "/api/admin/leads",
  operationId: "listLeads",
  tags: ["Leads"],
  summary: "List the leads, newest first unless sorted otherwise",
  description: "The filter, search and sort apply to all leads, then the page is cut.",
  security: ADMIN_SECURITY,
  request: { query: paginationQuerySchema.extend(leadFilterSchema.shape).extend(leadSortSchema.shape) },
  responses: { 200: jsonResponse("One page of leads.", pageSchema(leadSchema)), ...errorResponses(400, 401, 403) },
});

const updateLeadStatusRoute = createRoute({
  method: "patch",
  path: "/api/admin/leads/{id}/status",
  operationId: "updateLeadStatus",
  tags: ["Leads"],
  summary: "Change a lead's status",
  security: ADMIN_SECURITY,
  request: {
    params: idParamsSchema,
    body: jsonBody(z.object({ status: z.enum(LEAD_STATUSES) }).meta({ id: "LeadStatusUpdate" })),
  },
  responses: {
    200: jsonResponse("The updated lead.", z.object({ lead: leadSchema })),
    ...errorResponses(400, 401, 403, 404, 413),
  },
});

const countLeadsRoute = createRoute({
  method: "get",
  path: "/api/admin/leads/counts",
  operationId: "countLeads",
  tags: ["Leads"],
  summary: "Count the leads of each status",
  security: ADMIN_SECURITY,
  responses: { 200: jsonResponse("The counts.", leadCountsSchema), ...errorResponses(401, 403) },
});

const exportLeadsRoute = createRoute({
  method: "get",
  path: "/api/admin/leads/export",
  operationId: "exportLeads",
  tags: ["Leads"],
  summary: "Download the leads as a CSV file, newest first",
  security: ADMIN_SECURITY,
  request: { query: leadFilterSchema },
  responses: {
    200: {
      description: "Every matching lead, as an attachment named janua-leads-YYYY-MM-DD.csv (the date in UTC).",
      content: { "text/csv": { schema: z.string() } },
    },
    ...errorResponses(400, 401, 403),
  },
});

const deleteLeadRoute = createRoute({
  method: "delete",
  path: "/api/admin/leads/{id}",
  operationId: "deleteLead",
  tags: ["Leads"],
  summary: "Delete a lead",
  description: "Its conversation is kept, and expires as any other.",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema },
  responses: { 204: { description: "The lead is deleted." }, ...errorResponses(400, 401, 403, 404) },
});

export function createLeadApi({ leadService }: { leadService: LeadService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(submitLeadRoute, async (c) => {
    const { id, notificationStatus } = await leadService.submit(c.req.valid("json"));
    return c.json({ success: true as const, leadId: id, notificationStatus }, 201);
  });

  api.openapi(listLeadsRoute, (c) => {
    const { page, limit, ...query } = c.req.valid("query");
    return c.json(paginate(leadService.list(query), { page, limit }), 200);
  });

  api.openapi(countLeadsRoute, (c) => c.json(leadService.countByStatus(), 200));

  api.openapi(exportLeadsRoute, (c) => {
    const date = new Date().toISOString().slice(0, 10);
    return c.body(leadService.exportCsv(c.req.valid("query")), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="janua-leads-${date}.csv"`,
    });
  });

  api.openapi(deleteLeadRoute, (c) => {
    leadService.delete(c.req.valid("param").id);
    return c.body(null, 204);
  });

  api.openapi(updateLeadStatusRoute, (c) =>
    c.json({ lead: leadService.updateStatus(c.req.valid("param").id, c.req.valid("json").status) }, 200),
  );

  return api;
}
