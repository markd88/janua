import type { Lead, ListLeadsData } from "../../lib/api.js";
import { statusLabels } from "./lead-status.js";

type ListQuery = NonNullable<ListLeadsData["query"]>;

export type LeadSort = Required<Pick<ListQuery, "sort" | "order">>;

/** Which leads the page shows. `q` is empty without a search. */
export type LeadView = LeadSort & { status?: Lead["status"]; q: string; page: number };

const MAX_SEARCH_LENGTH = 100;

/** Reads the view from the address. What is missing or not known there gets its default. */
export function readLeadView(params: URLSearchParams): LeadView {
  const status = params.get("status");
  const sort = params.get("sort");
  const page = params.get("page") ?? "";
  return {
    status: isStatus(status) ? status : undefined,
    q: toSearch(params.get("q") ?? ""),
    sort: sort === "name" || sort === "status" ? sort : "created_at",
    order: params.get("order") === "asc" ? "asc" : "desc",
    page: /^[1-9]\d{0,8}$/.test(page) ? Number(page) : 1,
  };
}

/** The view for the address, without what has its default. */
export function writeLeadView({ status, q, sort, order, page }: LeadView): URLSearchParams {
  return new URLSearchParams({
    ...(status && { status }),
    ...(q && { q }),
    ...(sort !== "created_at" && { sort }),
    ...(order !== "desc" && { order }),
    ...(page !== 1 && { page: String(page) }),
  });
}

/** What to search for when a field holds `text`: without what the server would refuse. */
export function toSearch(text: string): string {
  const characters = [...text.replace(/\p{Cc}+/gu, " ").trim()];
  return characters.slice(0, MAX_SEARCH_LENGTH).join("").trim();
}

/** The address of a CSV file with all leads of a view, for a link. The browser sends the session cookie with it. */
export function exportAddress({ status, q }: LeadView): string {
  const query = new URLSearchParams({ ...(status && { status }), ...(q && { q }) }).toString();
  return `/api/admin/leads/export${query && `?${query}`}`;
}

function isStatus(value: string | null): value is Lead["status"] {
  return value !== null && Object.hasOwn(statusLabels, value);
}
