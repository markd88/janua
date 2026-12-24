import { useWatch, type UseFormReturn } from "react-hook-form";
import { Checkbox } from "../../components/ui/checkbox.js";
import { FieldError } from "./field-error.js";
import type { WidgetSettingsFormValues } from "./widget-settings-schema.js";

const leadFields = [
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "company", label: "Company" },
] as const;

const rowClass = "grid grid-cols-[5rem_4rem_1fr] items-center gap-3";

/** What the lead form asks a visitor for. */
export function LeadFormFields({ form }: { form: UseFormReturn<WidgetSettingsFormValues> }) {
  const { control, register, setValue, formState } = form;
  const leadForm = useWatch({ control, name: "leadForm" });

  return (
    <div className="grid gap-3">
      <div className={rowClass}>
        <span className="font-medium">Name</span>
        <span className="col-span-2 text-muted-foreground">Always asked</span>
      </div>
      {leadFields.map(({ key, label }) => (
        <div key={key} role="group" aria-labelledby={`widget-lead-${key}`} className={rowClass}>
          <span id={`widget-lead-${key}`} className="font-medium">
            {label}
          </span>
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              {...register(`leadForm.${key}.enabled`, {
                // The error about email and phone belongs to the whole lead form, so that is checked again too.
                deps: "leadForm",
                onChange: (event: { target: { checked: boolean } }) => {
                  if (!event.target.checked) setValue(`leadForm.${key}.required`, false, { shouldDirty: true });
                },
              })}
            />
            Ask
          </label>
          <label className="flex cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed has-disabled:text-hint">
            <Checkbox {...register(`leadForm.${key}.required`)} disabled={!leadForm[key].enabled} />
            Required
          </label>
        </div>
      ))}
      <FieldError
        id="widget-lead-form-error"
        message={formState.errors.leadForm?.root?.message ?? formState.errors.leadForm?.message}
      />
    </div>
  );
}
