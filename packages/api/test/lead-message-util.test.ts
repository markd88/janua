import { describe, expect, it } from "vitest";
import { leadMessage } from "../src/lead/lead-message-util.js";
import type { LeadRecord } from "../src/lead/lead-types.js";

const PUBLIC_BASE_URL = "https://janua.example";
const LINK = "\n\nOpen in Janua: https://janua.example/admin/leads";

function lead(fields: Partial<LeadRecord> = {}): LeadRecord {
  return {
    id: "lead_1",
    conversationId: null,
    name: "Ada",
    message: "Call me",
    source: "janua-widget",
    status: "new",
    notificationStatus: "not_configured",
    createdAt: "2026-12-24T10:00:00.000Z",
    ...fields,
  };
}

function slack(fields: Partial<LeadRecord>): string {
  return leadMessage(lead(fields), { kind: "slack", publicBaseUrl: "" });
}

function discord(fields: Partial<LeadRecord>, publicBaseUrl = ""): string {
  return leadMessage(lead(fields), { kind: "discord", publicBaseUrl });
}

describe.each(["slack", "discord"] as const)("leadMessage for %s", (kind) => {
  it("holds every field, the visitor's message and a link to the Admin", () => {
    const full = lead({
      email: "ada@example.com",
      phone: "+1 555 0100",
      company: "Engines Ltd",
      message: "Hi\nCall me",
    });

    expect(leadMessage(full, { kind, publicBaseUrl: PUBLIC_BASE_URL })).toBe(
      "New lead: Ada\nEmail: ada@example.com\nPhone: +1 555 0100\nCompany: Engines Ltd\n\nHi\nCall me" + LINK,
    );
  });

  it("leaves out the details that are missing, and the link without a public address", () => {
    expect(leadMessage(lead({ email: "" }), { kind, publicBaseUrl: "" })).toBe("New lead: Ada\n\nCall me");
  });

  it("cuts the visitor's message to 1,000 characters", () => {
    const text = leadMessage(lead({ message: "a".repeat(1_500) }), { kind, publicBaseUrl: PUBLIC_BASE_URL });

    expect(text).toBe(`New lead: Ada\n\n${"a".repeat(999)}…${LINK}`);
  });

  it("keeps a message of exactly 1,000 characters whole", () => {
    expect(leadMessage(lead({ message: "a".repeat(1_000) }), { kind, publicBaseUrl: "" })).toMatch(/\na{1000}$/);
  });

  it("does not cut an emoji in half", () => {
    const text = leadMessage(lead({ message: "a" + "😀".repeat(600) }), { kind, publicBaseUrl: "" });

    expect(text.isWellFormed()).toBe(true);
    expect(text.endsWith("😀…")).toBe(true);
  });

  it("keeps a detail on its own line, so that it cannot pass for another one", () => {
    expect(leadMessage(lead({ name: "Ada\r\nEmail: fake@example.com" }), { kind, publicBaseUrl: "" })).toBe(
      "New lead: Ada Email: fake@example.com\n\nCall me",
    );
  });
});

describe("leadMessage for Slack", () => {
  it.each([
    ["<!channel>", "&lt;!channel&gt;"],
    ["<https://evil.example|Click>", "&lt;https://evil.example|Click&gt;"],
    ["Tom & Co &lt;", "Tom &amp; Co &amp;lt;"],
  ])("writes %s as plain text", (typed, sent) => {
    expect(slack({ name: typed, email: typed, phone: typed, company: typed, message: typed })).toBe(
      `New lead: ${sent}\nEmail: ${sent}\nPhone: ${sent}\nCompany: ${sent}\n\n${sent}`,
    );
  });

  it("counts the characters the visitor typed, not their escapes", () => {
    expect(slack({ message: "&".repeat(1_500) })).toBe(`New lead: Ada\n\n${"&amp;".repeat(999)}…`);
  });
});

describe("leadMessage for Discord", () => {
  it.each([
    ["[Click](https://evil.example)", "\\[Click\\]\\(https://evil.example\\)"],
    [
      "**bold** _it_ ~~no~~ `code` ||spoiler||",
      "\\*\\*bold\\*\\* \\_it\\_ \\~\\~no\\~\\~ \\`code\\` \\|\\|spoiler\\|\\|",
    ],
    ["# title", "\\# title"],
    ["> quote", "\\> quote"],
    ["\\[x](y)", "\\\\\\[x\\]\\(y\\)"],
  ])("shows %s as typed", (typed, sent) => {
    expect(discord({ name: typed, email: typed, phone: typed, company: typed, message: typed })).toBe(
      `New lead: ${sent}\nEmail: ${sent}\nPhone: ${sent}\nCompany: ${sent}\n\n${sent}`,
    );
  });

  it.each(["a", "*", "\\", "😀"])("stays within 2,000 characters and keeps the link when all is %s", (character) => {
    const fill = (length: number) => character.repeat(length / character.length);
    const text = discord(
      { name: fill(120), email: fill(254), phone: fill(256), company: fill(256), message: fill(2_000) },
      PUBLIC_BASE_URL,
    );

    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text.endsWith(LINK)).toBe(true);
    expect(text.isWellFormed()).toBe(true);
  });

  it("does not cut an escape in half", () => {
    for (const name of ["a", "aa"]) {
      const text = discord({ name, phone: "*".repeat(256), company: "*".repeat(256), message: "*".repeat(1_000) });

      expect(text).toMatch(/[^\\](\\\*)+…$/);
      expect(text.length).toBeGreaterThan(1_997);
      expect(text.length).toBeLessThanOrEqual(2_000);
    }
  });
});
