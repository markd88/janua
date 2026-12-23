import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { listLeads } from "../../lib/api.js";

const PAGE_SIZE = 20;

/** The start of the query key of every page of leads. */
export const leadsQueryKey = ["leads"] as const;

/** One page of leads, newest first. While another page loads, `data` is still the one before. */
export function useLeads(page: number) {
  return useQuery({
    queryKey: [...leadsQueryKey, page],
    queryFn: () => listLeads({ query: { page, limit: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  });
}
