import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContentSource, type ContentSourceInput } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import { sourcesQueryKey } from "../../lib/use-sources.js";

/** Adds a website or a text. `onAdded` is called once the list has the new source. */
export function useAddSource(type: ContentSourceInput["type"], { onAdded }: { onAdded: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["add-source", type];
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey,
    mutationFn: (body: ContentSourceInput) => createContentSource({ body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sourcesQueryKey });
      onAdded();
      showToast(type === "website" ? "Website added" : "Text added");
    },
  });

  function addSource(input: ContentSourceInput): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate(input);
  }

  /** Forgets the error of the last attempt. One that is running goes on. */
  function clearError(): void {
    if (error) reset();
  }

  return { addSource, isPending, error: error && toShownError(error), clearError };
}
