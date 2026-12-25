import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteContentSource } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import { sourcesQueryKey } from "../../lib/use-sources.js";

/**
 * Deletes a source. `onDeleted` is called as soon as the server has done that, `isDeleting` lasts until the list is up
 * to date.
 */
export function useDeleteSource(id: string, { onDeleted }: { onDeleted: () => void }) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["delete-source", id];
  const { mutate, error, reset } = useMutation({
    mutationKey,
    mutationFn: () => deleteContentSource({ path: { id } }),
    onSuccess: async () => {
      onDeleted();
      await queryClient.invalidateQueries({ queryKey: sourcesQueryKey });
      showToast("Source deleted");
    },
  });
  const isDeleting = useIsMutating({ mutationKey }) > 0;

  function deleteSource(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  /** Forgets the error of the last attempt. One that is running goes on. */
  function clearError(): void {
    if (error) reset();
  }

  return { deleteSource, isDeleting, error: error && toShownError(error), clearError };
}
