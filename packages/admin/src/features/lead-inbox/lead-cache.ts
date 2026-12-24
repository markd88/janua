import type { QueryClient } from "@tanstack/react-query";
import type { Lead, ListLeadsResponse } from "../../lib/api.js";
import { leadCountsQueryKey } from "../../lib/use-lead-counts.js";

/** The start of the query key of every page of leads. */
export const leadsQueryKey = ["leads"] as const;

/** Shows a change that the server has saved, before the list has loaded again. */
export function changeShownLead(queryClient: QueryClient, id: string, changes: Partial<Lead>): void {
  queryClient.setQueriesData<ListLeadsResponse>(
    { queryKey: leadsQueryKey },
    (page) => page && { ...page, items: page.items.map((lead) => (lead.id === id ? { ...lead, ...changes } : lead)) },
  );
}

/** Loads the leads and their counts again, also in the sidebar. */
export async function reloadLeads(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: leadsQueryKey }),
    queryClient.invalidateQueries({ queryKey: leadCountsQueryKey }),
  ]);
}
