import { http } from "msw/http";
import type { SetupServer } from "msw/node";

/**
 * Holds back the fake server's answer to the next request for a path until `release` is called.
 * The fake server handles the request only then, so `requests` does not have it before.
 */
export function holdAnswer(
  server: SetupServer,
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
): { release: () => void } {
  let release: () => void = () => undefined;
  const isReleased = new Promise<void>((resolve) => (release = resolve));
  // Returns nothing, so the fake server's own handler answers, only later.
  server.use(http[method](path, () => isReleased, { once: true }));
  return { release };
}
