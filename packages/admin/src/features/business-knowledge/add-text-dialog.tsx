import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog.js";
import { textSourceSchema, type TextSourceValues } from "./source-schema.js";
import { TextSourceForm } from "./text-source-form.js";
import { useAddSource } from "./use-add-source.js";

/** The "Add text" button and its dialog. What was typed is kept until it is saved, also while the dialog is closed. */
export function AddTextDialog() {
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<TextSourceValues>({
    resolver: zodResolver(textSourceSchema),
    defaultValues: { name: "", text: "" },
  });
  const { addSource, isPending, error, clearError } = useAddSource("text", {
    onAdded: () => {
      setIsOpen(false);
      form.reset();
    },
  });

  function changeOpen(open: boolean): void {
    if (open) clearError();
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Add text</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <div className="flex items-start justify-between gap-4.5">
          <DialogTitle>Add text</DialogTitle>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        <TextSourceForm
          form={form}
          submitLabel="Add text"
          isPending={isPending}
          error={error}
          onSubmit={(values) => addSource({ type: "text", ...values })}
        />
      </DialogContent>
    </Dialog>
  );
}
