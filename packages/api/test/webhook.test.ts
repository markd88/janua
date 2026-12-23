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

  it("allows public HTTP(S) webhook targets", () => {
    expect(() => assertSafeWebhookUrl("https://hooks.example/leads")).not.toThrow();
  });
});
