import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateContentSource } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import type { TextSourceValues } from "./source-schema.js";
import { sourcesQueryKey } from "../../lib/use-sources.js";

/** Saves the title and text of a text source. `onSaved` is called once the list is up to date. */
export function useUpdateTextSource(id: string, { onSaved }: { onSaved: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["update-source", id];
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey,
    mutationFn: (body: TextSourceValues) => updateContentSource({ path: { id }, body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sourcesQueryKey });
      onSaved();
      showToast("Text updated");
    },
  });

  function updateTextSource(values: TextSourceValues): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate(values);
  }

  /** Forgets the error of the last attempt. One that is running goes on. */
  function clearError(): void {
    if (error) reset();
  }

  return { updateTextSource, isPending, error: error && toShownError(error), clearError };
}
