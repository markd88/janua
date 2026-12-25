import { listLeads } from "../../lib/api.js";
import { usePagedQuery } from "../../lib/use-paged-query.js";
import { leadsQueryKey } from "../../lib/lead-cache.js";
import type { LeadView } from "./lead-view.js";

const PAGE_SIZE = 20;

/** How often the page is asked for while the server is sending one of its leads. */
const POLL_INTERVAL_MS = 3_000;

/**
 * The leads of a view, one page at a time. The server filters, searches and sorts them. Asked for again and again while
 * the notification about one of them is on its way, to show when it fails.
 */
export function useLeads(
  { status, q, sort, order, page }: LeadView,
  setPage: (page: number, options?: { isCorrection: boolean }) => void,
) {
  const filter = { status, q: q || undefined, sort, order };
  return usePagedQuery({
    queryKey: [...leadsQueryKey, filter],
    queryFn: (number) => listLeads({ query: { ...filter, page: number, limit: PAGE_SIZE } }),
    pageState: { page, setPage },
    refetchInterval: ({ items }) =>
      items.some((lead) => lead.notificationStatus === "pending") ? POLL_INTERVAL_MS : false,
  });
}
