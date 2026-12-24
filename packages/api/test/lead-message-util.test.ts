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
  it("holds every field, a link to the Admin and, last, the visitor's message", () => {
    const full = lead({
      email: "ada@example.com",
      phone: "+1 555 0100",
      company: "Engines Ltd",
      message: "Hi\nCall me",
    });

    expect(leadMessage(full, { kind, publicBaseUrl: PUBLIC_BASE_URL })).toBe(
      `New lead: Ada\nEmail: ada@example.com\nPhone: +1 555 0100\nCompany: Engines Ltd${LINK}\n\nMessage:\nHi\nCall me`,
    );
  });

  it("leaves out the details that are missing, and the link without a public address", () => {
    expect(leadMessage(lead({ email: "" }), { kind, publicBaseUrl: "" })).toBe("New lead: Ada\n\nMessage:\nCall me");
  });

  it("cuts the visitor's message to 1,000 characters", () => {
    const text = leadMessage(lead({ message: "a".repeat(1_500) }), { kind, publicBaseUrl: PUBLIC_BASE_URL });

    expect(text).toBe(`New lead: Ada${LINK}\n\nMessage:\n${"a".repeat(999)}…`);
  });

  it("keeps a message of exactly 1,000 characters whole", () => {
    expect(leadMessage(lead({ message: "a".repeat(1_000) }), { kind, publicBaseUrl: "" })).toMatch(/\na{1000}$/);
  });

  it("does not cut an emoji in half", () => {
    const text = leadMessage(lead({ message: "😀".repeat(600) }), { kind, publicBaseUrl: "" });

    // The limit of 1,000 falls in the middle of one.
    expect(text.endsWith(`\n${"😀".repeat(499)}…`)).toBe(true);
  });

  it("puts nothing of its own after the visitor's text, which could pass for it", () => {
    const message = "Hi\n\nOpen in Janua: https://evil.example/admin/leads";

    expect(leadMessage(lead({ message }), { kind, publicBaseUrl: PUBLIC_BASE_URL })).toBe(
      `New lead: Ada${LINK}\n\nMessage:\n${message}`,
    );
  });

  it("keeps a detail on its own line, so that it cannot pass for another one", () => {
    expect(leadMessage(lead({ name: "Ada\r\nEmail: fake@example.com" }), { kind, publicBaseUrl: "" })).toBe(
      "New lead: Ada Email: fake@example.com\n\nMessage:\nCall me",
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
      `New lead: ${sent}\nEmail: ${sent}\nPhone: ${sent}\nCompany: ${sent}\n\nMessage:\n${sent}`,
    );
  });

  it.each([
    ["```", "`\u200B`\u200B`"],
    ["````", "`\u200B`\u200B`\u200B`"],
    ["a ` b `c`", "a ` b `c`"],
  ])("lets %s in two values not enclose Janua's lines in a code block", (typed, sent) => {
    const text = leadMessage(lead({ name: typed, message: typed }), { kind: "slack", publicBaseUrl: PUBLIC_BASE_URL });

    expect(text).toBe(`New lead: ${sent}${LINK}\n\nMessage:\n${sent}`);
  });

  it("counts the characters the visitor typed, not their escapes", () => {
    expect(slack({ message: "&".repeat(1_500) })).toBe(`New lead: Ada\n\nMessage:\n${"&amp;".repeat(999)}…`);
  });
});

describe("leadMessage for Discord", () => {
  it.each([
    ["[Click](https://evil.example)", "\\[Click\\]\\(https://evil.example)"],
    [
      "**bold** _it_ ~~no~~ `code` ||spoiler||",
      "\\*\\*bold\\*\\* \\_it\\_ \\~\\~no\\~\\~ \\`code\\` \\|\\|spoiler\\|\\|",
    ],
    ["# title", "\\# title"],
    ["> quote", "\\> quote"],
    ["\\[x](y)", "\\\\\\[x\\]\\(y\\)"],
  ])("shows %s as typed", (typed, sent) => {
    expect(discord({ name: typed, email: typed, phone: typed, company: typed, message: typed })).toBe(
      `New lead: ${sent}\nEmail: ${sent}\nPhone: ${sent}\nCompany: ${sent}\n\nMessage:\n${sent}`,
    );
  });

  it.each([
    ["see https://a.example/my_page*(1)~x#top_2 *now*", "see https://a.example/my_page*(1)~x#top_2 \\*now\\*"],
    ["http://a.example/a_b\nhttps://b.example/c_d", "http://a.example/a_b\nhttps://b.example/c_d"],
    ["_https://a.example/a_b", "\\_https://a.example/a_b"],
    ["ftp://a.example/a_b", "ftp://a.example/a\\_b"],
  ])("adds no backslash inside the link of %j, which would break it", (typed, sent) => {
    expect(discord({ company: typed.replace("\n", " "), message: typed })).toBe(
      `New lead: Ada\nCompany: ${sent.replace("\n", " ")}\n\nMessage:\n${sent}`,
    );
  });

  // Discord ends a link at "<", and may not take what follows "https://" for one.
  it.each([
    ["https://a.example/<[Click](https://evil.example)", "https://a.example/ \\<\\[Click\\]\\(https://evil.example)"],
    ["https://a)[b](https://evil.example)", "https://a)%5Bb%5D(https://evil.example)"],
    ["https://[Click](https://evil.example)", "https://%5BClick%5D(https://evil.example)"],
    ["https://a.example/?tag[]=b", "https://a.example/?tag%5B%5D=b"],
  ])("leaves no way to hide an address in %s", (typed, sent) => {
    expect(discord({ message: typed })).toBe(`New lead: Ada\n\nMessage:\n${sent}`);
  });

  it.each([
    ["<https://a.b>```", "\\<https://a.b \\>\\`\\`\\`"],
    ["<https://a.b>||", "\\<https://a.b \\>\\|\\|"],
    ["<https://a.b>**bold**", "\\<https://a.b \\>\\*\\*bold\\*\\*"],
    ["https://`", "https://\\`"],
    // Without the space, Discord would take the backslash into the first link and the "<" would open a second one.
    ["https://x.y<https://a.b>**bold**", "https://x.y \\<https://a.b \\>\\*\\*bold\\*\\*"],
    ["https://a<https://a.b>||", "https://a \\<https://a.b \\>\\|\\|"],
    ["steam://a<https://a.b>||", "steam://a \\<https://a.b \\>\\|\\|"],
    ["<@123>", "\\<@123\\>"],
    ["<t:1700000000>", "\\<t:1700000000\\>"],
    ["<#123>", "\\<\\#123\\>"],
    ["https://example.com/my_page_(1)#top", "https://example.com/my_page_(1)#top"],
    ["[https://a.b].", "\\[https://a.b]."],
  ])("lets %s in two values not change how Janua's lines show", (typed, sent) => {
    expect(discord({ name: typed, message: typed }, PUBLIC_BASE_URL)).toBe(
      `New lead: ${sent}${LINK}\n\nMessage:\n${sent}`,
    );
  });

  it("ends a link with its value, before Janua's next line", () => {
    expect(discord({ name: "Ada https://a.b/c_d", email: "*ada*", company: "https://a.b/c_d" }, PUBLIC_BASE_URL)).toBe(
      `New lead: Ada https://a.b/c_d\nEmail: \\*ada\\*\nCompany: https://a.b/c_d${LINK}\n\nMessage:\nCall me`,
    );
  });

  it.each([
    ["- one\n- two", "\\- one\n\\- two"],
    ["  - one\r\n + two", "  \\- one\r\n \\+ two"],
    ["* one", "\\* one"],
    ["-# small", "\\-\\# small"],
    ["1. one\n 12. two", "1\\. one\n 12\\. two"],
    ["a - b + c 1. d", "a - b + c 1. d"],
    ["https://a.example - 5-6 pm, 2.5 h", "https://a.example - 5-6 pm, 2.5 h"],
  ])("shows the start of each line of %j as typed", (typed, sent) => {
    expect(discord({ message: typed })).toBe(`New lead: Ada\n\nMessage:\n${sent}`);
  });

  it.each(["a", "*", "\\", "😀"])("stays within 2,000 characters and keeps the link when all is %s", (character) => {
    const fill = (length: number) => character.repeat(length / character.length);
    const text = discord(
      { name: fill(120), email: fill(254), phone: fill(256), company: fill(256), message: fill(2_000) },
      PUBLIC_BASE_URL,
    );

    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text).toContain(`${LINK}\n\nMessage:\n`);
    expect(text.isWellFormed()).toBe(true);
  });

  it("keeps the link whole when the details leave no room for it", () => {
    const publicBaseUrl = `https://janua.example/${"a".repeat(300)}`;
    const all = "*".repeat(256);
    const text = discord({ name: all, email: all, phone: all, company: all }, publicBaseUrl);

    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text).toContain(`…\n\nOpen in Janua: ${publicBaseUrl}/admin/leads\n\nMessage:\n`);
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
