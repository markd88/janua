import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
import { FormActions } from "../../components/form-actions.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { WidgetSettings } from "../../lib/api.js";
import { takeOverSaved } from "../../lib/take-over-saved.js";
import { ColorField } from "./color-field.js";
import { FieldError } from "../../components/field-error.js";
import { FormSection } from "../../components/form-section.js";
import { LeadFormFields } from "./lead-form-fields.js";
import { RadioField } from "./radio-field.js";
import { SuggestedQuestionsField } from "./suggested-questions-field.js";
import { useSaveWidgetSettings } from "./use-save-widget-settings.js";
import {
  toFormValues,
  toSettings,
  widgetSettingsFormSchema,
  type WidgetSettingsFormValues,
} from "./widget-settings-schema.js";

const positions = [
  { value: "bottom-right", label: "Right" },
  { value: "bottom-left", label: "Left" },
];

const themes = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Starts with the saved settings. `onChange` gets what the form holds after every change, valid or not. */
export function WidgetSettingsForm({
  savedSettings,
  onChange,
}: {
  savedSettings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}) {
  const form = useForm<WidgetSettingsFormValues>({
    resolver: zodResolver(widgetSettingsFormSchema),
    defaultValues: toFormValues(savedSettings),
  });
  const { control, register, handleSubmit, getValues, reset, formState } = form;
  const { save, isPending, error, forgetError } = useSaveWidgetSettings();
  // Stays the same object until a value changes.
  const settings = useWatch({ control, compute: toSettings });
  const greetingError = formState.errors.greeting?.message;

  useEffect(() => onChange(settings), [settings, onChange]);

  function submit(values: WidgetSettingsFormValues): void {
    // A copy, because the form library changes its values in place.
    const sent = structuredClone(getValues());
    save(toSettings(values), (saved) => takeOverSaved(form, sent, toFormValues(saved)));
  }

  function discard(): void {
    reset();
    forgetError();
  }

  return (
    <form noValidate className="grid gap-8" onSubmit={handleSubmit(submit)}>
      <FormSection title="Appearance">
        <ColorField form={form} />
        <RadioField label="Position" options={positions} field={register("position")} />
        <RadioField label="Theme" options={themes} field={register("darkMode")} />
      </FormSection>
      <FormSection title="First message">
        <div className="grid gap-2">
          <Label htmlFor="widget-greeting">Greeting</Label>
          <Textarea
            id="widget-greeting"
            rows={3}
            aria-invalid={greetingError !== undefined}
            aria-describedby="widget-greeting-error"
            {...register("greeting")}
          />
          <FieldError id="widget-greeting-error" message={greetingError} />
        </div>
        <SuggestedQuestionsField form={form} />
      </FormSection>
      <FormSection title="Lead form">
        <LeadFormFields form={form} />
      </FormSection>
      <FormSection title="Footer">
        <label className="flex cursor-pointer items-center gap-2">
          <Checkbox {...register("showBranding")} />
          Show "Powered by Janua"
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <Checkbox {...register("showSources")} />
          Link the pages an answer is based on
        </label>
      </FormSection>
      <FormActions
        isDirty={formState.isDirty}
        hasFieldErrors={Object.keys(formState.errors).length > 0}
        isSaving={isPending}
        failure={error?.message}
        onDiscard={discard}
      />
    </form>
  );
}
