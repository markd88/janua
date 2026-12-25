import { useIsMutating, useQuery } from "@tanstack/react-query";
import { getAssistantSettings } from "../../lib/api.js";
import { toShownError } from "../../lib/api-error.js";
import { readAssistantSettingsAnswer } from "./assistant-settings-schema.js";
import { saveAssistantSettingsKey } from "./use-save-assistant-settings.js";

/** Loads the assistant's settings, once: `answer` never changes after that, because the form takes over. */
export function useAssistantSettings() {
  // Leaving the page may have left a save running. Coming back before it is done would load the settings from before it.
  const isSaving = useIsMutating({ mutationKey: saveAssistantSettingsKey }) > 0;
  const { data, isPending, error } = useQuery({
    queryKey: ["assistant-settings"],
    queryFn: async () => readAssistantSettingsAnswer(await getAssistantSettings()),
    enabled: !isSaving,
    staleTime: Infinity,
    // Forgotten when the page is left, so that opening it again starts with what is saved then.
    gcTime: 0,
    meta: { showsOwnError: true },
  });
  return { answer: data, isPending, error: error && toShownError(error) };
}
