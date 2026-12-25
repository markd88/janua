import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { saveLeadNotifications } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { reloadLeads } from "./lead-cache.js";
import { leadNotificationsQueryKey, readLeadNotifications } from "./use-lead-notifications.js";

const mutationKey = ["save-lead-notifications"];

type Save = { webhookUrl: string | null; onSaved: () => void };

/**
 * Sets the address that new leads are sent to, or removes it with `null`. The address is a secret, and TanStack Query
 * keeps what a mutation was called with. So it is forgotten after a success, and after a failure once the dialog closes.
 */
export function useSaveLeadNotifications() {
  const queryClient = useQueryClient();
  const { mutate, error, reset } = useMutation({
    mutationKey,
    mutationFn: async ({ webhookUrl }: Save) =>
      readLeadNotifications(await saveLeadNotifications({ body: { webhookUrl } })),
    gcTime: 0,
    meta: { showsOwnError: true },
    onSuccess: async (notifications, { webhookUrl, onSaved }) => {
      // An answer that is still on its way may be from before the save.
      await queryClient.cancelQueries({ queryKey: leadNotificationsQueryKey });
      reset();
      // Before the new state is shown, which takes the button that removed the address off the page.
      onSaved();
      queryClient.setQueryData(leadNotificationsQueryKey, notifications);
      // Leads that were waiting to be sent no longer are.
      if (webhookUrl === null) void reloadLeads(queryClient);
    },
  });
  // Also a save that was started before the dialog was closed and opened again.
  const isPending = useIsMutating({ mutationKey }) > 0;

  function save(webhookUrl: string | null, onSaved: () => void): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate({ webhookUrl, onSaved });
  }

  return { save, isPending, error: error && toShownError(error) };
}
