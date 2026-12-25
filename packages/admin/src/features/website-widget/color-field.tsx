import { useState } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { FieldError } from "../../components/field-error.js";
import { isColor, type WidgetSettingsFormValues } from "./widget-settings-schema.js";

/** The brand colour, as the browser's colour input and as text. The text is the field of the form. */
export function ColorField({ form }: { form: UseFormReturn<WidgetSettingsFormValues> }) {
  const { control, register, setValue, formState } = form;
  const color = useWatch({ control, name: "color" });
  // A colour input cannot show half a colour, so it keeps the last whole one while the merchant types.
  const [pickedColor, setPickedColor] = useState(color);
  if (color !== pickedColor && isColor(color)) setPickedColor(color);
  const message = formState.errors.color?.message;

  return (
    <div className="grid gap-2">
      <Label htmlFor="widget-color">Brand colour</Label>
      <div className="flex gap-2">
        <Input
          type="color"
          aria-label="Pick the brand colour"
          className="w-12 shrink-0 cursor-pointer p-1"
          value={pickedColor.toLowerCase()}
          onChange={(event) =>
            setValue("color", event.target.value.toUpperCase(), {
              shouldDirty: true,
              shouldValidate: formState.isSubmitted,
            })
          }
        />
        <Input
          id="widget-color"
          className="max-w-32"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={message !== undefined}
          aria-describedby="widget-color-error"
          {...register("color")}
        />
      </div>
      <FieldError id="widget-color-error" message={message} />
    </div>
  );
}
