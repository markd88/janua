import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateLeadStatus, type Lead } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { changeShownLead, reloadLeads } from "../../lib/lead-cache.js";

/** Saves the status of one lead. */
export function useUpdateLeadStatus(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  return useMutation({
    mutationFn: (status: Lead["status"]) => updateLeadStatus({ path: { id }, body: { status } }),
    // One change of a lead at a time, so that the last one chosen is the last one saved.
    scope: { id: `lead-status-${id}` },
    onSuccess: (_data, status) => {
      changeShownLead(queryClient, id, { status });
      // Also replaces a list that was requested before the change and would bring the old status back.
      void reloadLeads(queryClient);
      showToast("Lead status updated");
    },
  });
}
