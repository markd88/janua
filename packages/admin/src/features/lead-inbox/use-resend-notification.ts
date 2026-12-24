import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { notifyLead } from "../../lib/api.js";
import { useToast } from "../../lib/toast.js";
import { changeShownLead, reloadLeads } from "./lead-cache.js";

/** Sends the notification about a lead again. The answer says whether that worked, and the lead shows it. */
export function useResendNotification(id: string) {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const mutationKey = ["resend-notification", id];
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: () => notifyLead({ path: { id } }),
    onSuccess: ({ lead: { notificationStatus, lastNotifyError } }) => {
      changeShownLead(queryClient, id, { notificationStatus, lastNotifyError });
      void reloadLeads(queryClient);
      showToast(notificationStatus === "sent" ? "Notification sent" : "The notification failed again");
    },
  });
  const isSending = useIsMutating({ mutationKey }) > 0;

  function resend(): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey })) mutate();
  }

  return { resend, isSending };
}
