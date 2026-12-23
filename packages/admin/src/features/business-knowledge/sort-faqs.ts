import type { QaPair } from "../../lib/api.js";

export type FaqSort = { column: "question" | "answer"; order: "asc" | "desc" };

export function sortFaqs(faqs: QaPair[], { column, order }: FaqSort): QaPair[] {
  const direction = order === "asc" ? 1 : -1;
  return [...faqs].sort((a, b) => direction * a[column].toLowerCase().localeCompare(b[column].toLowerCase()));
}
