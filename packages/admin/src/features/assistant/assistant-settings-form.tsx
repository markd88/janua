import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { FormSection } from "../../components/form-section.js";
import { Button } from "../../components/ui/button.js";
import type { AssistantSettingsAnswer } from "../../lib/api.js";
import type { ApiError } from "../../lib/api-error.js";
import {
  assistantSettingsFormSchema,
  PLACEHOLDERS,
  readRefusedFields,
  toFormValues,
  toSettings,
  type AssistantSettingsFormValues,
  type PromptName,
} from "./assistant-settings-schema.js";
import { DailyLimitField } from "./daily-limit-field.js";
import { PromptField } from "./prompt-field.js";
import { TriggerWordsField } from "./trigger-words-field.js";
import { useSaveAssistantSettings } from "./use-save-assistant-settings.js";

/** In the order in which the server joins them. */
const promptFields: { name: PromptName; label: string; help: string }[] = [
  {
    name: "system",
    label: "Role and tone",
    help: "Who the assistant is, how it speaks and how long its answers are. The default uses {{business_name}}.",
  },
  {
    name: "knowledgeInjection",
    label: "Knowledge",
    help: "Brings in what Janua knows about your business, in place of {{knowledge_context}}, which has to stay.",
  },
  {
    name: "antiHallucination",
    label: "What not to make up",
    help: "What the assistant must not invent. The default uses no placeholder.",
  },
  {
    name: "leadCapture",
    label: "Asking for contact details",
    help: "When the assistant asks visitors for their contact details. The default uses {{business_name}}.",
  },
  {
    name: "handoff",
    label: "Handing over to a person",
    help: "What the assistant says when a person has to help. The default uses no placeholder.",
  },
];

const placeholders = PLACEHOLDERS.map((name) => `{{${name}}}`);

/** Starts with what was loaded. After a save, it goes on with what the server saved. */
export function AssistantSettingsForm({ loaded }: { loaded: AssistantSettingsAnswer }) {
  const [{ settings: saved, defaults, answersToday }, setAnswer] = useState(loaded);
  const form = useForm<AssistantSettingsFormValues>({
    resolver: zodResolver(assistantSettingsFormSchema),
    defaultValues: toFormValues(loaded.settings),
  });
  const { handleSubmit, getValues, reset, setError, formState } = form;
  const { save, isPending, error, forgetError } = useSaveAssistantSettings();
  const cannotSubmit = !formState.isDirty || isPending;

  function submit(values: AssistantSettingsFormValues): void {
    // Copies, because the form library changes its values in place.
    const before = structuredClone(getValues());
    save(toSettings(values), {
      onSaved: (answer) => {
        const now = structuredClone(getValues());
        const savedValues = toFormValues(answer.settings);
        setAnswer(answer);
        reset(savedValues);
        // An edit made while the save was running is kept, as a change that is not saved yet.
        reset(keepEdits(savedValues, before, now), { keepDefaultValues: true });
      },
      onFailed: showRefusal,
    });
  }

  function showRefusal({ status, message }: ApiError): void {
    if (status !== 400) return;
    readRefusedFields(message).forEach(({ name, reason }, index) =>
      setError(name, { type: "server", message: reason }, { shouldFocus: index === 0 }),
    );
  }

  function discard(): void {
    reset();
    forgetError();
  }

  return (
    <form noValidate className="grid grid-cols-1 gap-8" onSubmit={handleSubmit(submit)}>
      <FormSection title="Daily limit">
        <DailyLimitField form={form} savedLimit={saved.dailyAnswerLimit} answersToday={answersToday} />
      </FormSection>
      <FormSection title="Words that bring up the lead form">
        <TriggerWordsField form={form} />
      </FormSection>
      <FormSection title="Prompts">
        <p className="text-muted-foreground wrap-anywhere">
          Janua fills in {placeholders.slice(0, -1).join(", ")} and {placeholders.at(-1)}. Every prompt can use them.
          Changes apply from the next message on.
        </p>
        <div className="grid grid-cols-1 gap-6">
          {promptFields.map((field) => (
            <PromptField key={field.name} form={form} defaultText={defaults.prompts[field.name]} {...field} />
          ))}
        </div>
      </FormSection>
      {/* Always in view, because the form is long. A little wider than the fields, to cover their focus ring. */}
      <div
        data-sticky-actions
        className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border bg-card px-1 py-3"
      >
        <Button type="submit" disabled={cannotSubmit}>
          Save
        </Button>
        <Button
          variant="outline"
          className="h-auto min-h-9 shrink whitespace-normal"
          disabled={cannotSubmit}
          onClick={discard}
        >
          Discard changes
        </Button>
        {/* The error bar has the message too, but at the top of the page. */}
        {error ? (
          <p className="text-destructive">{describeFailure(error)}</p>
        ) : formState.isDirty ? (
          <p className="text-muted-foreground">You have unsaved changes.</p>
        ) : null}
      </div>
    </form>
  );
}

function describeFailure({ status, message }: ApiError): string {
  const isAtFields = status === 400 && readRefusedFields(message).length > 0;
  return isAtFields ? "Not saved. Check the fields marked in red." : `Not saved: ${message}`;
}

/** What was saved, with every field that changed between `before` and `now` as it is now. */
function keepEdits(
  saved: AssistantSettingsFormValues,
  before: AssistantSettingsFormValues,
  now: AssistantSettingsFormValues,
): AssistantSettingsFormValues {
  const pick = <T,>(savedValue: T, valueBefore: T, valueNow: T): T =>
    JSON.stringify(valueBefore) === JSON.stringify(valueNow) ? savedValue : valueNow;
  const prompts = { ...saved.prompts };
  for (const { name } of promptFields) {
    prompts[name] = pick(saved.prompts[name], before.prompts[name], now.prompts[name]);
  }
  return {
    prompts,
    triggerWords: pick(saved.triggerWords, before.triggerWords, now.triggerWords),
    dailyAnswerLimit: pick(saved.dailyAnswerLimit, before.dailyAnswerLimit, now.dailyAnswerLimit),
  };
}
