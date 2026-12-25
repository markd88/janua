import { XIcon } from "lucide-react";
import { useRef } from "react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { FieldError } from "../../components/field-error.js";
import { MAX_QUESTIONS, type WidgetSettingsFormValues } from "./widget-settings-schema.js";

/** The questions a visitor can click instead of typing. */
export function SuggestedQuestionsField({ form }: { form: UseFormReturn<WidgetSettingsFormValues> }) {
  const { control, register, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: "suggestedQuestions" });
  const group = useRef<HTMLDivElement>(null);
  const errors = formState.errors.suggestedQuestions;

  function removeQuestion(index: number): void {
    remove(index);
    // The button that had the focus is gone. Without this, the keyboard would start again at the top of the page.
    group.current?.focus();
  }

  return (
    <div
      ref={group}
      role="group"
      aria-labelledby="widget-questions-label"
      aria-describedby="widget-questions-error"
      tabIndex={-1}
      className="grid gap-2 outline-none"
    >
      <span id="widget-questions-label" className="text-[0.84375rem] leading-none font-medium text-muted-foreground">
        Suggested questions (up to {MAX_QUESTIONS})
      </span>
      {fields.map(({ id }, index) => {
        const message = errors?.[index]?.text?.message;
        const errorId = `widget-question-${index}-error`;
        return (
          <div key={id} className="grid gap-2">
            <div className="flex items-center gap-2">
              <Input
                aria-label={`Question ${index + 1}`}
                placeholder="What are your prices?"
                aria-invalid={message !== undefined}
                aria-describedby={errorId}
                // Any of them can be the one that repeats another, so the whole list is checked again.
                {...register(`suggestedQuestions.${index}.text`, { deps: "suggestedQuestions" })}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove question ${index + 1}`}
                onClick={() => removeQuestion(index)}
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Button>
            </div>
            <FieldError id={errorId} message={message} />
          </div>
        );
      })}
      {/* About the whole list. The form library has it in `root` or not, depending on what was checked last. */}
      <FieldError id="widget-questions-error" message={errors?.root?.message ?? errors?.message} />
      {fields.length < MAX_QUESTIONS ? (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => append({ text: "" })}>
          Add question
        </Button>
      ) : null}
    </div>
  );
}
