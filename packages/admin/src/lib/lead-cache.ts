import type { QueryClient } from "@tanstack/react-query";
import type { Lead, ListFailedDeliveriesResponse, ListLeadsResponse } from "./api.js";
import { leadCountsQueryKey } from "./use-lead-counts.js";

/** The start of the query key of every page of leads. */
export const leadsQueryKey = ["leads"] as const;

/** The start of the query key of every page of leads that could not be sent. */
export const failedDeliveriesQueryKey = ["failed-deliveries"] as const;

/** Shows a change that the server has saved, before the list has loaded again. */
export function changeShownLead(queryClient: QueryClient, id: string, changes: Partial<Lead>): void {
  queryClient.setQueriesData<ListLeadsResponse>(
    { queryKey: leadsQueryKey },
    (page) => page && { ...page, items: page.items.map((lead) => (lead.id === id ? { ...lead, ...changes } : lead)) },
  );
}

/** Takes a lead that was sent off the list of failed deliveries, before that has loaded again. */
export function removeShownDelivery(queryClient: QueryClient, leadId: string): void {
  queryClient.setQueriesData<ListFailedDeliveriesResponse>({ queryKey: failedDeliveriesQueryKey }, (page) => {
    if (!page?.items.some((item) => item.leadId === leadId)) return page;
    const { items, pagination } = page;
    return {
      items: items.filter((item) => item.leadId !== leadId),
      pagination: { ...pagination, total: pagination.total - 1 },
    };
  });
}

/** Loads the leads, those that could not be sent and their counts again, also in the sidebar. */
export async function reloadLeads(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: leadsQueryKey }),
    queryClient.invalidateQueries({ queryKey: failedDeliveriesQueryKey }),
    queryClient.invalidateQueries({ queryKey: leadCountsQueryKey }),
  ]);
}
