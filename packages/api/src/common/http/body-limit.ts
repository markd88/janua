import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { BadRequestError, PayloadTooLargeError } from "../error/app-error.js";

const MAX_BODY_KB = 100;

/** Refuses request bodies over the limit. Put it before everything that reads a body. */
export function createBodyLimitMiddleware(): MiddlewareHandler {
  const limitBody = bodyLimit({
    maxSize: MAX_BODY_KB * 1024,
    onError: () => {
      throw new PayloadTooLargeError(`Request body must not be larger than ${MAX_BODY_KB} KB`);
    },
  });

  return async (c, next) => {
    let bodyAccepted = false;
    try {
      return await limitBody(c, () => {
        bodyAccepted = true;
        return next();
      });
    } catch (error) {
      if (bodyAccepted || error instanceof PayloadTooLargeError) throw error;
      // Without a Content-Length the body is read here, and the client can disconnect in the middle.
      throw new BadRequestError("Request body could not be read");
    }
  };
}
