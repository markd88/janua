import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { FormActions } from "../../components/form-actions.js";
import { FormSection } from "../../components/form-section.js";
import type { AssistantSettingsAnswer } from "../../lib/api.js";
import type { ApiError } from "../../lib/api-error.js";
import { takeOverSaved } from "../../lib/take-over-saved.js";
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
  // What is about fields is shown there, and is settled once they are corrected.
  const failure = error && !isAboutFields(error) ? error.message : undefined;

  function submit(values: AssistantSettingsFormValues): void {
    // Copies, because the form library changes its values in place.
    const sent = structuredClone(getValues());
    save(toSettings(values), {
      onSaved: (answer) => {
        setAnswer(answer);
        takeOverSaved(form, sent, toFormValues(answer.settings));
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
      <FormActions
        isDirty={formState.isDirty}
        hasFieldErrors={Object.keys(formState.errors).length > 0}
        isSaving={isPending}
        failure={failure}
        onDiscard={discard}
      />
    </form>
  );
}

function isAboutFields({ status, message }: ApiError): boolean {
  return status === 400 && readRefusedFields(message).length > 0;
}
