import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { updateQaPair, type QaPair } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import type { FaqValues } from "./faq-schema.js";
import { faqsQueryKey } from "./use-faqs.js";

/**
 * Saves the text of a FAQ and keeps its tags. `onSaved` is called once the list is up to date, also when the FAQ is
 * then on another page and the component is gone. `isSaving` is also right for a component that has come back.
 */
export function useUpdateFaq({ id, tags }: QaPair, { onSaved }: { onSaved: (saved: FaqValues) => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["update-faq", id];
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: (values: FaqValues) => updateQaPair({ path: { id }, body: { ...values, tags } }),
    onSuccess: async (_data, values) => {
      await queryClient.invalidateQueries({ queryKey: faqsQueryKey });
      onSaved(values);
      showToast("Q&A updated");
    },
  });
  const isSaving = useIsMutating({ mutationKey }) > 0;

  function updateFaq(values: FaqValues): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate(values);
  }

  return { updateFaq, isSaving };
}
