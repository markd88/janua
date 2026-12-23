import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { BusinessInfo } from "../../lib/api.js";
import { businessInfoFormSchema, type BusinessInfoFormValues } from "./business-info-schema.js";
import { HelpTooltip } from "./help-tooltip.js";
import { useAutoSave } from "./use-auto-save.js";
import { useSaveBusinessInfo } from "./use-save-business-info.js";

const textFields: Array<{ name: keyof BusinessInfoFormValues; label: string }> = [
  { name: "businessName", label: "Business name" },
  { name: "phone", label: "Phone" },
  { name: "email", label: "Email" },
  { name: "address", label: "Address" },
  { name: "storeHours", label: "Store hours" },
];

/** Starts with the given info. Nothing is ever written into the fields after that, so typing is never overwritten. */
export function BusinessInfoForm({ businessInfo }: { businessInfo: BusinessInfo }) {
  const { customFields, ...defaultValues } = businessInfo;
  const { register, handleSubmit, getValues } = useForm<BusinessInfoFormValues>({
    resolver: zodResolver(businessInfoFormSchema),
    defaultValues,
  });
  const autoSave = useAutoSave(useSaveBusinessInfo());

  return (
    <form
      noValidate
      className="grid gap-4"
      // Reaches the form after the field's own handler, so the values already have the edit.
      onChange={() => autoSave.saveLater({ ...getValues(), customFields })}
      onSubmit={handleSubmit((values) => autoSave.saveNow({ ...values, customFields }))}
    >
      {textFields.map(({ name, label }) => (
        <div key={name} className="grid gap-2">
          <Label htmlFor={`business-info-${name}`}>{label}</Label>
          <Input id={`business-info-${name}`} {...register(name)} />
        </div>
      ))}
      <div className="grid gap-2">
        <div className="flex items-center gap-2">
          <Label htmlFor="business-info-services">Business description</Label>
          <HelpTooltip label="Business description help">
            Tell the AI about your website and business so it can answer customers accurately.
          </HelpTooltip>
        </div>
        <Textarea
          id="business-info-services"
          rows={5}
          placeholder="Describe what your business does, who you serve, and what customers can ask about."
          {...register("services")}
        />
      </div>
      <Button type="submit" className="justify-self-start">
        Save Business Info
      </Button>
      <small className="text-[0.8125rem] text-hint">Auto-saves after edits.</small>
    </form>
  );
}
