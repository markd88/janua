import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateQaPair, type QaPair } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import type { FaqValues } from "./faq-schema.js";
import { faqsQueryKey } from "./use-faqs.js";

/**
 * Saves the text of a FAQ and keeps its tags. `onSaved` is called once the list is up to date, also when the FAQ is
 * then on another page and the component is gone.
 */
export function useUpdateFaq({ id, tags }: QaPair, { onSaved }: { onSaved: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  return useMutation({
    mutationFn: (values: FaqValues) => updateQaPair({ path: { id }, body: { ...values, tags } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: faqsQueryKey });
      onSaved();
      showToast("Q&A updated");
    },
  });
}
