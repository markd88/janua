import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { ContentSource } from "../../lib/api.js";
import { textSourceSchema, type TextSourceValues } from "./source-schema.js";
import { useAddSource } from "./use-add-source.js";
import { useUpdateTextSource } from "./use-update-text-source.js";

/**
 * The "Add text" button and its dialog, or with a `source` its "Edit" button. A new text is kept until it is saved,
 * also while the dialog is closed. An edit starts from what is stored each time the dialog opens.
 */
export function TextSourceDialog({ source }: { source?: ContentSource }) {
  const [isOpen, setIsOpen] = useState(false);
  const { register, handleSubmit, reset, formState } = useForm<TextSourceValues>({
    resolver: zodResolver(textSourceSchema),
    defaultValues: { name: "", text: "" },
  });
  function handleSaved(): void {
    setIsOpen(false);
    reset({ name: "", text: "" });
  }
  const add = useAddSource("text", { onAdded: handleSaved });
  const update = useUpdateTextSource(source?.id ?? "", { onSaved: handleSaved });
  const { isPending, error, clearError } = source ? update : add;
  const title = source ? `Edit ${source.name}` : "Add text";
  const fieldId = `text-source-${source?.id ?? "new"}`;
  const messages = [formState.errors.name?.message, formState.errors.text?.message, error?.message].filter(
    (message) => message !== undefined,
  );

  function changeOpen(open: boolean): void {
    if (open) {
      clearError();
      if (source) reset({ name: source.name, text: source.text ?? "" });
    }
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        {source ? (
          <Button variant="ghost" size="sm" aria-label={`Edit ${source.name}`}>
            Edit
          </Button>
        ) : (
          <Button variant="outline">Add text</Button>
        )}
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <div className="flex items-start justify-between gap-4.5">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        {/* A refusal by the server is also in the error bar of the page, but the dialog covers that. */}
        {messages.map((message) => (
          <ErrorMessage key={message} message={message} />
        ))}
        <form
          className="grid gap-4"
          onSubmit={handleSubmit((values) =>
            source ? update.updateTextSource(values) : add.addSource({ type: "text", ...values }),
          )}
          noValidate
        >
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
              {source ? "Save" : "Add text"}
            </Button>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
