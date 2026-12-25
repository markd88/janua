import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { ADMIN_SECURITY, errorResponses, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import type { JobService } from "./job-service.js";
import { jobQueueSchema } from "./job-types.js";

const getJobQueueRoute = createRoute({
  method: "get",
  path: "/api/admin/jobs",
  operationId: "getJobQueue",
  tags: ["Jobs"],
  summary: "Get how much background work is still to be done",
  description:
    "Counts the leads to send, the websites to read and the texts to prepare for the search by meaning. What each job " +
    "is about, and why an attempt failed, is on the leads and sources.",
  security: ADMIN_SECURITY,
  responses: { 200: jsonResponse("The state of the queue.", jobQueueSchema), ...errorResponses(401, 403) },
});

export function createJobApi({ jobService }: { jobService: JobService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(getJobQueueRoute, (c) => c.json(jobService.getQueue(), 200));

  return api;
}
