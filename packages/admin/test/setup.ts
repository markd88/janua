import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { server } from "./fake-server.js";

// jsdom does not lay out the page or track pointers, so it lacks these. The select component calls them.
Element.prototype.scrollIntoView = () => undefined;
Element.prototype.hasPointerCapture = () => false;

// The default of one second is too short on a machine that runs the API's tests at the same time, as CI does.
configure({ asyncUtilTimeout: 5000 });

const inFlight = new Set<string>();
const unhandled: string[] = [];

server.events.on("request:start", ({ request, requestId }) => {
  inFlight.add(requestId);
  // msw never reports the end of a request that the page cancels.
  request.signal.addEventListener("abort", () => void inFlight.delete(requestId));
});
server.events.on("request:end", ({ requestId }) => void inFlight.delete(requestId));
server.events.on("request:unhandled", ({ request }) => void unhandled.push(`${request.method} ${request.url}`));

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

afterEach(async () => {
  let requests: string[];
  try {
    cleanup();
    vi.useRealTimers();
    // A request the page had just sent must not reach the next test's handlers.
    // msw reports it a moment after fetch is called, hence the pause.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await vi.waitUntil(() => inFlight.size === 0);
  } finally {
    // Also after a timeout, which must fail this test and not the next one.
    server.resetHandlers();
    localStorage.clear();
    inFlight.clear();
    requests = unhandled.splice(0);
  }

  // The page shows a failed request as an error message, so the test itself might still pass.
  if (requests.length > 0) throw new Error(`Requests the fake server does not handle: ${requests.join(", ")}`);
});

afterAll(() => server.close());
