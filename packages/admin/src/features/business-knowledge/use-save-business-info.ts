import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateBusinessInfo, type BusinessInfo } from "../../lib/api.js";
import { isSignedOut } from "../../lib/session.js";
import { useToast } from "../../lib/toast.js";
import { setupStatusQueryKey } from "../../lib/use-setup-status.js";
import { sourcesQueryKey } from "../../lib/use-sources.js";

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
    onSuccess: () => {
      showToast("Business info saved");
      // Whether the demo is left out of answers depends on the business info. Not waited for: it is not part of saving.
      void queryClient.invalidateQueries({ queryKey: sourcesQueryKey });
      // The first steps may be on the page already: leaving this one saves what was typed last.
      void queryClient.invalidateQueries({ queryKey: setupStatusQueryKey });
    },
  });

  return async (businessInfo) => {
    // The session may have ended while this save was waiting. It would only be refused.
    if (isSignedOut(queryClient)) return;
    await mutateAsync(businessInfo).catch(() => undefined);
  };
}
