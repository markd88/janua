import { listLeads } from "../../lib/api.js";
import { usePagedQuery } from "../../lib/use-paged-query.js";

const PAGE_SIZE = 20;

/** The start of the query key of every page of leads. */
export const leadsQueryKey = ["leads"] as const;

/** The leads, newest first, one page at a time. */
export function useLeads() {
  return usePagedQuery({
    queryKey: leadsQueryKey,
    queryFn: (page) => listLeads({ query: { page, limit: PAGE_SIZE } }),
  });
}
