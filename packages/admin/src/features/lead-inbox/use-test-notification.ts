import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { testLeadNotification } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";

const mutationKey = ["test-notification"];

/**
 * Sends a sample lead. `result` says whether it arrived, `error` why the server did not try. `reset` forgets both, also
 * those of a test that is still running.
 */
export function useTestNotification() {
  const queryClient = useQueryClient();
  const { mutate, data, error, reset } = useMutation({
    mutationKey,
    mutationFn: () => testLeadNotification(),
    meta: { showsOwnError: true },
  });
  const isSending = useIsMutating({ mutationKey }) > 0;

  function sendTest(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { sendTest, isSending, result: data, error: error && toShownError(error), reset };
}
