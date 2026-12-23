import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateLeadStatus, type Lead, type ListLeadsResponse } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { leadsQueryKey } from "./use-leads.js";

/** Saves the status of one lead. */
export function useUpdateLeadStatus(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  return useMutation({
    mutationFn: (status: Lead["status"]) => updateLeadStatus({ path: { id }, body: { status } }),
    // One change of a lead at a time, so that the last one chosen is the last one saved.
    scope: { id: `lead-status-${id}` },
    onSuccess: (_data, status) => {
      queryClient.setQueriesData<ListLeadsResponse>(
        { queryKey: leadsQueryKey },
        (page) => page && { ...page, items: page.items.map((lead) => (lead.id === id ? { ...lead, status } : lead)) },
      );
      // Also replaces a list that was requested before the change and would bring the old status back.
      void queryClient.invalidateQueries({ queryKey: leadsQueryKey });
      showToast("Lead status updated");
    },
  });
}
