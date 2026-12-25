import { useMutation, useQueryClient } from "@tanstack/react-query";
import { saveWidgetSettings, type WidgetSettings } from "../../lib/api.js";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import { storedSettingsSchema } from "./widget-settings-schema.js";

/** Marks the saves that are running. */
export const saveWidgetSettingsKey = ["save-widget-settings"] as const;

/** Saves the widget settings. No query is invalidated: the form takes over what the server saved. */
export function useSaveWidgetSettings() {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey: saveWidgetSettingsKey,
    mutationFn: sendWidgetSettings,
    onSuccess: () => showToast("Widget settings saved"),
  });

  /** `onSaved` gets the settings as the server saved them, unless the page has been left. */
  function save(settings: WidgetSettings, onSaved: (saved: WidgetSettings) => void): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (!queryClient.isMutating({ mutationKey: saveWidgetSettingsKey })) mutate(settings, { onSuccess: onSaved });
  }

  return { save, isPending, error: error && toShownError(error), forgetError: reset };
}

async function sendWidgetSettings(body: WidgetSettings): Promise<WidgetSettings> {
  const { settings } = await saveWidgetSettings({ body });
  if (!storedSettingsSchema.safeParse(settings).success) throw unreadableResponseError();
  return settings;
}
