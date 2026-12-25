import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { ADMIN_SECURITY, errorResponses, idParamsSchema, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { pageSchema, paginationQuerySchema } from "../common/http/pagination.js";
import type { InsightService } from "./insight-service.js";
import { insightsSchema, modelStatusSchema, periodQuerySchema, unansweredQuestionSchema } from "./insight-types.js";

const getInsightsRoute = createRoute({
  method: "get",
  path: "/api/admin/insights",
  operationId: "getInsights",
  tags: ["Insights"],
  summary: "Get how the chat was used, and what questions matched most",
  description: "Counts per day in UTC. They hold nothing about a visitor.",
  security: ADMIN_SECURITY,
  request: { query: periodQuerySchema },
  responses: { 200: jsonResponse("The counts of the period.", insightsSchema), ...errorResponses(400, 401, 403) },
});

const getModelStatusRoute = createRoute({
  method: "get",
  path: "/api/admin/model-status",
  operationId: "getModelStatus",
  tags: ["Insights"],
  summary: "Get how often requests to the model failed, and how long answers took",
  description: "Sums per day in UTC. They hold nothing about a visitor, and no text of the model service.",
  security: ADMIN_SECURITY,
  request: { query: periodQuerySchema },
  responses: { 200: jsonResponse("The sums of the period.", modelStatusSchema), ...errorResponses(400, 401, 403) },
});

const listUnansweredQuestionsRoute = createRoute({
  method: "get",
  path: "/api/admin/unanswered-questions",
  operationId: "listUnansweredQuestions",
  tags: ["Insights"],
  summary: "List the questions of the last 30 days that the knowledge had nothing about",
  description:
    "Those asked most first, then those asked last. The assistant may still have replied. Janua does not store who " +
    "asked, or when on that day.",
  security: ADMIN_SECURITY,
  request: { query: paginationQuerySchema },
  responses: {
    200: jsonResponse("One page of questions.", pageSchema(unansweredQuestionSchema)),
    ...errorResponses(400, 401, 403),
  },
});

const deleteUnansweredQuestionRoute = createRoute({
  method: "delete",
  path: "/api/admin/unanswered-questions/{id}",
  operationId: "deleteUnansweredQuestion",
  tags: ["Insights"],
  summary: "Delete a question that had no answer",
  description: "Deletes it from every day. It comes back when somebody asks it again.",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema },
  responses: { 204: { description: "The question is deleted." }, ...errorResponses(401, 403, 404) },
});

export function createInsightApi({ insightService }: { insightService: InsightService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(getInsightsRoute, (c) => c.json(insightService.getInsights(Number(c.req.valid("query").days)), 200));

  api.openapi(getModelStatusRoute, (c) =>
    c.json(insightService.getModelStatus(Number(c.req.valid("query").days)), 200),
  );

  api.openapi(listUnansweredQuestionsRoute, (c) => c.json(insightService.listUnanswered(c.req.valid("query")), 200));

  api.openapi(deleteUnansweredQuestionRoute, (c) => {
    insightService.deleteUnanswered(c.req.valid("param").id);
    return c.body(null, 204);
  });

  return api;
}
