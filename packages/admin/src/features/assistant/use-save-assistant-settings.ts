import { useMutation, useQueryClient } from "@tanstack/react-query";
import { saveAssistantSettings, type AssistantSettings, type AssistantSettingsAnswer } from "../../lib/api.js";
import { ApiError, toShownError } from "../../lib/api-error.js";
import { useToast } from "../../lib/toast.js";
import { readAssistantSettingsAnswer } from "./assistant-settings-schema.js";

/** Marks the saves that are running. */
export const saveAssistantSettingsKey = ["save-assistant-settings"] as const;

/**
 * Saves the assistant's settings. No query is invalidated: the form takes over what the server saved. A failure is also
 * in the error bar, for a merchant who has left the page meanwhile, and says there what failed. The form gets the reason.
 */
export function useSaveAssistantSettings() {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey: saveAssistantSettingsKey,
    mutationFn: async (body: AssistantSettings) => {
      try {
        return readAssistantSettingsAnswer(await saveAssistantSettings({ body }));
      } catch (error) {
        throw describeFailure(error);
      }
    },
    onSuccess: () => showToast("Assistant settings saved"),
  });

  /** Calls `onSaved` with the server's answer, or `onFailed`, unless the page has been left. */
  function save(
    settings: AssistantSettings,
    { onSaved, onFailed }: { onSaved: (answer: AssistantSettingsAnswer) => void; onFailed: (error: ApiError) => void },
  ): void {
    // The button is disabled a moment after a click, which can be too late for a second one.
    if (queryClient.isMutating({ mutationKey: saveAssistantSettingsKey })) return;
    mutate(settings, { onSuccess: onSaved, onError: (error) => onFailed(readReason(error)) });
  }

  return { save, isPending, error: error && readReason(error), forgetError: reset };
}

/** Says what failed, because the error bar can be on another page by then. */
function describeFailure(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  // Without a usable answer, nobody knows whether the server saved them.
  const outcome = error.status === 0 ? "may not have been saved" : "could not be saved";
  const message = `The assistant's settings ${outcome}: ${error.message}`;
  return new ApiError(error.status, error.code, message, { cause: error });
}

/** The error that `describeFailure` was given. */
function readReason(error: ApiError): ApiError {
  return error.cause instanceof ApiError ? error.cause : toShownError(error);
}
