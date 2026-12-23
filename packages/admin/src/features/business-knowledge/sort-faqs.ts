import type { QaPair } from "../../lib/api.js";
import type { TableSort } from "../../lib/use-table-sort.js";

export type FaqSort = TableSort<"question" | "answer">;

export function sortFaqs(faqs: QaPair[], { column, order }: FaqSort): QaPair[] {
  const direction = order === "asc" ? 1 : -1;
  return [...faqs].sort((a, b) => direction * a[column].toLowerCase().localeCompare(b[column].toLowerCase()));
}
