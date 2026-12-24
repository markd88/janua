import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { ADMIN_SECURITY, errorResponses, idParamsSchema, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { pageSchema, paginate, paginationQuerySchema } from "../common/http/pagination.js";
import type { KnowledgeService } from "./knowledge-service.js";
import {
  businessInfoSchema,
  contentSourceListItemSchema,
  contentSourceSchema,
  qaPairSchema,
} from "./knowledge-types.js";
import type { SourceService } from "./source-service.js";

const MAX_CUSTOM_FIELDS = 20;

const businessInfoInputSchema = z
  .object({
    businessName: z.string().trim().min(1).max(160),
    phone: z.string().trim().max(256),
    email: z.string().trim().email().max(254).or(z.literal("")),
    address: z.string().trim().max(500),
    storeHours: z.string().trim().max(500),
    services: z.string().trim().max(4_000),
    customFields: z
      .record(z.string().trim().max(120), z.string().trim().max(1_000))
      // Keeps the largest valid body under the limit on a request's size, so that a form too full gets this message.
      .refine((fields) => Object.keys(fields).length <= MAX_CUSTOM_FIELDS, {
        error: `At most ${MAX_CUSTOM_FIELDS} custom fields are allowed`,
      })
      .default({}),
  })
  .meta({ id: "BusinessInfoInput" });

const qaPairInputSchema = z
  .object({
    question: z.string().trim().min(1).max(1_000),
    answer: z.string().trim().min(1).max(8_000),
    tags: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
  })
  .meta({ id: "QaPairInput" });

const textSourceFields = {
  name: z.string().trim().min(1).max(160),
  // At most 30,000 characters fit under the limit on a request's size, whatever the characters are.
  text: z.string().trim().min(1).max(30_000),
};

const textSourceInputSchema = z.object(textSourceFields).meta({ id: "TextSourceInput" });

const contentSourceInputSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("text"), ...textSourceFields }),
    z.object({ type: z.literal("website"), url: z.url({ protocol: /^https?$/ }).max(2_000) }),
  ])
  .meta({ id: "ContentSourceInput" });

const contentSourceResponseSchema = z.object({ source: contentSourceSchema });
const contentSourceListSchema = z.object({
  sources: z.array(contentSourceListItemSchema),
  searchByMeaning: z.boolean().meta({ description: "Whether passages are also found by meaning, not only by words." }),
  demoLeftOut: z.boolean().meta({
    description:
      "Whether answers leave out the demo business info and FAQ, because the business info is still the demo and a " +
      "source has passages. The merchant should then fill in their own.",
  }),
});

const businessInfoResponseSchema = z.object({ businessInfo: businessInfoSchema });
const qaPairResponseSchema = z.object({ qaPair: qaPairSchema });

const getBusinessInfoRoute = createRoute({
  method: "get",
  path: "/api/admin/business-info",
  operationId: "getBusinessInfo",
  tags: ["Knowledge"],
  summary: "Get the business info",
  security: ADMIN_SECURITY,
  responses: { 200: jsonResponse("The business info.", businessInfoResponseSchema), ...errorResponses(401, 403) },
});

const updateBusinessInfoRoute = createRoute({
  method: "put",
  path: "/api/admin/business-info",
  operationId: "updateBusinessInfo",
  tags: ["Knowledge"],
  summary: "Replace the business info",
  security: ADMIN_SECURITY,
  request: { body: jsonBody(businessInfoInputSchema) },
  responses: {
    200: jsonResponse("The saved business info.", businessInfoResponseSchema),
    ...errorResponses(400, 401, 403, 413),
  },
});

const listQaPairsRoute = createRoute({
  method: "get",
  path: "/api/admin/knowledge",
  operationId: "listQaPairs",
  tags: ["Knowledge"],
  summary: "List the FAQs, most recently updated first",
  security: ADMIN_SECURITY,
  request: { query: paginationQuerySchema },
  responses: { 200: jsonResponse("One page of FAQs.", pageSchema(qaPairSchema)), ...errorResponses(400, 401, 403) },
});

const createQaPairRoute = createRoute({
  method: "post",
  path: "/api/admin/knowledge",
  operationId: "createQaPair",
  tags: ["Knowledge"],
  summary: "Add a FAQ",
  security: ADMIN_SECURITY,
  request: { body: jsonBody(qaPairInputSchema) },
  responses: { 201: jsonResponse("The new FAQ.", qaPairResponseSchema), ...errorResponses(400, 401, 403, 413) },
});

const updateQaPairRoute = createRoute({
  method: "put",
  path: "/api/admin/knowledge/{id}",
  operationId: "updateQaPair",
  tags: ["Knowledge"],
  summary: "Replace a FAQ",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema, body: jsonBody(qaPairInputSchema) },
  responses: { 200: jsonResponse("The saved FAQ.", qaPairResponseSchema), ...errorResponses(400, 401, 403, 404, 413) },
});

const deleteQaPairRoute = createRoute({
  method: "delete",
  path: "/api/admin/knowledge/{id}",
  operationId: "deleteQaPair",
  tags: ["Knowledge"],
  summary: "Delete a FAQ",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema },
  responses: { 204: { description: "The FAQ is deleted." }, ...errorResponses(400, 401, 403, 404) },
});

const listContentSourcesRoute = createRoute({
  method: "get",
  path: "/api/admin/knowledge-sources",
  operationId: "listContentSources",
  tags: ["Knowledge"],
  summary: "List the sources without their texts, most recently updated first",
  security: ADMIN_SECURITY,
  responses: { 200: jsonResponse("Every source.", contentSourceListSchema), ...errorResponses(401, 403) },
});

const getContentSourceRoute = createRoute({
  method: "get",
  path: "/api/admin/knowledge-sources/{id}",
  operationId: "getContentSource",
  tags: ["Knowledge"],
  summary: "Get a source with its text",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema },
  responses: { 200: jsonResponse("The source.", contentSourceResponseSchema), ...errorResponses(400, 401, 403, 404) },
});

const createContentSourceRoute = createRoute({
  method: "post",
  path: "/api/admin/knowledge-sources",
  operationId: "createContentSource",
  tags: ["Knowledge"],
  summary: "Add a source",
  description:
    "A text is ready in the answer. A website is waiting: it is read in the background, and the list shows how far.",
  security: ADMIN_SECURITY,
  request: { body: jsonBody(contentSourceInputSchema) },
  responses: {
    201: jsonResponse("The new source.", contentSourceResponseSchema),
    ...errorResponses(400, 401, 403, 413),
  },
});

const updateContentSourceRoute = createRoute({
  method: "put",
  path: "/api/admin/knowledge-sources/{id}",
  operationId: "updateContentSource",
  tags: ["Knowledge"],
  summary: "Replace the name and text of a text source",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema, body: jsonBody(textSourceInputSchema) },
  responses: {
    200: jsonResponse("The saved source.", contentSourceResponseSchema),
    ...errorResponses(400, 401, 403, 404, 413),
  },
});

const recrawlContentSourceRoute = createRoute({
  method: "post",
  path: "/api/admin/knowledge-sources/{id}/recrawl",
  operationId: "recrawlContentSource",
  tags: ["Knowledge"],
  summary: "Read a website again",
  description:
    "Answers use the passages of the last reading until the new one has succeeded. Changes nothing for a website that is already waiting or being read.",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema },
  responses: {
    200: jsonResponse("The source.", contentSourceResponseSchema),
    ...errorResponses(400, 401, 403, 404),
  },
});

const deleteContentSourceRoute = createRoute({
  method: "delete",
  path: "/api/admin/knowledge-sources/{id}",
  operationId: "deleteContentSource",
  tags: ["Knowledge"],
  summary: "Delete a source and its passages",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema },
  responses: { 204: { description: "The source is deleted." }, ...errorResponses(400, 401, 403, 404) },
});

export function createKnowledgeApi({
  knowledgeService,
  sourceService,
}: {
  knowledgeService: KnowledgeService;
  sourceService: SourceService;
}): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(getBusinessInfoRoute, (c) => c.json({ businessInfo: knowledgeService.getBusinessInfo() }, 200));

  api.openapi(updateBusinessInfoRoute, (c) =>
    c.json({ businessInfo: knowledgeService.setBusinessInfo(c.req.valid("json")) }, 200),
  );

  api.openapi(listQaPairsRoute, (c) => c.json(paginate(knowledgeService.listQaPairs(), c.req.valid("query")), 200));

  api.openapi(createQaPairRoute, (c) => c.json({ qaPair: knowledgeService.createQaPair(c.req.valid("json")) }, 201));

  api.openapi(updateQaPairRoute, (c) =>
    c.json({ qaPair: knowledgeService.updateQaPair(c.req.valid("param").id, c.req.valid("json")) }, 200),
  );

  api.openapi(deleteQaPairRoute, (c) => {
    knowledgeService.deleteQaPair(c.req.valid("param").id);
    return c.body(null, 204);
  });

  api.openapi(listContentSourcesRoute, (c) =>
    c.json({ ...sourceService.list(), demoLeftOut: knowledgeService.demoLeftOut() }, 200),
  );

  api.openapi(getContentSourceRoute, (c) => c.json({ source: sourceService.get(c.req.valid("param").id) }, 200));

  api.openapi(createContentSourceRoute, async (c) =>
    c.json({ source: await sourceService.add(c.req.valid("json")) }, 201),
  );

  api.openapi(updateContentSourceRoute, async (c) =>
    c.json({ source: await sourceService.updateText(c.req.valid("param").id, c.req.valid("json")) }, 200),
  );

  api.openapi(recrawlContentSourceRoute, (c) =>
    c.json({ source: sourceService.recrawl(c.req.valid("param").id) }, 200),
  );

  api.openapi(deleteContentSourceRoute, (c) => {
    sourceService.delete(c.req.valid("param").id);
    return c.body(null, 204);
  });

  return api;
}
