import type { Lead } from "../../lib/api.js";

export const statusLabels: Record<Lead["status"], string> = {
  new: "New",
  contacted: "Contacted",
  not_interested: "Not interested",
};
