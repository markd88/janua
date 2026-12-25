import type { UseFormReturn } from "react-hook-form";
import { FieldError } from "../../components/field-error.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import type { AssistantSettingsFormValues } from "./assistant-settings-schema.js";

/** How many messages are answered on a day. `savedLimit` is the one in use, which `answersToday` counts towards. */
export function DailyLimitField({
  form,
  savedLimit,
  answersToday,
}: {
  form: UseFormReturn<AssistantSettingsFormValues>;
  savedLimit: number | null;
  answersToday: number;
}) {
  const message = form.formState.errors.dailyAnswerLimit?.message;

  return (
    <div className="grid grid-cols-1 gap-2">
      <Label htmlFor="assistant-limit">Answers per day</Label>
      <Input
        id="assistant-limit"
        className="max-w-40"
        inputMode="numeric"
        autoComplete="off"
        placeholder="No limit"
        aria-invalid={message !== undefined}
        aria-describedby="assistant-limit-error assistant-limit-help"
        {...form.register("dailyAnswerLimit")}
      />
      <FieldError id="assistant-limit-error" message={message} />
      <p>{describeUse(answersToday, savedLimit)}</p>
      <p id="assistant-limit-help" className="text-muted-foreground">
        When it is reached, visitors see the lead form instead of an answer. Leave it empty for no limit.
      </p>
    </div>
  );
}

function describeUse(answersToday: number, limit: number | null): string {
  const count = answersToday.toLocaleString("en-US");
  if (limit === null) return `${count} ${answersToday === 1 ? "answer" : "answers"} today. There is no limit.`;
  return `${count} of ${limit.toLocaleString("en-US")} answers today. The count starts again at 00:00 UTC.`;
}
