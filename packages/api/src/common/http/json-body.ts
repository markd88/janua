import type { Context } from "hono";
import { BadRequestError } from "../error/app-error.js";

export async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new BadRequestError("Request body must be valid JSON");
  }
}
