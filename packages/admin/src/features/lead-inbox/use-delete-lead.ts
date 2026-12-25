import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteLead as requestDeletion } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import { reloadLeads } from "../../lib/lead-cache.js";

/**
 * Deletes a lead. `onDeleted` is called as soon as the server has done that, `isDeleting` lasts until the list is up to
 * date.
 */
export function useDeleteLead(id: string, { onDeleted }: { onDeleted: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["delete-lead", id];
  const { mutate, error, reset } = useMutation({
    mutationKey,
    mutationFn: () => requestDeletion({ path: { id } }),
    onSuccess: async () => {
      onDeleted();
      await reloadLeads(queryClient);
      showToast("Lead deleted");
    },
  });
  const isDeleting = useIsMutating({ mutationKey }) > 0;

  function deleteLead(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  /** Forgets the error of the last attempt. One that is running goes on. */
  function clearError(): void {
    if (error) reset();
  }

  return { deleteLead, isDeleting, error: error && toShownError(error), clearError };
}
