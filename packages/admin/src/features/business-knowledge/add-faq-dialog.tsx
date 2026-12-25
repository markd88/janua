import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import { faqSchema, type FaqValues } from "./faq-schema.js";
import { useAddFaq } from "./use-add-faq.js";

/**
 * The "Add FAQ" button and its dialog. The text is kept until it is saved, also while the dialog is closed. If there is
 * a `newQuestion` when it appears, the dialog is open and has it.
 */
export function AddFaqDialog({
  newQuestion,
  showFirstPage,
}: {
  newQuestion: string | undefined;
  showFirstPage: () => Promise<void>;
}) {
  const [isOpen, setIsOpen] = useState(newQuestion !== undefined);
  const { register, handleSubmit, reset } = useForm<FaqValues>({
    resolver: zodResolver(faqSchema),
    defaultValues: { question: newQuestion ?? "", answer: "" },
  });
  const { addFaq, isPending, error, clearError } = useAddFaq({
    showFirstPage,
    onAdded: () => {
      setIsOpen(false);
      reset({ question: "", answer: "" });
    },
  });

  function changeOpen(open: boolean): void {
    if (open) clearError();
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button>Add FAQ</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <div className="flex items-start justify-between gap-4.5">
          <DialogTitle>Add FAQ</DialogTitle>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        {/* Also in the error bar of the page, but the dialog covers that. */}
        {error ? <ErrorMessage message={error.message} /> : null}
        <form className="grid gap-4" onSubmit={handleSubmit((values) => addFaq(values))}>
          <div className="grid gap-2">
            <Label htmlFor="new-faq-question">Question</Label>
            <Input
              id="new-faq-question"
              autoFocus
              required
              placeholder="Do you offer same-day appointments?"
              {...register("question")}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="new-faq-answer">Answer</Label>
            <Textarea
              id="new-faq-answer"
              required
              placeholder="Yes. We offer same-day appointments when a technician is available."
              {...register("answer")}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isPending}>
              Add FAQ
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
