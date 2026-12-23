import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createQaPair } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import type { FaqValues } from "./faq-schema.js";
import { faqsQueryKey } from "./use-faqs.js";

/** Adds a FAQ. `showFirstPage` has to load the first page of the list, which is where the new one is. */
export function useAddFaq({ showFirstPage, onAdded }: { showFirstPage: () => Promise<void>; onAdded: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["add-faq"];
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey,
    mutationFn: (values: FaqValues) => createQaPair({ body: { ...values, tags: [] } }),
    onSuccess: async () => {
      // Only marks the list as out of date, because the first page is all that has to load.
      await queryClient.invalidateQueries({ queryKey: faqsQueryKey, refetchType: "none" });
      await showFirstPage();
      onAdded();
      showToast("Q&A added");
    },
  });

  function addFaq(values: FaqValues): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate(values);
  }

  /** Forgets the error of the last attempt. One that is running goes on. */
  function clearError(): void {
    if (error) reset();
  }

  return { addFaq, isPending, error: error && toShownError(error), clearError };
}
