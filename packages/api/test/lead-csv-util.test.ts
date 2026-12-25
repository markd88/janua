import { describe, expect, it } from "vitest";
import { toCsv } from "../src/lead/lead-csv-util.js";
import type { LeadRecord } from "../src/lead/lead-types.js";

const HEADER = '"Created","Name","Email","Phone","Company","Message","Status","Notification"\r\n';

function csvOf(fields: Partial<LeadRecord>): string {
  return toCsv([
    {
      id: "lead_1",
      conversationId: null,
      name: "Ada",
      message: "Call me",
      source: "janua-widget",
      status: "new",
      notificationStatus: "sent",
      createdAt: "2026-12-24T10:00:00.000Z",
      ...fields,
    },
  ]);
}

describe("toCsv", () => {
  it("starts with the byte order mark and the header row", () => {
    expect(toCsv([])).toBe(`\uFEFF${HEADER}`);
  });

  it("writes one line per lead, ended by CRLF, with empty cells for what the visitor left out", () => {
    expect(csvOf({ email: "ada@example.com" })).toBe(
      `\uFEFF${HEADER}"2026-12-24T10:00:00.000Z","Ada","ada@example.com","","","Call me","new","sent"\r\n`,
    );
  });

  it.each([
    ["a comma", "Ada, Countess", '"Ada, Countess"'],
    ["a semicolon", "a;=1+1", '"a;=1+1"'],
    ["a quote", 'Ada "the first"', '"Ada ""the first"""'],
    ["a line break", "Ada\r\nLovelace\nL.", '"Ada\r\nLovelace\nL."'],
  ])("keeps a value with %s in one cell", (_what, name, cell) => {
    expect(csvOf({ name })).toContain(`,${cell},`);
  });

  it.each(["=", "+", "-", "@", "\t", "\r"])("keeps a value that starts with %j from running as a formula", (start) => {
    const value = `${start}SUM(A1)`;

    for (const key of ["name", "email", "phone", "company", "message"] as const) {
      expect(csvOf({ [key]: value })).toContain(`"'${value}"`);
    }
  });

  it.each(["+1 555 0100", "+1 (555) 010-0100", "+44.20.7946.0958", " +15550100"])(
    "leaves the phone number %j as written",
    (phone) => {
      expect(csvOf({ phone })).toContain(`,"${phone}",`);
    },
  );

  it.each([
    "+1 555 0100 ext 2",
    "+SUM(A1)",
    "+1+A1",
    "-1 555 0100",
    "=15550100",
    "+1\t555",
    "+1\n555",
    "+1\u00A0555",
    "\t+1555",
  ])("still guards the phone value %j", (phone) => {
    expect(csvOf({ phone })).toContain(`,"'${phone}",`);
  });

  it("guards a phone number in another column", () => {
    expect(csvOf({ name: "+1 555 0100" })).toContain(`,"'+1 555 0100",`);
  });

  it.each([" ", "   ", "\n", " \t", "\u00A0"])("guards a formula after the whitespace %j", (space) => {
    expect(csvOf({ message: `${space}=1+1` })).toContain(`"'${space}=1+1"`);
  });

  it("leaves other text after whitespace as it is", () => {
    expect(csvOf({ message: " 1 + 1 = 2" })).toContain('" 1 + 1 = 2"');
  });

  it("guards a formula that also needs its quotes doubled", () => {
    expect(csvOf({ name: '=HYPERLINK("x")' })).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
