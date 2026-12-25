import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { saveSetupStatus } from "../../lib/api.js";
import { readSetupStatus, setupStatusQueryKey } from "../../lib/use-setup-status.js";

const mutationKey = ["hide-first-steps"];

/** Hides the first steps for good, in every browser. */
export function useHideFirstSteps() {
  const queryClient = useQueryClient();
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: async () => readSetupStatus(await saveSetupStatus({ body: { isDismissed: true } })),
    onSuccess: async (status) => {
      // An answer that is still on its way may be from before, and would bring the steps back.
      await queryClient.cancelQueries({ queryKey: setupStatusQueryKey });
      queryClient.setQueryData(setupStatusQueryKey, status);
    },
  });
  const isHiding = useIsMutating({ mutationKey }) > 0;

  function hide(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { hide, isHiding };
}
