import { useQuery } from "@tanstack/react-query";
import { getLeadNotifications, type LeadNotifications } from "../../lib/api.js";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { z } from "../../lib/zod.js";

// Without a kind that it knows, the dialog would go on saying that it is loading.
const leadNotificationsSchema = z.object({ kind: z.enum(["none", "slack", "discord", "webhook"]) });

/** Where new leads are sent. The component shows the error, because its dialog covers the error bar. */
export function useLeadNotifications() {
  const { data, error } = useQuery({
    queryKey: ["lead-notifications"],
    queryFn: fetchLeadNotifications,
    meta: { showsOwnError: true },
  });
  return { kind: data?.kind, error: error && toShownError(error) };
}

async function fetchLeadNotifications(): Promise<LeadNotifications> {
  const notifications = await getLeadNotifications();
  if (!leadNotificationsSchema.safeParse(notifications).success) throw unreadableResponseError();
  return notifications;
}
