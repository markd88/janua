import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { createLeadDao } from "../src/lead/lead-dao.js";
import { webhookHint } from "../src/lead/webhook-hint-util.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { submitLead } from "./lead-fixtures.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const PATH = "/api/admin/lead-notifications";
const MARKER = "s3cret-marker";
const OLD = "https://old.example/leads";
const NEW = "https://new.example/leads";

afterEach(() => {
  vi.restoreAllMocks();
});

const read = async (app: Hono) => (await app.request(PATH, { headers: adminHeaders() })).json();
const save = (app: Hono, webhookUrl: unknown) =>
  app.request(PATH, { method: "PUT", body: JSON.stringify({ webhookUrl }), headers: adminHeaders() });

/** The results of the copy, in the order in which they were logged. */
function spyOnMoves() {
  const spy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  return () =>
    spy.mock.calls
      .map(([line]) => JSON.parse(String(line)))
      .filter(({ event }) => event === "config.moved_to_admin")
      .map(({ setting, result }) => [setting, result]);
}

describe("webhookHint", () => {
  it.each([
    ["", null],
    ["https://hooks.slack.com/services/T000/B000/abcdefghijklmnopqrsta1B2", "hooks.slack.com/…a1B2"],
    ["https://discord.com/api/webhooks/123/abcdefghijklmnopqrstWxYz", "discord.com/…WxYz"],
    ["https://hooks.slack.com/services/short", "hooks.slack.com"],
    ["https://discord.com/api/webhooks/123/abcdefghijklmnopqrstWxYz/slack", "discord.com"],
    ["https://hooks.zapier.com/hooks/catch/1/ab12/?key=x", "…zapier.com"],
    ["https://s3cret.m.pipedream.net", "…pipedream.net"],
    ["https://hooks.example/lead", "hooks.example"],
    ["http://n8n:5678/webhook/lead", "n8n"],
    ["http://192.168.1.10:5678/lead", "192.168.1.10"],
    ["http://[fd00::1]:5678/lead", "[fd00::1]"],
  ])("of %s is %s", (url, hint) => {
    expect(webhookHint(url)).toBe(hint);
  });
});

describe("the address for leads", () => {
  it("is used from the moment it is saved, and no more once it is removed", async () => {
    const urls: string[] = [];
    const { app, db, services } = createTestApp({ notify: async (url) => void urls.push(url) });
    const idle = () => services.jobService.whenIdle("lead_delivery");
    expect(await read(app)).toEqual({ kind: "none", hasWebhook: false, webhookHint: null });

    const saved = await save(app, `  ${NEW}  `);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ kind: "webhook", hasWebhook: true, webhookHint: "new.example" });
    await submitLead(app, { conversationId: "conv_1", name: "Ada", message: "Call me" });
    await idle();
    expect(urls).toEqual([NEW]);

    expect(await (await save(app, null)).json()).toEqual({ kind: "none", hasWebhook: false, webhookHint: null });
    await submitLead(app, { conversationId: "conv_2", name: "Ben", message: "Call me" });
    await idle();
    expect(urls).toEqual([NEW]);
    expect(createLeadDao(db).list({ q: "Ben" })).toMatchObject([{ notificationStatus: "not_configured" }]);
  });

  it("does not send the leads from before it was set", async () => {
    const notify = vi.fn(async () => undefined);
    const { app, db, services } = createTestApp({ notify });
    await submitLead(app, { conversationId: "conv_1", name: "Ada", message: "Call me" });

    await save(app, NEW);
    await services.jobService.whenIdle("lead_delivery");

    expect(notify).not.toHaveBeenCalled();
    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "not_configured" }]);
  });

  it.each([
    ["is no address", `not an address ${MARKER}`],
    ["is not http", `ftp://hooks.example/${MARKER}`],
    ["has a password", `https://bob:${MARKER}@hooks.example/lead`],
    ["is private", `http://10.0.0.1/${MARKER}`],
    ["is this machine", `http://localhost:5678/${MARKER}`],
    ["is too long", `https://hooks.example/${MARKER}${"a".repeat(2_000)}`],
  ])("is refused when it %s, and the old one stays", async (_case, url) => {
    const { app } = createTestApp({ webhookUrl: OLD });

    const response = await save(app, url);
    const text = await response.text();

    expect(response.status).toBe(400);
    expect(JSON.parse(text).error).toMatchObject({
      code: "REQUEST_INVALID",
      message: expect.stringMatching(/^webhookUrl: /),
    });
    expect(text).not.toContain(MARKER);
    expect(await read(app)).toMatchObject({ webhookHint: "old.example" });
  });

  it("may be private when the technical switch allows it", async () => {
    const { app } = createTestApp({ env: { JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK: "true" } });

    expect((await save(app, "http://192.168.1.10:5678/lead")).status).toBe(200);
  });

  it("stays when the switch is turned off later, and sending says why it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app } = createTestApp({ webhookUrl: "http://192.168.1.10:5678/lead" });

    expect(await read(app)).toMatchObject({ kind: "webhook", webhookHint: "192.168.1.10" });
    const test = await app.request(`${PATH}/test`, { method: "POST", headers: adminHeaders() });
    expect(await test.json()).toEqual({
      status: "failed",
      error: "Webhook delivery failed: UnsafeWebhookUrlError",
    });
  });

  it("never returns or logs the address, whatever happens to it", async () => {
    const spies = (["log", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError(`no answer from https://new.example/${MARKER}`));
    const { app, db } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: `https://old.example/${MARKER}` },
      requestLogging: true,
    });
    const answers: string[] = [];
    const keep = async (response: Response | Promise<Response>) => answers.push(await (await response).text());

    await keep(app.request(PATH, { headers: adminHeaders() }));
    await keep(save(app, `https://new.example/${MARKER}`));
    await keep(save(app, `http://localhost/${MARKER}`));
    await keep(app.request(`${PATH}/test`, { method: "POST", headers: adminHeaders() }));
    db.$client.exec("CREATE TRIGGER refuse BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await keep(save(app, `https://newer.example/${MARKER}`));

    expect(answers).toHaveLength(5);
    expect(answers.join()).not.toContain(MARKER);
    const logged = spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join();
    expect(logged).toContain("lead.webhook_failed");
    expect(logged).not.toContain(MARKER);
  });

  it("counts as none when the stored value is broken, which is logged once", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = openDatabase(":memory:");
    createSettingsDao(db).set("lead.notifications", JSON.stringify({ webhookUrl: `nonsense ${MARKER}` }));

    const { app } = createTestApp({ db });
    await read(app);

    expect(await read(app)).toMatchObject({ kind: "none" });
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain("lead_notifications.invalid");
    expect(String(errorLog.mock.calls[0]?.[0])).not.toContain(MARKER);
  });
});

describe("an address in its old place", () => {
  const env = { JANUA_LEAD_WEBHOOK_URL: OLD };
  const NAME = "JANUA_LEAD_WEBHOOK_URL";

  it("copies an old address once, and never over what the merchant did", async () => {
    const moves = spyOnMoves();
    const db = openDatabase(":memory:");
    expect(await read(createTestApp({ db, env }).app)).toMatchObject({ webhookHint: "old.example" });

    const second = createTestApp({ db, env }).app;
    await save(second, NEW);
    const third = createTestApp({ db, env }).app;
    expect(await read(third)).toMatchObject({ webhookHint: "new.example" });

    await save(third, null);
    expect(await read(createTestApp({ db, env }).app)).toMatchObject({ kind: "none" });
    expect(moves()).toEqual([
      [NAME, "copied"],
      [NAME, "ignored"],
      [NAME, "ignored"],
      [NAME, "ignored"],
    ]);
  });

  it("is not copied when it is added after the first start", async () => {
    const moves = spyOnMoves();
    const db = openDatabase(":memory:");
    createTestApp({ db });

    expect(await read(createTestApp({ db, env }).app)).toMatchObject({ kind: "none" });
    expect(moves()).toEqual([[NAME, "ignored"]]);
  });

  it.each([
    ["the file's is copied", "https://file.example/leads", "copied", { webhookHint: "file.example" }],
    ["none is copied when the file's cannot be used", "http://10.0.0.1/leads", "invalid", { kind: "none" }],
  ])("is logged for each old place at every start: %s", async (_case, fileUrl, result, expected) => {
    const moves = spyOnMoves();
    const FILE = "agent-config.json: leadCapture.webhookUrl";
    const webhookUrl = [
      { value: fileUrl, place: FILE },
      { value: OLD, place: NAME },
    ];
    const db = openDatabase(":memory:");

    for (let start = 0; start < 2; start++) {
      const { app } = createTestApp({ db, config: { oldSettings: { webhookUrl, triggerWords: [], prompts: [] } } });
      expect(await read(app)).toMatchObject(expected);
    }

    expect(moves()).toEqual([
      [FILE, result],
      [NAME, "ignored"],
      [FILE, "ignored"],
      [NAME, "ignored"],
    ]);
  });

  it.each([
    ["is private", `http://10.0.0.1/${MARKER}`],
    ["is no address", `not an address ${MARKER}`],
    ["has a password", `https://bob:${MARKER}@hooks.example/lead`],
    ["is too long", `https://hooks.example/${MARKER}${"a".repeat(2_000)}`],
  ])("does not keep the server from starting when it %s, and is not logged", async (_case, url) => {
    const moves = spyOnMoves();

    const { app } = createTestApp({ env: { JANUA_LEAD_WEBHOOK_URL: url } });

    expect(await read(app)).toMatchObject({ kind: "none" });
    expect(moves()).toEqual([[NAME, "invalid"]]);
    expect(String(vi.mocked(console.warn).mock.calls)).not.toContain(MARKER);
  });
});
