import { useIsMutating, useQuery } from "@tanstack/react-query";
import { getBusinessInfo, type BusinessInfo } from "../../lib/api.js";
import { unreadableResponseError } from "../../lib/api-error.js";
import { businessInfoSchema } from "./business-info-schema.js";
import { saveBusinessInfoKey } from "./use-save-business-info.js";

/**
 * Loads the stored business info. `data` never changes after that, because the form takes over from there.
 * `isPending` is false after loading has failed.
 */
export function useBusinessInfo() {
  // Leaving the page may have started a save. Coming back before it is done would load the info from before it.
  const isSaving = useIsMutating({ mutationKey: saveBusinessInfoKey }) > 0;
  return useQuery({
    queryKey: ["business-info"],
    queryFn: fetchBusinessInfo,
    enabled: !isSaving,
    staleTime: Infinity,
    // Forgotten when the page is left, so that opening it again starts with what is stored then.
    gcTime: 0,
  });
}

async function fetchBusinessInfo(): Promise<BusinessInfo> {
  const { businessInfo } = await getBusinessInfo();
  // Saving sends everything back, so a missing field would be lost.
  if (!businessInfoSchema.safeParse(businessInfo).success) throw unreadableResponseError();
  return businessInfo;
}
