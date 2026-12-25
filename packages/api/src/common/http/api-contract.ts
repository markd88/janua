import { z } from "zod";
import { ERROR_CODES } from "../error/app-error.js";

const errorSchema = z
  .object({
    error: z.object({
      code: z.enum(ERROR_CODES),
      message: z.string().meta({ description: "Explains the failure. Invalid requests name every invalid field." }),
    }),
  })
  .meta({ id: "Error", description: "The body of every failed request." });

const ERROR_DESCRIPTIONS = {
  400: "The request is invalid.",
  401: "The site token, session, API key or password is missing or wrong.",
  403: "The request comes from another origin.",
  404: "There is no such resource.",
  409: "The server cannot do this at the moment, or is not set up for it.",
  413: "The request body is larger than 100 KB.",
  429: "Too many requests. The X-RateLimit-Reset header says when to try again.",
  500: "Unexpected server error.",
} as const;

type ErrorStatus = keyof typeof ERROR_DESCRIPTIONS;

export const idParamsSchema = z.object({ id: z.string().min(1) });

/** The `security` of every operation behind the admin guard: any one of these is enough. */
export const ADMIN_SECURITY: Record<string, string[]>[] = [
  { adminSession: [] },
  { adminApiKey: [] },
  { adminBearer: [] },
];

export function jsonBody<T extends z.ZodType>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

export function jsonResponse<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { "application/json": { schema } } };
}

/** The error responses of an operation. 429 and 500 are always included. */
export function errorResponses<S extends ErrorStatus>(...statuses: S[]) {
  const responses = [...statuses, 429, 500].map((status) => [
    status,
    jsonResponse(ERROR_DESCRIPTIONS[status as ErrorStatus], errorSchema),
  ]);
  return Object.fromEntries(responses) as Record<S | 429 | 500, ReturnType<typeof jsonResponse<typeof errorSchema>>>;
}
