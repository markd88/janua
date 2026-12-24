import { listLeads } from "../../lib/api.js";
import { usePagedQuery } from "../../lib/use-paged-query.js";
import { leadsQueryKey } from "./lead-cache.js";
import type { LeadView } from "./lead-view.js";

const PAGE_SIZE = 20;

/** The leads of a view, one page at a time. The server filters, searches and sorts them. */
export function useLeads(
  { status, q, sort, order, page }: LeadView,
  setPage: (page: number, options?: { isCorrection: boolean }) => void,
) {
  const filter = { status, q: q || undefined, sort, order };
  return usePagedQuery({
    queryKey: [...leadsQueryKey, filter],
    queryFn: (number) => listLeads({ query: { ...filter, page: number, limit: PAGE_SIZE } }),
    pageState: { page, setPage },
  });
}
