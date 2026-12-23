import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { server } from "./fake-server.js";

const inFlight = new Set<string>();
const unhandled: string[] = [];

server.events.on("request:start", ({ requestId }) => void inFlight.add(requestId));
server.events.on("request:end", ({ requestId }) => void inFlight.delete(requestId));
server.events.on("request:unhandled", ({ request }) => void unhandled.push(`${request.method} ${request.url}`));

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  // A request the page had just sent must not reach the next test's handlers.
  await vi.waitUntil(() => inFlight.size === 0);
  server.resetHandlers();
  localStorage.clear();

  // The page shows a failed request as an error message, so the test itself might still pass.
  const requests = unhandled.splice(0);
  if (requests.length > 0) throw new Error(`Requests the fake server does not handle: ${requests.join(", ")}`);
});

afterAll(() => server.close());
