import { useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteQaPair } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { faqsQueryKey } from "./use-faqs.js";

/** Deletes a FAQ. `isPending` lasts until the list is up to date. */
export function useDeleteFaq(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["delete-faq", id];
  const { mutate, isPending } = useMutation({
    mutationKey,
    mutationFn: () => deleteQaPair({ path: { id } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: faqsQueryKey });
      showToast("Q&A deleted");
    },
  });

  function deleteFaq(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { deleteFaq, isPending };
}
