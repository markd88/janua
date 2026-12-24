import { useQuery } from "@tanstack/react-query";
import { getLeadNotifications } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";

/** Where new leads are sent. The component shows the error, because its dialog covers the error bar. */
export function useLeadNotifications() {
  const { data, error } = useQuery({
    queryKey: ["lead-notifications"],
    queryFn: () => getLeadNotifications(),
    meta: { showsOwnError: true },
  });
  return { kind: data?.kind, error: error && toShownError(error) };
}
