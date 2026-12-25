import { listFailedDeliveries } from "../../lib/api.js";
import { failedDeliveriesQueryKey } from "../../lib/lead-cache.js";
import { usePagedQuery } from "../../lib/use-paged-query.js";
import { POLL_INTERVAL_MS } from "./poll-interval.js";

const PAGE_SIZE = 10;

/** The leads that could not be sent, the last attempt first, one page at a time. Asked for again and again. */
export function useFailedDeliveries() {
  return usePagedQuery({
    queryKey: failedDeliveriesQueryKey,
    queryFn: (page) => listFailedDeliveries({ query: { page, limit: PAGE_SIZE } }),
    refetchInterval: () => POLL_INTERVAL_MS,
    showsOwnError: true,
  });
}
