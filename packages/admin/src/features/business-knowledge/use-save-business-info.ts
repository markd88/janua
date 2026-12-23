import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateBusinessInfo, type BusinessInfo } from "../../lib/api.js";
import { sessionQueryKey, type Session } from "../../lib/session.js";
import { useToast } from "../../lib/toast.js";

/** Marks the saves that are running. */
export const saveBusinessInfoKey = ["save-business-info"] as const;

// Browsers refuse a `keepalive` request with more than 64 KiB. A character takes at most 3 bytes.
const MAX_KEEPALIVE_LENGTH = 20_000;

/** Returns a function that saves the business info. It never rejects: the error bar shows a failure. */
export function useSaveBusinessInfo(): (businessInfo: BusinessInfo) => Promise<void> {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const { mutateAsync } = useMutation({
    mutationKey: saveBusinessInfoKey,
    mutationFn: (body: BusinessInfo) =>
      // Lets the request finish when the browser closes the page.
      updateBusinessInfo({ body, keepalive: JSON.stringify(body).length <= MAX_KEEPALIVE_LENGTH }),
    onSuccess: () => showToast("Business info saved"),
  });

  return async (businessInfo) => {
    // The session may have ended while this save was waiting. It would only be refused.
    if (queryClient.getQueryData<Session>(sessionQueryKey) === "signed-out") return;
    await mutateAsync(businessInfo).catch(() => undefined);
  };
}
