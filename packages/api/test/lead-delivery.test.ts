import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { UnsafeWebhookUrlError, WebhookResponseError } from "../src/clients/webhook/webhook-client.js";
import { closeDatabase, openDatabase, type Database } from "../src/db/database.js";
import { createJobDao } from "../src/job/job-dao.js";
import { createJobService } from "../src/job/job-service.js";
import { createLeadDao } from "../src/lead/lead-dao.js";
import { createLeadDeliveryService } from "../src/lead/lead-delivery-service.js";
import { createLeadNotificationService } from "../src/lead/lead-notification-service.js";
import { createLeadSettingsDao } from "../src/lead/lead-settings-dao.js";
import { createLeadSettingsService } from "../src/lead/lead-settings-service.js";
import type { FailedDelivery, LeadNotifier, LeadRecord } from "../src/lead/lead-types.js";
import type { Page } from "../src/common/http/pagination.js";
import { forgetRewrite } from "./earlier-database.js";
import { createFakeJobClock } from "./fake-job-clock.js";
import { leadRecord, submitLead } from "./lead-fixtures.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const ADDRESS = "https://hooks.example/leads";
const form = { conversationId: "conv_1", name: "Ada", message: "Call me" };

afterEach(() => {
  vi.restoreAllMocks();
});

const muteErrorLog = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

/** An app whose receiver is `notify`, on a clock that the test moves. */
function createDeliveryApp(
  notify: LeadNotifier,
  { db, webhookUrl = ADDRESS }: { db?: Database; webhookUrl?: string } = {},
) {
  const time = createFakeJobClock();
  const {
    app,
    services,
    db: usedDb,
  } = createTestApp({
    ...{ webhookUrl, notify, db, jobClock: time.clock },
    now: () => new Date(time.clock.now()),
  });
  return {
    app,
    db: usedDb,
    time,
    worker: {
      start: () => services.jobService.start(),
      stop: () => services.jobService.stop(),
      whenIdle: () => services.jobService.whenIdle("lead_delivery"),
    },
    leads: () => createLeadDao(usedDb).list(),
    /** What the queue holds. */
    queue: () =>
      usedDb.$client
        .prepare("SELECT key AS leadId, attempts FROM jobs WHERE kind = 'lead_delivery' ORDER BY rowid")
        .all() as Array<{
        leadId: string;
        attempts: number;
      }>,
  };
}

/** A receiver that answers only when the test says so. The deliveries are in the order they started. */
function holdDeliveries() {
  const deliveries: Array<{ lead: LeadRecord } & PromiseWithResolvers<void>> = [];
  const notify: LeadNotifier = (_url, payload) => {
    const delivery = { ...(payload as { lead: LeadRecord }), ...Promise.withResolvers<void>() };
    deliveries.push(delivery);
    return delivery.promise;
  };
  return { deliveries, notify };
}

/** A receiver that fails with each of the errors in turn, and then accepts everything. */
function failWith(...errors: unknown[]) {
  return vi.fn<LeadNotifier>(async () => {
    if (errors.length > 0) throw errors.shift();
  });
}

const http = (status: number) => new WebhookResponseError(status);
const sentLead = (notify: ReturnType<typeof failWith>, call: number) =>
  (notify.mock.calls[call][1] as { lead: LeadRecord }).lead;

const setAddress = (app: Hono, webhookUrl: string | null) =>
  app.request("/api/admin/lead-notifications", {
    method: "PUT",
    body: JSON.stringify({ webhookUrl }),
    headers: adminHeaders(),
  });

describe("Lead delivery queue", () => {
  it("answers the visitor before the delivery ends", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads, queue } = createDeliveryApp(notify);

    const { leadId } = await submitLead(app, form);
    expect(leads()).toMatchObject([{ name: "Ada", notificationStatus: "pending" }]);
    expect(queue()).toEqual([{ leadId, attempts: 0 }]);

    deliveries[0].resolve();
    await worker.whenIdle();
    expect(leads()).toMatchObject([{ name: "Ada", notificationStatus: "sent" }]);
    expect(queue()).toEqual([]);
  });

  it("sends nothing and leaves nothing pending without a webhook", async () => {
    const notify = failWith();
    const { app, worker, leads, queue } = createDeliveryApp(notify, { webhookUrl: "" });

    await submitLead(app, form);
    await worker.whenIdle();

    expect(leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(queue()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("stores neither the lead nor the delivery when one of them cannot be stored", async () => {
    muteErrorLog();
    const notify = failWith();
    const { app, db, leads } = createDeliveryApp(notify);
    db.$client.exec("CREATE TRIGGER refuse BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'disk full'); END");

    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({ visitorId: "visitor_1", siteToken: "dev-site-token", ...form }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(500);
    expect(leads()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("tries again 10 seconds after a failure that may pass", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, time, worker, leads, queue } = createDeliveryApp(notify);

    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    expect(leads()).toMatchObject([
      { notificationStatus: "pending", lastNotifyError: "Webhook delivery failed: HTTP 503" },
    ]);
    expect(queue()).toEqual([{ leadId, attempts: 1 }]);

    await time.advance(10 * SECOND - 1);
    expect(notify).toHaveBeenCalledTimes(1);
    await time.advance(1);

    expect(notify).toHaveBeenCalledTimes(2);
    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(leads()[0].lastNotifyError).toBeUndefined();
    expect(queue()).toEqual([]);
  });

  it("gives up after five attempts", async () => {
    muteErrorLog();
    const start = Date.UTC(2026, 0, 1);
    const attemptedAt: number[] = [];
    const { app, time, worker, leads, queue } = createDeliveryApp(async () => {
      attemptedAt.push(time.clock.now() - start);
      throw new TypeError("fetch failed");
    });

    await submitLead(app, form);
    await worker.whenIdle();
    await time.advance(36 * MINUTE);
    expect(attemptedAt).toHaveLength(4);
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);

    await time.advance(24 * 60 * MINUTE);

    const waits = attemptedAt.map((at, index) => at - (attemptedAt[index - 1] ?? 0));
    expect(waits).toEqual([0, 10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE]);
    expect(leads()).toMatchObject([
      { notificationStatus: "failed", lastNotifyError: "Webhook delivery failed: TypeError" },
    ]);
    expect(queue()).toEqual([]);
    expect(time.timerCount()).toBe(0);
  });

  it.each([
    ["HTTP 408", http(408)],
    ["HTTP 429", http(429)],
    ["HTTP 500", http(500)],
    ["a timeout", new DOMException("Too late", "TimeoutError")],
    ["a network error", new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } })],
  ])("tries again after %s", async (_name, error) => {
    muteErrorLog();
    const { app, time, worker, leads } = createDeliveryApp(failWith(error));

    await submitLead(app, form);
    await worker.whenIdle();
    expect(leads()).toMatchObject([{ notificationStatus: "pending", lastNotifyError: expect.any(String) }]);

    await time.advance(10 * SECOND);
    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
  });

  it.each([
    ["HTTP 404", http(404), "HTTP 404"],
    ["HTTP 400", http(400), "HTTP 400"],
    ["an address that is refused", new UnsafeWebhookUrlError("No"), "UnsafeWebhookUrlError"],
  ])("does not try again after %s", async (_name, error, reason) => {
    muteErrorLog();
    const notify = failWith(error);
    const { app, time, worker, leads, queue } = createDeliveryApp(notify);

    await submitLead(app, form);
    await worker.whenIdle();

    expect(leads()).toMatchObject([
      { notificationStatus: "failed", lastNotifyError: `Webhook delivery failed: ${reason}` },
    ]);
    expect(queue()).toEqual([]);
    await time.advance(60 * MINUTE);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("sends one lead at a time, in the order they came", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads } = createDeliveryApp(notify);
    await submitLead(app, { ...form, name: "Ada" });
    await submitLead(app, { ...form, name: "Ben", conversationId: "conv_2" });
    await nextTurn();
    expect(deliveries.map(({ lead }) => lead.name)).toEqual(["Ada"]);

    deliveries[0].resolve();
    await nextTurn();
    expect(deliveries.map(({ lead }) => lead.name)).toEqual(["Ada", "Ben"]);

    deliveries[1].resolve();
    await worker.whenIdle();
    expect(leads().map((lead) => lead.notificationStatus)).toEqual(["sent", "sent"]);
  });

  it("sends a new lead at once while another one waits for its next attempt", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, time, worker } = createDeliveryApp(notify);
    await submitLead(app, { ...form, name: "Ada" });
    await worker.whenIdle();

    await submitLead(app, { ...form, name: "Ben", conversationId: "conv_2" });
    await worker.whenIdle();
    expect(sentLead(notify, 1).name).toBe("Ben");
    expect(time.timerCount()).toBe(1);

    await time.advance(10 * SECOND);
    expect(sentLead(notify, 2).name).toBe("Ada");
  });

  it("sends newer details at once, with all their attempts, when they come before the next attempt", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, time, worker, leads, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    deliveries[0].reject(http(503));
    await worker.whenIdle();
    await time.advance(10 * SECOND);
    deliveries[1].reject(http(503));
    await worker.whenIdle();
    expect(queue()).toEqual([{ leadId, attempts: 2 }]);

    await submitLead(app, { ...form, message: "Call me tomorrow" });
    await nextTurn();
    // Until the new attempt ends, the last failure is still what the merchant has to know.
    expect(leads()).toMatchObject([
      { notificationStatus: "pending", lastNotifyError: "Webhook delivery failed: HTTP 503" },
    ]);
    expect(deliveries.map(({ lead }) => lead.message)).toEqual(["Call me", "Call me", "Call me tomorrow"]);
    expect(queue()).toEqual([{ leadId, attempts: 0 }]);

    deliveries[2].reject(http(500));
    await worker.whenIdle();
    expect(queue()).toEqual([{ leadId, attempts: 1 }]);
    expect(leads()).toMatchObject([
      { notificationStatus: "pending", lastNotifyError: "Webhook delivery failed: HTTP 500" },
    ]);
    await time.advance(10 * SECOND);
    expect(deliveries).toHaveLength(4);
  });

  it("clears the error of a delivery that is over when the visitor submits again", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads } = createDeliveryApp(notify);
    await submitLead(app, form);
    deliveries[0].reject(http(404));
    await worker.whenIdle();

    await submitLead(app, { ...form, message: "Call me tomorrow" });

    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
    expect(leads()[0].lastNotifyError).toBeUndefined();
  });

  it("starts the newer details from the first attempt when they come during a later one", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, time, leads, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    deliveries[0].reject(http(503));
    await nextTurn();
    await time.advance(10 * SECOND);
    expect(deliveries).toHaveLength(2);

    await submitLead(app, { ...form, message: "Call me tomorrow" });
    deliveries[1].reject(http(503));
    await nextTurn();

    expect(deliveries.map(({ lead }) => lead.message)).toEqual(["Call me", "Call me", "Call me tomorrow"]);
    expect(queue()).toEqual([{ leadId, attempts: 0 }]);
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
  });

  it.each([
    ["succeeds", undefined],
    ["may be tried again", http(503)],
    ["fails for good", http(404)],
  ])("sends the newer details too when they come during an attempt that %s", async (_name, error) => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);

    await submitLead(app, { ...form, message: "Call me tomorrow" });
    if (error) deliveries[0].reject(error);
    else deliveries[0].resolve();
    await nextTurn();
    expect(deliveries.map(({ lead }) => lead.message)).toEqual(["Call me", "Call me tomorrow"]);
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
    expect(leads()[0].lastNotifyError).toBe(error && `Webhook delivery failed: HTTP ${error.status}`);
    expect(queue()).toEqual([{ leadId, attempts: 0 }]);

    deliveries[1].resolve();
    await worker.whenIdle();
    expect(deliveries).toHaveLength(2);
    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(queue()).toEqual([]);
  });

  it.each([
    ["succeeds", undefined],
    ["may be tried again", http(503)],
    ["fails for good", http(404)],
  ])("ignores a lead that is deleted during an attempt that %s", async (_name, error) => {
    const errorLog = muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, db, time, worker, leads, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);

    createLeadDao(db).delete(leadId);
    if (error) deliveries[0].reject(error);
    else deliveries[0].resolve();
    await worker.whenIdle();
    await time.advance(60 * MINUTE);

    expect(leads()).toEqual([]);
    expect(queue()).toEqual([]);
    expect(deliveries).toHaveLength(1);
    // The failed attempt itself is logged, as any other.
    expect(errorLog).toHaveBeenCalledTimes(error ? 1 : 0);
  });

  it("stores a result later when the database refuses it, without sending the lead twice", async () => {
    const errorLog = muteErrorLog();
    const notify = failWith();
    const { app, db, time, worker, leads, queue } = createDeliveryApp(notify);
    db.$client.exec("CREATE TRIGGER refuse BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'full'); END");

    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.parse(errorLog.mock.calls[0][0])).toMatchObject({
      event: "job.interrupted",
      kind: "lead_delivery",
      key: leadId,
    });

    // Another lead does not make it try earlier, and is sent once the result is stored.
    await submitLead(app, { ...form, name: "Ben", conversationId: "conv_2" });
    await time.advance(10 * SECOND - 1);
    expect(errorLog).toHaveBeenCalledTimes(1);
    db.$client.exec("DROP TRIGGER refuse");
    await time.advance(1);

    expect(leads().map((lead) => lead.notificationStatus)).toEqual(["sent", "sent"]);
    expect(queue()).toEqual([]);
    expect(notify.mock.calls.map((_, call) => sentLead(notify, call).name)).toEqual(["Ada", "Ben"]);
  });

  it("drops a delivery whose lead is gone, and sends the next one", async () => {
    const errorLog = muteErrorLog();
    const notify = failWith(http(503));
    const { app, db, time, worker, leads, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    errorLog.mockClear();
    // As another program does it, which leaves the job.
    createLeadDao(db).delete(leadId);
    expect(queue()).toHaveLength(1);
    await time.advance(10 * SECOND);

    await submitLead(app, { ...form, name: "Ben", conversationId: "conv_2" });
    await worker.whenIdle();

    expect(leads()).toMatchObject([{ name: "Ben", notificationStatus: "sent" }]);
    expect(queue()).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("takes the job of a lead with it when the merchant deletes the lead", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, time, worker, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    expect(queue()).toEqual([{ leadId, attempts: 1 }]);

    const response = await app.request(`/api/admin/leads/${leadId}`, { method: "DELETE", headers: adminHeaders() });

    expect(response.status).toBe(204);
    expect(queue()).toEqual([]);
    await time.advance(60 * MINUTE);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("tries a lead that cannot be read again as after a failed attempt, and sends the others meanwhile", async () => {
    const errorLog = muteErrorLog();
    const db = openDatabase(":memory:");
    const time = createFakeJobClock();
    const leadDao = createLeadDao(db);
    const notify = failWith();
    const jobService = createJobService({ jobDao: createJobDao(db), clock: time.clock });
    const leadSettingsService = createLeadSettingsService({
      leadSettingsDao: createLeadSettingsDao(db),
      allowPrivateNetwork: false,
    });
    leadSettingsService.setWebhookUrl(ADDRESS);
    const deliveryService = createLeadDeliveryService({
      leadDao: {
        ...leadDao,
        get(id) {
          if (id === "lead_1") throw new RangeError("Unreadable");
          return leadDao.get(id);
        },
      },
      leadNotificationService: createLeadNotificationService({ notify, leadSettingsService, publicBaseUrl: "" }),
      leadSettingsService,
      jobService,
    });
    for (const id of ["lead_1", "lead_2"]) {
      leadDao.upsert(leadRecord({ id, conversationId: null, notificationStatus: "pending" }));
      deliveryService.enqueue(id);
    }

    jobService.start();
    await jobService.whenIdle("lead_delivery");
    expect(leadDao.get("lead_2")).toMatchObject({ notificationStatus: "sent" });
    expect(leadDao.get("lead_1")).toMatchObject({
      notificationStatus: "pending",
      lastNotifyError: "Webhook delivery failed: RangeError",
    });
    expect(JSON.parse(errorLog.mock.calls[0][0])).toMatchObject({
      event: "job.interrupted",
      kind: "lead_delivery",
      key: "lead_1",
    });

    await time.advance(60 * MINUTE);
    expect(errorLog).toHaveBeenCalledTimes(5);
    expect(leadDao.get("lead_1")).toMatchObject({ notificationStatus: "failed" });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("sends a lead whose next attempt has an unreadable time", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, db, worker, leads } = createDeliveryApp(notify);
    await submitLead(app, form);
    await worker.whenIdle();
    db.$client.exec("UPDATE jobs SET run_at = ''");

    await createDeliveryApp(notify, { db }).worker.whenIdle();

    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
  });

  it("goes on with the other leads when one is deleted after it could not be read", async () => {
    const errorLog = muteErrorLog();
    const notify = failWith(http(503));
    const { app, db, time, worker, leads } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    db.$client.exec("ALTER TABLE leads RENAME TO unreadable");
    await time.advance(10 * SECOND);
    expect(errorLog.mock.calls.join()).toContain("job.interrupted");
    db.$client.exec("ALTER TABLE unreadable RENAME TO leads");

    createLeadDao(db).delete(leadId);
    await submitLead(app, { ...form, name: "Ben", conversationId: "conv_2" });
    await time.advance(10 * SECOND);

    expect(leads()).toMatchObject([{ name: "Ben", notificationStatus: "sent" }]);
  });
});

describe("Lead delivery at startup and shutdown", () => {
  it("sends the lead again whose attempt was cut off when the last run ended", async () => {
    const first = createDeliveryApp(() => new Promise(() => {}));
    const { leadId } = await submitLead(first.app, form);

    const notify = failWith();
    const second = createDeliveryApp(notify, { db: first.db });
    await second.worker.whenIdle();

    expect(sentLead(notify, 0).id).toBe(leadId);
    expect(second.leads()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(second.queue()).toEqual([]);
  });

  it("waits for the next attempt as planned before the restart", async () => {
    muteErrorLog();
    const first = createDeliveryApp(failWith(http(503)));
    await submitLead(first.app, form);
    await first.worker.stop();

    const notify = failWith();
    const second = createDeliveryApp(notify, { db: first.db });
    await second.time.advance(10 * SECOND - 1);
    expect(notify).not.toHaveBeenCalled();
    await second.time.advance(1);

    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("gives up what is left when no webhook is configured any more", async () => {
    muteErrorLog();
    const first = createDeliveryApp(failWith(http(503)));
    await submitLead(first.app, form);
    await first.worker.stop();
    const notify = failWith();

    const second = createDeliveryApp(notify, { db: first.db, webhookUrl: "" });

    expect(second.leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(second.leads()[0].lastNotifyError).toBeUndefined();
    expect(second.queue()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("sends the pending leads that have no delivery, oldest first, and no others", async () => {
    const db = openDatabase(":memory:");
    const lead = (id: string, fields: Partial<LeadRecord>) =>
      createLeadDao(db).upsert(leadRecord({ id, name: id, conversationId: null, ...fields }));
    lead("newer", { notificationStatus: "pending", createdAt: "2026-01-02T00:00:00.000Z" });
    lead("older", { notificationStatus: "pending", createdAt: "2026-01-01T00:00:00.000Z" });
    lead("queued", { notificationStatus: "pending" });
    lead("failed", { notificationStatus: "failed" });
    lead("not configured", { notificationStatus: "not_configured" });
    createJobDao(db).putDue("lead_delivery", "queued", "2026-01-01T00:00:10.000Z");
    const notify = failWith();

    const { time, worker, leads, queue } = createDeliveryApp(notify, { db });
    await worker.whenIdle();
    expect(notify.mock.calls.map((_, call) => sentLead(notify, call).name)).toEqual(["older", "newer"]);
    await time.advance(10 * SECOND);

    expect(notify).toHaveBeenCalledTimes(3);
    expect(queue()).toEqual([]);
    expect(Object.fromEntries(leads().map((lead) => [lead.name, lead.notificationStatus]))).toEqual({
      older: "sent",
      newer: "sent",
      queued: "sent",
      failed: "failed",
      "not configured": "not_configured",
    });
  });

  it("leaves no lead pending without a webhook, also one that has no delivery", () => {
    const db = openDatabase(":memory:");
    createLeadDao(db).upsert(leadRecord({ notificationStatus: "pending", conversationId: null }));

    const { leads } = createDeliveryApp(failWith(), { db, webhookUrl: "" });

    expect(leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
  });

  it("sends nothing without a webhook when the queue could not be emptied at the start", async () => {
    muteErrorLog();
    const first = createDeliveryApp(failWith(http(503)));
    await submitLead(first.app, form);
    await first.worker.stop();
    first.db.$client.exec("CREATE TRIGGER refuse BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'full'); END");
    const notify = failWith();

    const second = createDeliveryApp(notify, { db: first.db, webhookUrl: "" });
    expect(second.leads()).toMatchObject([{ notificationStatus: "pending" }]);
    first.db.$client.exec("DROP TRIGGER refuse");
    await second.time.advance(10 * SECOND);

    expect(second.leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(second.leads()[0].lastNotifyError).toBeUndefined();
    expect(second.queue()).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it.each([ADDRESS, ""])("logs a database error at the start, and does not throw (%j)", async (webhookUrl) => {
    const errorLog = muteErrorLog();
    const { db, worker } = createDeliveryApp(failWith(), { webhookUrl });
    closeDatabase(db);

    expect(() => worker.start()).not.toThrow();
    await worker.whenIdle();

    expect(errorLog.mock.calls.join()).toContain("job.interrupted");
  });

  it("waits for the attempt in flight when it stops, and starts no other", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { app, time, worker, leads, queue } = createDeliveryApp(notify);
    await submitLead(app, form);
    const later = await submitLead(app, { ...form, name: "Ben", conversationId: "conv_2" });
    let isStopped = false;

    const stopped = worker.stop().then(() => (isStopped = true));
    await nextTurn();
    expect(isStopped).toBe(false);
    deliveries[0].resolve();
    await stopped;
    await submitLead(app, { ...form, name: "Cleo", conversationId: "conv_3" });
    await time.advance(60 * MINUTE);

    expect(deliveries).toHaveLength(1);
    expect(leads().find((lead) => lead.name === "Ada")?.notificationStatus).toBe("sent");
    expect(queue()).toHaveLength(2);
    expect(queue()[0].leadId).toBe(later.leadId);
  });

  it("makes no attempt after it has stopped while waiting for one", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, time, worker } = createDeliveryApp(notify);
    await submitLead(app, form);
    await worker.stop();

    expect(time.timerCount()).toBe(0);
    await time.advance(60 * MINUTE);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe("a change of the address", () => {
  const NEW = "https://new.example/leads";

  it("sends a waiting lead to the new address, at its time", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, time, worker } = createDeliveryApp(notify);
    await submitLead(app, form);
    await worker.whenIdle();

    await setAddress(app, NEW);
    await time.advance(10 * SECOND - 1);
    expect(notify).toHaveBeenCalledTimes(1);
    await time.advance(1);

    expect(notify.mock.calls.map(([url]) => url)).toEqual(["https://hooks.example/leads", NEW]);
  });

  it("tries again at once at the new address when the address changed during a failed attempt", async () => {
    muteErrorLog();
    const urls: string[] = [];
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads, queue } = createDeliveryApp((url, payload) => {
      urls.push(url);
      return notify(url, payload);
    });
    const { leadId } = await submitLead(app, form);
    await setAddress(app, NEW);

    // Final for the old address.
    deliveries[0].reject(http(404));
    await vi.waitFor(() => expect(deliveries).toHaveLength(2));
    expect(queue()).toEqual([{ leadId, attempts: 0 }]);
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
    deliveries[1].resolve();
    await worker.whenIdle();

    expect(urls).toEqual(["https://hooks.example/leads", NEW]);
    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(queue()).toEqual([]);
  });

  it("does not send a lead twice that the old address took during the change", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads } = createDeliveryApp(notify);
    await submitLead(app, form);
    await setAddress(app, NEW);

    deliveries[0].resolve();
    await worker.whenIdle();

    expect(deliveries).toHaveLength(1);
    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
  });

  it("gives up waiting leads when the address is removed", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, time, worker, leads, queue } = createDeliveryApp(notify);
    await submitLead(app, form);
    await worker.whenIdle();

    await setAddress(app, null);
    expect(leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(queue()).toEqual([]);
    await time.advance(MINUTE);

    expect(notify).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["fails", (delivery: PromiseWithResolvers<void>) => delivery.reject(http(503))],
    ["succeeds", (delivery: PromiseWithResolvers<void>) => delivery.resolve()],
  ])("owes nothing after the address is removed during an attempt that %s", async (_case, end) => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads, queue } = createDeliveryApp(notify);
    await submitLead(app, form);

    await setAddress(app, null);
    end(deliveries[0]);
    await worker.whenIdle();

    expect(leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(queue()).toEqual([]);
    expect(deliveries).toHaveLength(1);
  });

  it("does not send a lead that was given up to an address that is set before the attempt ends", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads, queue } = createDeliveryApp(notify);
    await submitLead(app, form);
    await setAddress(app, null);
    await setAddress(app, NEW);

    deliveries[0].reject(http(404));
    await worker.whenIdle();

    expect(deliveries).toHaveLength(1);
    expect(leads()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(queue()).toEqual([]);
  });

  it("does not queue a lead that was deleted while the address changed", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, queue } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    await setAddress(app, NEW);
    await app.request(`/api/admin/leads/${leadId}`, { method: "DELETE", headers: adminHeaders() });

    deliveries[0].reject(http(404));
    await worker.whenIdle();

    expect(queue()).toEqual([]);
    expect(deliveries).toHaveLength(1);
  });

  it("delivers what was pending before the upgrade to the address that was copied", async () => {
    const db = openDatabase(":memory:");
    createLeadDao(db).upsert(leadRecord({ notificationStatus: "pending", conversationId: null }));
    const notify = failWith();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { services } = createTestApp({ db, notify, env: { JANUA_LEAD_WEBHOOK_URL: "https://old.example/leads" } });
    await services.jobService.whenIdle("lead_delivery");

    expect(notify.mock.calls.map(([url]) => url)).toEqual(["https://old.example/leads"]);
  });
});

const resend = (app: Hono, leadId: string) =>
  app.request(`/api/admin/leads/${leadId}/notify`, { method: "POST", headers: adminHeaders() });

describe("Sending a lead again by hand", () => {
  it("is refused while the lead is in the queue", async () => {
    muteErrorLog();
    const notify = failWith(http(503));
    const { app, worker, leads } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();

    const response = await resend(app, leadId);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: { code: "CONFLICT", message: expect.stringContaining("is being sent") },
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
  });

  it("is refused while it is being sent by hand, also in the same moment", async () => {
    muteErrorLog();
    const received: string[] = [];
    const pending: ServerResponse[] = [];
    const receiver = createServer((request, response) => {
      received.push(request.url ?? "");
      pending.push(response);
      receiver.emit("received");
    });
    onTestFinished(() => void receiver.close());
    await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
    const { port } = receiver.address() as AddressInfo;
    const { app, db } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK: "true" },
      webhookUrl: `http://127.0.0.1:${port}/leads`,
    });
    createLeadDao(db).upsert(leadRecord({ id: "lead_1", conversationId: null, notificationStatus: "failed" }));
    const isReceived = once(receiver, "received");

    const responses = [resend(app, "lead_1"), resend(app, "lead_1")];
    // The first to be answered is the one that was refused: the receiver has not answered yet.
    const refused = await Promise.race(responses);
    expect(refused.status).toBe(409);
    await expect(refused.json()).resolves.toEqual({
      error: { code: "CONFLICT", message: expect.stringContaining("is being sent") },
    });
    await isReceived;
    pending[0].end();

    expect((await Promise.all(responses)).map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(received).toEqual(["/leads"]);
    // Afterwards, it can be sent again.
    const next = once(receiver, "received");
    const again = resend(app, "lead_1");
    await next;
    pending[1].end();
    expect((await again).status).toBe(200);
  });

  it("does not hide that newer details are still to be sent", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    deliveries[0].reject(http(404));
    await worker.whenIdle();

    const response = resend(app, leadId);
    await nextTurn();
    await submitLead(app, { ...form, message: "Call me tomorrow" });
    deliveries[1].resolve();

    expect((await response).status).toBe(409);
    expect(leads()).toMatchObject([{ notificationStatus: "pending" }]);
    deliveries[2].resolve();
    await worker.whenIdle();
    expect(leads()).toMatchObject([{ message: "Call me tomorrow", notificationStatus: "sent" }]);
  });

  it("does not replace the result of a newer delivery", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, worker, leads } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    deliveries[0].resolve();
    await worker.whenIdle();

    const response = resend(app, leadId);
    await nextTurn();
    // The same details as before: nothing on the lead tells the two submissions apart.
    await submitLead(app, form);
    deliveries[2].resolve();
    await worker.whenIdle();
    deliveries[1].reject(new DOMException("Too late", "TimeoutError"));

    const answer = await response;
    expect(answer.status).toBe(200);
    await expect(answer.json()).resolves.toMatchObject({ lead: { id: leadId, notificationStatus: "sent" } });
    expect(leads()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(leads()[0].lastNotifyError).toBeUndefined();
  });
});

describe("The deliveries that have failed", () => {
  const PATH = "/api/admin/leads/failed-deliveries";
  const START = "2026-01-01T00:00:00.000Z";

  async function listFailed(app: Hono, query = ""): Promise<Page<FailedDelivery>> {
    const response = await app.request(`${PATH}${query}`, { headers: adminHeaders() });
    expect(response.status).toBe(200);
    return (await response.json()) as Page<FailedDelivery>;
  }
  const attemptsOf = (db: Database) =>
    db.$client.prepare("SELECT notify_attempts AS attempts, last_notify_at AS lastAt FROM leads").all();

  it("counts the attempts, and starts over when the visitor sends the form again", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, db, worker } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    expect(attemptsOf(db)).toEqual([{ attempts: 0, lastAt: null }]);
    deliveries[0].reject(http(404));
    await worker.whenIdle();
    expect(await listFailed(app)).toEqual({
      items: [
        {
          leadId,
          name: "Ada",
          error: "Webhook delivery failed: HTTP 404",
          attempts: 1,
          lastAttemptAt: START,
          createdAt: expect.any(String),
        },
      ],
      pagination: { page: 1, limit: 20, total: 1 },
    });

    await submitLead(app, form);
    expect(attemptsOf(db)).toEqual([{ attempts: 0, lastAt: null }]);
    deliveries[1].reject(http(400));
    await worker.whenIdle();
    expect((await listFailed(app)).items).toMatchObject([
      { error: "Webhook delivery failed: HTTP 400", attempts: 1, lastAttemptAt: START },
    ]);
  });

  it("counts each attempt of the queue, with the time of the last one", async () => {
    muteErrorLog();
    const { app, time, worker } = createDeliveryApp(async () => {
      throw http(503);
    });
    await submitLead(app, form);
    await worker.whenIdle();
    await time.advance(60 * MINUTE);

    expect((await listFailed(app)).items).toMatchObject([
      // After 10 seconds, 1, 5 and 30 minutes.
      { attempts: 5, lastAttemptAt: "2026-01-01T00:36:10.000Z" },
    ]);
  });

  it("gives the time at which an attempt ended", async () => {
    muteErrorLog();
    const { deliveries, notify } = holdDeliveries();
    const { app, time, worker } = createDeliveryApp(notify);
    await submitLead(app, form);
    await time.advance(4 * SECOND);
    deliveries[0].reject(http(404));
    await worker.whenIdle();

    expect((await listFailed(app)).items).toMatchObject([{ lastAttemptAt: "2026-01-01T00:00:04.000Z" }]);
  });

  it("lists only what has finally failed, the last attempt first", async () => {
    muteErrorLog();
    const { app, time, worker } = createDeliveryApp(failWith(http(404), http(404), http(503), http(404)));
    for (const name of ["Ada", "Ben", "Cleo", "Dan", "Eve"]) {
      await submitLead(app, { ...form, name, conversationId: `conv_${name}` });
      await worker.whenIdle();
      await time.advance(SECOND);
    }

    // Cleo is tried again later, and Eve was sent.
    const { items, pagination } = await listFailed(app);
    expect(items.map(({ name }) => name)).toEqual(["Dan", "Ben", "Ada"]);
    expect(pagination.total).toBe(3);
    expect(await listFailed(app, "?page=2&limit=2")).toMatchObject({
      items: [{ name: "Ada" }],
      pagination: { page: 2, limit: 2, total: 3 },
    });
  });

  it("counts an attempt by hand", async () => {
    muteErrorLog();
    const { app, time, worker } = createDeliveryApp(failWith(http(404), http(410)));
    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    await time.advance(MINUTE);

    expect((await resend(app, leadId)).status).toBe(200);
    expect((await listFailed(app)).items).toMatchObject([
      { error: "Webhook delivery failed: HTTP 410", attempts: 2, lastAttemptAt: "2026-01-01T00:01:00.000Z" },
    ]);

    expect((await resend(app, leadId)).status).toBe(200);
    expect((await listFailed(app)).items).toEqual([]);
  });

  it("does not know how often a lead from before was tried", async () => {
    muteErrorLog();
    const { app, db, time, worker } = createDeliveryApp(failWith(http(404), http(404)));
    const { leadId } = await submitLead(app, { ...form, name: "Before" });
    await worker.whenIdle();
    db.$client.exec("UPDATE leads SET notify_attempts = NULL, last_notify_at = NULL, last_notify_error = NULL");
    db.$client
      .prepare(
        `INSERT INTO leads (id, name, message, source, status, notification_status, created_at,
         notify_attempts, last_notify_at) VALUES ('newer', 'Newer', '', 'janua-widget', 'new', 'failed', ?, 1, ?)`,
      )
      .run("2020-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z");

    const { items } = await listFailed(app);
    expect(items.map(({ name }) => name)).toEqual(["Newer", "Before"]);
    expect(items[1]).toMatchObject({ attempts: null, lastAttemptAt: null, error: "The reason is not known" });

    await time.advance(SECOND);
    await resend(app, leadId);
    expect((await listFailed(app)).items[0]).toMatchObject({
      name: "Before",
      error: "Webhook delivery failed: HTTP 404",
      attempts: null,
      lastAttemptAt: "2026-01-01T00:00:01.000Z",
    });
  });

  it("never gives the address, or a text that Janua did not write", async () => {
    const errorLog = muteErrorLog();
    const secret = "https://hooks.example/services/T0/B0/s3cr3t";
    const errors = [
      new Error(`request to ${secret} failed: invalid_token`),
      Object.assign(new TypeError("fetch failed"), { cause: { code: secret } }),
      Object.assign(new Error("No"), { name: secret }),
    ];
    const { app, db, time, worker } = createDeliveryApp(
      async () => {
        throw errors.shift() ?? http(404);
      },
      { webhookUrl: secret },
    );
    await submitLead(app, form);
    await worker.whenIdle();
    await time.advance(60 * MINUTE);
    // Very early versions stored the message of the error.
    db.$client
      .prepare(
        `INSERT INTO leads (id, name, message, source, status, notification_status, last_notify_error, created_at)
         VALUES ('old', 'Old', '', 'janua-widget', 'new', 'failed', ?, '')`,
      )
      .run(`Failed to parse URL from ${secret}`);

    const failed = await listFailed(app);

    expect(failed.items.map(({ error }) => error)).toEqual([
      "Webhook delivery failed: HTTP 404",
      "The reason is not known",
    ]);
    expect(JSON.stringify(failed) + errorLog.mock.calls.join()).not.toMatch(/hooks\.example|s3cr3t|invalid_token/);
  });

  it.each(["failed", "pending"])("gives no answer with an old reason that quotes the address: %s", async (status) => {
    const secret = "https://hooks.example/services/T0/B0/s3cr3t";
    const { app, db } = createDeliveryApp(failWith());
    db.$client
      .prepare(
        `INSERT INTO leads (id, name, message, source, status, notification_status, last_notify_error, created_at)
         VALUES ('old', 'Old', '', 'janua-widget', 'new', ?, ?, '2025-12-22T00:00:00.000Z')`,
      )
      .run(status, `Failed to parse URL from ${secret}`);
    const ask = async (path: string, init: RequestInit = {}) =>
      (await app.request(`/api/admin/leads${path}`, { ...init, headers: adminHeaders() })).text();

    const list = await ask("");
    const answers = [
      list,
      await ask("/failed-deliveries"),
      await ask("/export"),
      await ask("/old/status", { method: "PATCH", body: JSON.stringify({ status: "contacted" }) }),
    ];

    expect((JSON.parse(list) as Page<LeadRecord>).items).toMatchObject([
      { name: "Old", notificationStatus: status, lastNotifyError: "The reason is not known" },
    ]);
    expect(JSON.parse(answers[3])).toMatchObject({ lead: { status: "contacted" } });
    expect(answers.join()).not.toMatch(/hooks\.example|s3cr3t/);
  });

  it("removes old reasons from the database at the start, once, and no reason of its own", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const secret = "https://ada:s3cr3t@hooks.example/leads";
    const { db } = createDeliveryApp(failWith());
    const insert = db.$client.prepare(
      `INSERT INTO leads (id, name, message, source, status, notification_status, last_notify_error, created_at)
       VALUES (?, 'Ada', '', 'janua-widget', 'new', ?, ?, '2025-12-22T00:00:00.000Z')`,
    );
    const raw = `Request cannot be constructed from a URL that includes credentials: ${secret}`;
    const kept = ["HTTP 404", "ECONNREFUSED", "TypeError"].map((reason) => `Webhook delivery failed: ${reason}`);
    insert.run("raw_failed", "failed", raw);
    insert.run("raw_pending", "pending", `Webhook delivery failed: ${raw}`);
    kept.forEach((reason, index) => insert.run(`kept_${index}`, "failed", reason));
    insert.run("none", "sent", null);
    const stored = () => db.$client.prepare("SELECT id, notification_status, last_notify_error FROM leads").all();
    const removals = () => log.mock.calls.flat().filter((line) => String(line).includes("database.rewritten"));
    const before = stored();
    expect(removals()).toEqual([]);

    forgetRewrite(db);
    createDeliveryApp(failWith(), { db });

    const after = before.map((row) => {
      const { id } = row as { id: string };
      return id.startsWith("raw") ? { ...(row as object), last_notify_error: null } : row;
    });
    expect(stored()).toEqual(after);
    expect(removals()).toHaveLength(1);
    expect(JSON.parse(String(removals()[0]))).toMatchObject({ level: "info", oldReasonsRemoved: 2 });
    expect(log.mock.calls.join()).not.toMatch(/s3cr3t|hooks\.example/);

    createDeliveryApp(failWith(), { db });
    expect(stored()).toEqual(after);
    expect(removals()).toHaveLength(1);
  });

  it("keeps the attempts out of the lead", async () => {
    muteErrorLog();
    const notify = failWith(http(404));
    const { app, worker } = createDeliveryApp(notify);
    const { leadId } = await submitLead(app, form);
    await worker.whenIdle();
    const get = (path: string) => app.request(path, { headers: adminHeaders() });

    const { items } = (await (await get("/api/admin/leads")).json()) as Page<LeadRecord>;
    const keys = ["conversationId", "createdAt", "id", "message", "name", "source", "status"];
    expect(Object.keys(items[0]).sort()).toEqual([...keys, "lastNotifyError", "notificationStatus"].sort());
    const [header] = (await (await get("/api/admin/leads/export")).text()).split("\r\n");
    expect(header).toBe('"Created","Name","Email","Phone","Company","Message","Status","Notification"');
    const { lead } = (await (await resend(app, leadId)).json()) as { lead: LeadRecord };
    expect(Object.keys(lead).sort()).toEqual([...keys, "notificationStatus"].sort());
    for (const call of [0, 1])
      expect(Object.keys(JSON.parse(JSON.stringify(sentLead(notify, call)))).sort()).toEqual(keys);
  });

  it("needs the Admin", async () => {
    const { app } = createDeliveryApp(failWith());
    expect((await app.request(PATH)).status).toBe(401);
  });
});
