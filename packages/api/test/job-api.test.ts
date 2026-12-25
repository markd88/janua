import { afterEach, describe, expect, it, vi } from "vitest";
import { WebhookResponseError } from "../src/clients/webhook/webhook-client.js";
import { FakeCrawler } from "./fake-crawler.js";
import { createFakeJobClock } from "./fake-job-clock.js";
import { submitLead } from "./lead-fixtures.js";
import { adminHeaders, createTestApp } from "./test-app.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const EMPTY = { isRunning: false, waiting: 0, retrying: 0, oldestWaitMs: null };

describe("GET /api/admin/jobs", () => {
  it("lists every kind when nothing is owed", async () => {
    const { app } = createTestApp();

    const response = await app.request("/api/admin/jobs", { headers: adminHeaders() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kinds: [
        { kind: "lead_delivery", ...EMPTY },
        { kind: "source_read", ...EMPTY },
        { kind: "embedding", ...EMPTY },
      ],
    });
  });

  it("says what waits, what is tried again and since when, without the job that is running", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const time = createFakeJobClock();
    const { app, services } = createTestApp({
      jobClock: time.clock,
      crawler: new FakeCrawler(),
      notify: () => Promise.reject(new WebhookResponseError(503)),
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" },
    });
    await submitLead(app, { conversationId: "conv_1", name: "Ada", message: "Call me" });
    await services.jobService.whenIdle("lead_delivery");
    await time.advance(5_000);
    services.sourceService.addWebsite("https://a.example/");
    // The website that is being read has been owed for longer than the two that wait.
    await time.advance(1_000);
    for (const name of ["b", "c"]) services.sourceService.addWebsite(`https://${name}.example/`);
    await time.advance(2_000);

    const response = await app.request("/api/admin/jobs", { headers: adminHeaders() });

    expect(await response.json()).toEqual({
      kinds: [
        { kind: "lead_delivery", isRunning: false, waiting: 0, retrying: 1, oldestWaitMs: 8_000 },
        { kind: "source_read", isRunning: true, waiting: 2, retrying: 0, oldestWaitMs: 2_000 },
        { kind: "embedding", ...EMPTY },
      ],
    });
  });

  it("answers only a signed-in merchant", async () => {
    const { app } = createTestApp();

    expect((await app.request("/api/admin/jobs")).status).toBe(401);
  });
});
