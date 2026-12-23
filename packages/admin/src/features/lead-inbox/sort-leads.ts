import type { Lead } from "../../lib/api.js";
import type { TableSort } from "../../lib/use-table-sort.js";

export type LeadSort = TableSort<"name" | "phone" | "email" | "createdAt" | "status">;

export function sortLeads(leads: Lead[], { column, order }: LeadSort): Lead[] {
  const direction = order === "asc" ? 1 : -1;
  return [...leads].sort((a, b) => direction * compareLeads(a, b, column));
}

function compareLeads(a: Lead, b: Lead, column: LeadSort["column"]): number {
  if (column === "createdAt") return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
  return (a[column] ?? "").toLowerCase().localeCompare((b[column] ?? "").toLowerCase());
}
