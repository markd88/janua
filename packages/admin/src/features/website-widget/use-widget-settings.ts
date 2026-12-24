import { useIsMutating, useQuery } from "@tanstack/react-query";
import { getWidgetSettings, type GetWidgetSettingsResponse } from "../../lib/api.js";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { saveWidgetSettingsKey } from "./use-save-widget-settings.js";
import { storedSettingsSchema } from "./widget-settings-schema.js";

/**
 * Loads the saved widget settings, once: `settings` never changes after that, because the form takes over.
 * `siteName` is the title of the widget. The server makes it from the business name.
 */
export function useWidgetSettings() {
  // Leaving the page may have left a save running. Coming back before it is done would load the settings from before it.
  const isSaving = useIsMutating({ mutationKey: saveWidgetSettingsKey }) > 0;
  const { data, isPending, error } = useQuery({
    queryKey: ["widget-settings"],
    queryFn: fetchWidgetSettings,
    enabled: !isSaving,
    staleTime: Infinity,
    // Forgotten when the page is left, so that opening it again starts with what is saved then.
    gcTime: 0,
    meta: { showsOwnError: true },
  });
  return { settings: data?.settings, siteName: data?.siteName, isPending, error: error && toShownError(error) };
}

async function fetchWidgetSettings(): Promise<GetWidgetSettingsResponse> {
  const answer = await getWidgetSettings();
  if (!storedSettingsSchema.safeParse(answer.settings).success) throw unreadableResponseError();
  return answer;
}
