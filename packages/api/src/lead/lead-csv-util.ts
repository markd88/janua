import type { LeadRecord } from "./lead-types.js";

/** Tells Excel that the file is UTF-8, so that it reads other alphabets. */
const BYTE_ORDER_MARK = "\uFEFF";
/** Also after whitespace, which a spreadsheet may drop. */
const FORMULA_START = /^\s*[=+\-@\t\r]/;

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
  const rows = leads.map((lead) => COLUMNS.map(([, value]) => value(lead) ?? ""));
  return BYTE_ORDER_MARK + [header, ...rows].map((cells) => `${cells.map(toCell).join(",")}\r\n`).join("");
}

/**
 * Visitors write these values, so one that a spreadsheet would run as a formula gets a leading `'`. Every cell is
 * quoted: a spreadsheet that separates cells with `;` would otherwise start a new, unguarded cell inside a value.
 */
function toCell(value: string): string {
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}
