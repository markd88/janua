import { useId } from "react";
import type { UseFormReturn } from "react-hook-form";
import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import { DialogClose } from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { TextSourceValues } from "./source-schema.js";

/** The title and text of a text source, for a dialog. Shows what is wrong with them and why saving failed. */
export function TextSourceForm({
  form: { register, handleSubmit, formState },
  submitLabel,
  isPending,
  error,
  onSubmit,
}: {
  form: UseFormReturn<TextSourceValues>;
  submitLabel: string;
  isPending: boolean;
  error: Error | null;
  onSubmit: (values: TextSourceValues) => void;
}) {
  const fieldId = useId();
  const messages = [formState.errors.name?.message, formState.errors.text?.message, error?.message].filter(
    (message) => message !== undefined,
  );

  return (
    <>
      {/* A refusal by the server is also in the error bar of the page, but the dialog covers that. */}
      {messages.map((message) => (
        <ErrorMessage key={message} message={message} />
      ))}
      <form className="grid gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="grid gap-2">
          <Label htmlFor={`${fieldId}-name`}>Title</Label>
          <Input id={`${fieldId}-name`} autoFocus required placeholder="Price list" {...register("name")} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${fieldId}-text`}>Text</Label>
          <Textarea
            id={`${fieldId}-text`}
            required
            rows={12}
            placeholder="Paste what the assistant should be able to answer from."
            {...register("text")}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isPending}>
            {submitLabel}
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </div>
      </form>
    </>
  );
}
