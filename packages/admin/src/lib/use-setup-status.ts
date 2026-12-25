import { useQuery } from "@tanstack/react-query";
import { unreadableResponseError } from "./api-error.js";
import { getSetupStatus, type SetupStatus } from "./api.js";
import { z } from "./zod.js";

export const setupStatusQueryKey = ["setup-status"] as const;

// Without one of them, a step would be shown as open or done without a reason.
const setupStatusSchema = z.object({
  isDismissed: z.boolean(),
  usesDefaultCredentials: z.boolean(),
  hasOwnBusinessInfo: z.boolean(),
  hasOwnKnowledge: z.boolean(),
  hasLead: z.boolean(),
  widgetOrigin: z.string().nullable(),
  allowedOrigins: z.array(z.string()),
  hasNotifications: z.boolean(),
});

/**
 * What is done of the first steps. It is asked for again when the merchant comes back to the browser tab, because some
 * steps are done in others: on the demo page and on the website.
 */
export function useSetupStatus() {
  return useQuery({
    queryKey: setupStatusQueryKey,
    queryFn: async () => readSetupStatus(await getSetupStatus()),
    meta: { isPolled: true },
    refetchOnWindowFocus: true,
  });
}

/** Throws if a field is missing. */
export function readSetupStatus(answer: SetupStatus): SetupStatus {
  if (!setupStatusSchema.safeParse(answer).success) throw unreadableResponseError();
  return answer;
}
