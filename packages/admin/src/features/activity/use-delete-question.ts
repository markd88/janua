import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, toShownError } from "../../lib/api-error.js";
import { deleteUnansweredQuestion } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { unansweredQuestionsQueryKey } from "./use-unanswered-questions.js";

/**
 * Deletes a question. `isDeleting` lasts until the list is up to date. The row has to show the `error`: the error bar
 * is far above it.
 */
export function useDeleteQuestion(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["delete-question", id];
  const { mutate, isPending, error } = useMutation({
    mutationKey,
    mutationFn: async () => {
      try {
        await deleteUnansweredQuestion({ path: { id } });
      } catch (cause) {
        // Already deleted, in another tab or because its 30 days are over.
        if (!(cause instanceof ApiError && cause.status === 404)) throw cause;
      }
    },
    onSuccess: async () => {
      showToast("Question deleted");
      await queryClient.invalidateQueries({ queryKey: unansweredQuestionsQueryKey });
    },
    meta: { showsOwnError: true },
  });

  function deleteQuestion(): void {
    // The button says that it is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { deleteQuestion, isDeleting: isPending, error: error && toShownError(error) };
}
