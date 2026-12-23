import { OpenAPIHono } from "@hono/zod-openapi";

/**
 * A router whose routes are declared with `createRoute`, so that they are validated and part of the API contract.
 * Invalid requests go to the central error handler like any other failure.
 */
export function createApiRouter(): OpenAPIHono {
  return new OpenAPIHono({
    defaultHook: (result) => {
      if (!result.success) throw result.error;
    },
  });
}
