import { useWatch, type UseFormReturn } from "react-hook-form";
import { FieldError } from "../../components/field-error.js";
import { Button } from "../../components/ui/button.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { AssistantSettingsFormValues, PromptName } from "./assistant-settings-schema.js";

/** One prompt, with what it does and the way back to its default. */
export function PromptField({
  form,
  name,
  label,
  help,
  defaultText,
}: {
  form: UseFormReturn<AssistantSettingsFormValues>;
  name: PromptName;
  label: string;
  help: string;
  defaultText: string;
}) {
  const { control, register, setValue, setFocus, formState } = form;
  const text = useWatch({ control, name: `prompts.${name}` });
  const message = formState.errors.prompts?.[name]?.message;
  const id = `assistant-prompt-${name}`;

  function resetToDefault(): void {
    setValue(`prompts.${name}`, defaultText, { shouldDirty: true, shouldValidate: formState.isSubmitted });
    // The button is disabled now and would lose the focus.
    setFocus(`prompts.${name}`);
  }

  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <Button
          variant="outline"
          size="sm"
          className="h-auto min-h-8 shrink whitespace-normal"
          disabled={text === defaultText}
          onClick={resetToDefault}
        >
          <span>
            Reset <span className="sr-only">{label}</span> to default
          </span>
        </Button>
      </div>
      <p id={`${id}-help`} className="text-muted-foreground wrap-anywhere">
        {help}
      </p>
      {/* Above the text, which can be longer than the screen. */}
      <FieldError id={`${id}-error`} message={message} />
      <Textarea
        id={id}
        // As high as its text. A browser that cannot do that shows these rows, and scrolls.
        rows={8}
        className="field-sizing-content"
        aria-invalid={message !== undefined}
        aria-describedby={`${id}-error ${id}-help`}
        {...register(`prompts.${name}`)}
      />
    </div>
  );
}
