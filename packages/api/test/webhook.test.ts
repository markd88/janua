import dns from "node:dns";
import http from "node:http";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { assertSafeWebhookUrl, deliverWebhook } from "../src/clients/webhook/webhook-client.js";
import { chatBody, webhookKind } from "../src/clients/webhook/webhook-format.js";
import { listen } from "./public-network.js";

const SETTING = "JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK";

afterEach(() => {
  vi.restoreAllMocks();
});

type Received = { method?: string; url?: string; contentType?: string; body: string };

/** A receiver on this machine that answers with `redirects[path]`, or else with 200, and records what it gets. */
async function startReceiver(redirects: Record<string, { status: number; location: string }> = {}) {
  const received: Received[] = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    received.push({ method: request.method, url: request.url, contentType: request.headers["content-type"], body });
    const redirect = redirects[request.url ?? ""];
    response.writeHead(redirect?.status ?? 200, redirect && { Location: redirect.location }).end();
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return { port: await listen(server), received };
}

/** Makes every host name lead to this machine, as a name such as host.docker.internal does. */
function resolveNamesHere(): void {
  vi.spyOn(dns, "lookup").mockImplementation(((_hostname: string, options: { all?: boolean }, callback: unknown) => {
    const answer = callback as (error: null, address: unknown, family?: number) => void;
    if (options.all) answer(null, [{ address: "127.0.0.1", family: 4 }]);
    else answer(null, "127.0.0.1", 4);
  }) as never);
}

describe("LeadWebhook", () => {
  it("rejects local and private network targets by default", () => {
    expect(() => assertSafeWebhookUrl("http://localhost/hooks")).toThrow("local hostnames");
    expect(() => assertSafeWebhookUrl("http://127.0.0.1/hooks")).toThrow("private or link-local");
    expect(() => assertSafeWebhookUrl("http://10.0.0.1/hooks")).toThrow("private or link-local");
    expect(() => assertSafeWebhookUrl("http://172.16.0.1/hooks")).toThrow("private or link-local");
    expect(() => assertSafeWebhookUrl("http://192.168.0.1/hooks")).toThrow("private or link-local");
    expect(() => assertSafeWebhookUrl("http://169.254.169.254/latest/meta-data")).toThrow("private or link-local");
    expect(() => assertSafeWebhookUrl("http://[::1]/hooks")).toThrow("private or link-local");
  });

  it("rejects the private ranges that it shares with the crawler, in any way of writing them", () => {
    for (const host of ["100.64.0.1", "2130706433", "[::ffff:10.0.0.1]", "[febf::1]", "[ff02::1]"]) {
      expect(() => assertSafeWebhookUrl(`http://${host}/hooks`), host).toThrow("private or link-local");
    }
  });

  it("names the setting that allows a refused address", () => {
    for (const host of ["localhost", "127.0.0.1", "100.64.0.1"]) {
      expect(() => assertSafeWebhookUrl(`http://${host}/hooks`), host).toThrow(SETTING);
    }
  });

  it("allows local and private addresses when told to, and nothing else", () => {
    const allowed = { allowPrivateNetwork: true };
    for (const host of ["localhost", "127.0.0.1", "10.0.0.1", "100.64.0.1", "[::1]"]) {
      expect(() => assertSafeWebhookUrl(`http://${host}/hooks`, allowed), host).not.toThrow();
    }
    expect(() => assertSafeWebhookUrl("ftp://127.0.0.1/hooks", allowed)).toThrow("must use http or https");
    expect(() => assertSafeWebhookUrl("http://ada:secret@127.0.0.1/hooks", allowed)).toThrow("username or password");
  });

  it("looks only at the address as written", () => {
    expect(() => assertSafeWebhookUrl("http://host.docker.internal/hooks")).not.toThrow();
    expect(() => assertSafeWebhookUrl("http://8.8.8.8/hooks")).not.toThrow();
  });

  it("allows public HTTP(S) webhook targets", () => {
    expect(() => assertSafeWebhookUrl("https://hooks.example/leads")).not.toThrow();
  });
});

describe("webhookKind", () => {
  it.each([
    ["", "none"],
    ["https://hooks.slack.com/services/T0/B0/x", "slack"],
    ["https://HOOKS.slack.com/services/T0/B0/x", "slack"],
    ["https://discord.com/api/webhooks/1/x", "discord"],
    ["https://discordapp.com/api/webhooks/1/x", "discord"],
    ["https://ptb.discord.com/api/webhooks/1/x", "discord"],
    ["https://canary.discord.com/api/webhooks/1/x", "discord"],
    ["https://canary.discord.com/other", "webhook"],
    ["https://evil.discord.com/api/webhooks/1/x", "webhook"],
    ["https://discord.com/other", "webhook"],
    ["https://discord.com/api/webhooks", "webhook"],
    ["https://discord.com.evil.example/api/webhooks/1/x", "webhook"],
    ["https://hooks.slack.com.evil.example/x", "webhook"],
    ["https://evil.example/hooks.slack.com", "webhook"],
    ["https://evil.example/?u=https://hooks.slack.com/", "webhook"],
    ["http://n8n:5678/webhook/lead", "webhook"],
  ])("takes %j for %s", (url, kind) => {
    expect(webhookKind(url)).toBe(kind);
  });
});

describe("chatBody", () => {
  it("is what Slack takes, without previews of links", () => {
    expect(chatBody("slack", "Hello")).toEqual({ text: "Hello", unfurl_links: false, unfurl_media: false });
  });

  it("is what Discord takes, with mentions and previews of links switched off", () => {
    expect(chatBody("discord", "@everyone")).toEqual({
      content: "@everyone",
      allowed_mentions: { parse: [] },
      flags: 4,
    });
  });
});

describe("deliverWebhook", () => {
  const JSON_POST = { method: "POST", contentType: "application/json", body: '{"name":"Ada"}' };

  it("sends to a local address only when told to", async () => {
    const { port, received } = await startReceiver();
    const url = `http://127.0.0.1:${port}/lead`;

    await expect(deliverWebhook(url, { name: "Ada" })).rejects.toThrow(SETTING);
    expect(received).toEqual([]);

    await deliverWebhook(url, { name: "Ada" }, { allowPrivateNetwork: true });
    expect(received).toEqual([{ ...JSON_POST, url: "/lead" }]);
  });

  it("follows a redirect to a private address only when told to", async () => {
    resolveNamesHere();
    const target = await startReceiver();
    const location = `http://127.0.0.1:${target.port}/inside`;
    const { port } = await startReceiver({ "/lead": { status: 307, location } });
    const url = `http://hooks.example:${port}/lead`;

    await expect(deliverWebhook(url, { name: "Ada" })).rejects.toThrow(SETTING);
    expect(target.received).toEqual([]);

    await deliverWebhook(url, { name: "Ada" }, { allowPrivateNetwork: true });
    expect(target.received).toEqual([{ ...JSON_POST, url: "/inside" }]);
  });

  it.each([
    [301, { method: "GET", contentType: undefined, body: "" }],
    [302, { method: "GET", contentType: undefined, body: "" }],
    [303, { method: "GET", contentType: undefined, body: "" }],
    [307, JSON_POST],
    [308, JSON_POST],
  ])("follows a public redirect with status %i as fetch does", async (status, expected) => {
    resolveNamesHere();
    const { port, received } = await startReceiver({ "/lead": { status, location: "/moved" } });

    await deliverWebhook(`http://hooks.example:${port}/lead`, { name: "Ada" });

    expect(received).toEqual([
      { ...JSON_POST, url: "/lead" },
      { ...expected, url: "/moved" },
    ]);
  });

  it("gives up on redirects that never end", async () => {
    resolveNamesHere();
    const { port, received } = await startReceiver({ "/lead": { status: 307, location: "/lead" } });

    await expect(deliverWebhook(`http://hooks.example:${port}/lead`, {})).rejects.toThrow("redirects more than");
    expect(received).toHaveLength(21);
  });
});
