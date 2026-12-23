import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteQaPair } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { faqsQueryKey } from "./use-faqs.js";

/**
 * Deletes a FAQ. `isDeleting` lasts until the list is up to date, and is also right for a component that has come back.
 * `onDeleted` is called also when the component is gone.
 */
export function useDeleteFaq(id: string, { onDeleted }: { onDeleted: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["delete-faq", id];
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: () => deleteQaPair({ path: { id } }),
    onSuccess: async () => {
      onDeleted();
      await queryClient.invalidateQueries({ queryKey: faqsQueryKey });
      showToast("Q&A deleted");
    },
  });
  const isDeleting = useIsMutating({ mutationKey }) > 0;

  function deleteFaq(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { deleteFaq, isDeleting };
}
