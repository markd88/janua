import { useId } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { Radio } from "../../components/ui/radio.js";

/** A choice between a few options that are all visible. `field` is what `register` returns. */
export function RadioField({
  label,
  options,
  field,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  field: UseFormRegisterReturn;
}) {
  const labelId = useId();
  return (
    <div role="radiogroup" aria-labelledby={labelId} className="grid gap-2">
      <span id={labelId} className="text-[0.84375rem] leading-none font-medium text-muted-foreground">
        {label}
      </span>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-2">
            <Radio value={option.value} {...field} />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}
