import { Card } from "../../components/card.js";
import { ErrorMessage } from "../../components/error-message.js";
import { AssistantSettingsForm } from "./assistant-settings-form.js";
import { useAssistantSettings } from "./use-assistant-settings.js";

/** How the assistant behaves: its limit per day, the words that bring up the lead form, and its prompts. */
export function AssistantPage() {
  const { answer, isPending, error } = useAssistantSettings();

  return (
    <Card title="Assistant">
      {isPending ? <p className="text-muted-foreground">Loading the assistant's settings...</p> : null}
      {/* Here and not in the error bar, where the next request that succeeds would clear it. */}
      {error ? <ErrorMessage message={error.message} /> : null}
      {answer ? <AssistantSettingsForm loaded={answer} /> : null}
    </Card>
  );
}
