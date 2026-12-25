import type { LeadRecord } from "./lead-types.js";

/** Tells Excel that the file is UTF-8, so that it reads other alphabets. */
const BYTE_ORDER_MARK = "\uFEFF";
/** Also after whitespace, which a spreadsheet may drop. */
const FORMULA_START = /^\s*[=+\-@\t\r]/;
/** Starts with `+` and holds nothing a formula could name a cell or a function with. No whitespace but plain spaces. */
const PHONE_NUMBER = /^ *\+[\d ().-]*$/;

const COLUMNS: [title: string, value: (lead: LeadRecord) => string | undefined][] = [
  ["Created", (lead) => lead.createdAt],
  ["Name", (lead) => lead.name],
  ["Email", (lead) => lead.email],
  ["Phone", (lead) => lead.phone],
  ["Company", (lead) => lead.company],
  ["Message", (lead) => lead.message],
  ["Status", (lead) => lead.status],
  ["Notification", (lead) => lead.notificationStatus],
];

/** The leads as a CSV file (RFC 4180), in the order given. */
export function toCsv(leads: LeadRecord[]): string {
  const header = COLUMNS.map(([title]) => title);
  const rows = leads.map((lead) =>
    COLUMNS.map(([title, value]) => {
      const text = value(lead) ?? "";
      return title === "Phone" && PHONE_NUMBER.test(text) ? quote(text) : toCell(text);
    }),
  );
  return BYTE_ORDER_MARK + [header.map(toCell), ...rows].map((cells) => `${cells.join(",")}\r\n`).join("");
}

/**
 * Visitors write these values, so one that a spreadsheet would run as a formula gets a leading `'`. Every cell is
 * quoted: a spreadsheet that separates cells with `;` would otherwise start a new, unguarded cell inside a value.
 *
 * A phone number written with a `+` is the exception, in the Phone column only: the merchant wants the number as the
 * visitor wrote it. A spreadsheet may still show it as a sum (`+1-555-0100` as `-654`), but it can run nothing.
 */
function toCell(value: string): string {
  return quote(FORMULA_START.test(value) ? `'${value}` : value);
}

function quote(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}
