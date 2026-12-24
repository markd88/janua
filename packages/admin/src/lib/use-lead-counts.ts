import { useQuery } from "@tanstack/react-query";
import { unreadableResponseError } from "./api-error.js";
import { countLeads, type LeadCounts } from "./api.js";
import { z } from "./zod.js";

export const leadCountsQueryKey = ["lead-counts"] as const;

const POLL_INTERVAL_MS = 60_000;

// Without them the Admin would show sums of nothing.
const leadCountsSchema = z.object({ new: z.number(), contacted: z.number(), notInterested: z.number() });

/**
 * How many leads each status has. With `isPolling` they are asked for again every minute while the browser tab is
 * visible. One component does that for all: the sidebar, which is on every page.
 */
export function useLeadCounts({ isPolling = false }: { isPolling?: boolean } = {}) {
  return useQuery({
    queryKey: leadCountsQueryKey,
    queryFn: fetchLeadCounts,
    meta: { isPolled: true },
    refetchInterval: isPolling && POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
  });
}

async function fetchLeadCounts(): Promise<LeadCounts> {
  const counts = await countLeads();
  if (!leadCountsSchema.safeParse(counts).success) throw unreadableResponseError();
  return counts;
}
