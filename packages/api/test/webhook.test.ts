import { describe, expect, it } from "vitest";
import { assertSafeWebhookUrl } from "../src/clients/webhook/webhook-client.js";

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

  it("looks only at the address as written, and allows a private one when told to", () => {
    expect(() => assertSafeWebhookUrl("http://host.docker.internal/hooks")).not.toThrow();
    expect(() => assertSafeWebhookUrl("http://10.0.0.1/hooks", { allowPrivateNetwork: true })).not.toThrow();
    expect(() => assertSafeWebhookUrl("http://8.8.8.8/hooks")).not.toThrow();
  });

  it("allows public HTTP(S) webhook targets", () => {
    expect(() => assertSafeWebhookUrl("https://hooks.example/leads")).not.toThrow();
  });
});
