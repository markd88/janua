import { useQuery } from "@tanstack/react-query";
import { getLeadNotifications, type LeadNotifications } from "../../lib/api.js";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { z } from "../../lib/zod.js";

export const leadNotificationsQueryKey = ["lead-notifications"] as const;

// Without a kind that it knows, the dialog would go on saying that it is loading.
const leadNotificationsSchema = z.object({
  kind: z.enum(["none", "slack", "discord", "webhook"]),
  hasWebhook: z.boolean(),
  webhookHint: z.string().nullable(),
});

/** Where new leads are sent. The component shows the error, because its dialog covers the error bar. */
export function useLeadNotifications() {
  const { data, error } = useQuery({
    queryKey: leadNotificationsQueryKey,
    queryFn: async () => readLeadNotifications(await getLeadNotifications()),
    meta: { showsOwnError: true },
  });
  return { notifications: data, error: error && toShownError(error) };
}

/** Checks an answer and returns only the fields that are known, so that nothing else gets into the cache. */
export function readLeadNotifications(answer: LeadNotifications): LeadNotifications {
  const { data } = leadNotificationsSchema.safeParse(answer);
  if (!data) throw unreadableResponseError();
  return data;
}
