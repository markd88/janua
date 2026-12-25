import { XIcon } from "lucide-react";
import { useRef } from "react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { FieldError } from "../../components/field-error.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { MAX_WORDS, type AssistantSettingsFormValues } from "./assistant-settings-schema.js";

/** The words in a visitor's message that bring up the lead form. */
export function TriggerWordsField({ form }: { form: UseFormReturn<AssistantSettingsFormValues> }) {
  const { control, register, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: "triggerWords" });
  const group = useRef<HTMLDivElement>(null);
  const errors = formState.errors.triggerWords;

  function removeWord(index: number): void {
    remove(index);
    // The button that had the focus is gone. Without this, the keyboard would start again at the top of the page.
    group.current?.focus();
  }

  return (
    <div
      ref={group}
      role="group"
      aria-label="Words"
      aria-describedby="assistant-words-error assistant-words-help"
      tabIndex={-1}
      className="grid grid-cols-1 gap-3 outline-none"
    >
      <p id="assistant-words-help" className="text-muted-foreground">
        The form also appears when the assistant sees that a visitor wants to be contacted. A word counts inside another
        word too: "book" also finds "Facebook".
      </p>
      <div className="grid grid-cols-1 items-start gap-x-4 gap-y-2 min-[700px]:grid-cols-2">
        {fields.map(({ id }, index) => {
          const message = errors?.[index]?.text?.message;
          const errorId = `assistant-word-${index}-error`;
          return (
            <div key={id} className="grid grid-cols-1 gap-2">
              <div className="flex items-center gap-2">
                <Input
                  aria-label={`Word ${index + 1}`}
                  aria-invalid={message !== undefined}
                  aria-describedby={errorId}
                  // Any of them can be the one that repeats another, so the whole list is checked again.
                  {...register(`triggerWords.${index}.text`, { deps: "triggerWords" })}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove word ${index + 1}`}
                  onClick={() => removeWord(index)}
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </Button>
              </div>
              <FieldError id={errorId} message={message} />
            </div>
          );
        })}
      </div>
      {/* About the whole list. The form library has it in `root` or not, depending on what was checked last. */}
      <FieldError id="assistant-words-error" message={errors?.root?.message ?? errors?.message} />
      {fields.length < MAX_WORDS ? (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => append({ text: "" })}>
          Add word
        </Button>
      ) : null}
    </div>
  );
}
