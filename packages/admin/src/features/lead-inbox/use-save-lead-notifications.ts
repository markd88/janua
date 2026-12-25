import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { saveLeadNotifications } from "../../lib/api.js";
import { ApiError, toShownError } from "../../lib/api-error.js";
import { setupStatusQueryKey } from "../../lib/use-setup-status.js";
import { reloadLeads } from "../../lib/lead-cache.js";
import { leadNotificationsQueryKey, readLeadNotifications } from "./use-lead-notifications.js";

const mutationKey = ["save-lead-notifications"];

type Save = { isRemoval: boolean; onSaved: () => void };

/**
 * Sets the address that new leads are sent to, or removes it with `null`. The address is a secret, and TanStack Query
 * keeps what a mutation was called with. So the mutation is not given the address, and takes it from `address` once.
 * A failure is also in the error bar, for a merchant who has closed the dialog meanwhile.
 */
export function useSaveLeadNotifications() {
  const queryClient = useQueryClient();
  const address = useRef<string | null>(null);
  const { mutate, error, reset } = useMutation({
    mutationKey,
    mutationFn: async ({ isRemoval }: Save) => {
      const webhookUrl = address.current;
      address.current = null;
      try {
        return readLeadNotifications(await saveLeadNotifications({ body: { webhookUrl } }));
      } catch (error) {
        throw describeFailure(error, isRemoval);
      }
    },
    onSuccess: async (notifications, { isRemoval, onSaved }) => {
      // An answer that is still on its way may be from before the save.
      await queryClient.cancelQueries({ queryKey: leadNotificationsQueryKey });
      // Before the new state is shown, which takes the button that removed the address off the page.
      onSaved();
      queryClient.setQueryData(leadNotificationsQueryKey, notifications);
      // Whether there is an address is one of the first steps.
      void queryClient.invalidateQueries({ queryKey: setupStatusQueryKey });
      // Leads that were waiting to be sent no longer are.
      if (isRemoval) void reloadLeads(queryClient);
    },
  });
  // Also a save that was started before the dialog was closed and opened again.
  const isPending = useIsMutating({ mutationKey }) > 0;

  function save(webhookUrl: string | null, onSaved: () => void): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (queryClient.isMutating({ mutationKey })) return;
    address.current = webhookUrl;
    mutate({ isRemoval: webhookUrl === null, onSaved });
  }

  return { save, isPending, error: error && toShownError(error), reset };
}

/** Says what failed, because the error bar shows the message without the dialog. */
function describeFailure(error: unknown, isRemoval: boolean): unknown {
  if (!(error instanceof ApiError)) return error;
  const outcome = isRemoval ? "removed" : "saved";
  // Without a usable answer, nobody knows whether the server did it.
  if (error.status === 0) {
    const message = `Janua could not confirm that the address was ${outcome}. Open Notifications to check.`;
    return new ApiError(0, error.code, message, { cause: error });
  }
  // The server puts the name of the field first, which means nothing to a merchant.
  const reason = error.message.replace(/^webhookUrl: /, "");
  const message = `The address for leads could not be ${outcome}: ${reason}`;
  return new ApiError(error.status, error.code, message, { cause: error });
}
