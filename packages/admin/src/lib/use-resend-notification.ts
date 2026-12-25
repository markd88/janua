import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { toShownError } from "./api-error.js";
import { notifyLead } from "./api.js";
import { useToast } from "./toast.js";
import { changeShownLead, reloadLeads, removeShownDelivery } from "./lead-cache.js";

/**
 * Sends the notification about a lead again. The answer says whether that worked, and the lead shows it: `hasFailedAgain`
 * is about the last answer. With `showsOwnError`, the caller has to show the `error` of a request that was refused.
 */
export function useResendNotification(id: string, { showsOwnError = false }: { showsOwnError?: boolean } = {}) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["resend-notification", id];
  const { mutate, data, error } = useMutation({
    mutationKey,
    mutationFn: () => notifyLead({ path: { id } }),
    onSuccess: ({ lead: { notificationStatus, lastNotifyError } }) => {
      changeShownLead(queryClient, id, { notificationStatus, lastNotifyError });
      if (notificationStatus !== "failed") removeShownDelivery(queryClient, id);
      void reloadLeads(queryClient);
      showToast(notificationStatus === "sent" ? "Notification sent" : "The notification failed again");
    },
    meta: { showsOwnError },
  });
  const isSending = useIsMutating({ mutationKey }) > 0;

  function resend(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  const hasFailedAgain = data?.lead.notificationStatus === "failed";
  return { resend, isSending, hasFailedAgain, error: error && toShownError(error) };
}
