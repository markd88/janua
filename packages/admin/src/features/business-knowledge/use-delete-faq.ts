import { useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteQaPair } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { faqsQueryKey } from "./use-faqs.js";

/** Deletes a FAQ. Pending until the list is up to date. */
export function useDeleteFaq(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  return useMutation({
    mutationFn: () => deleteQaPair({ path: { id } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: faqsQueryKey });
      showToast("Q&A deleted");
    },
  });
}
