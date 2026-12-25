import { useMutation, useQueryClient } from "@tanstack/react-query";
import { saveAssistantSettings, type AssistantSettings, type AssistantSettingsAnswer } from "../../lib/api.js";
import { toShownError, type ApiError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import { readAssistantSettingsAnswer } from "./assistant-settings-schema.js";

/** Marks the saves that are running. */
export const saveAssistantSettingsKey = ["save-assistant-settings"] as const;

/** Saves the assistant's settings. No query is invalidated: the form takes over what the server saved. */
export function useSaveAssistantSettings() {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey: saveAssistantSettingsKey,
    mutationFn: async (body: AssistantSettings) => readAssistantSettingsAnswer(await saveAssistantSettings({ body })),
    onSuccess: () => showToast("Assistant settings saved"),
  });

  /** Calls `onSaved` with the server's answer, or `onFailed`, unless the page has been left. */
  function save(
    settings: AssistantSettings,
    { onSaved, onFailed }: { onSaved: (answer: AssistantSettingsAnswer) => void; onFailed: (error: ApiError) => void },
  ): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (queryClient.isMutating({ mutationKey: saveAssistantSettingsKey })) return;
    mutate(settings, { onSuccess: onSaved, onError: onFailed });
  }

  return { save, isPending, error: error && toShownError(error), forgetError: reset };
}
