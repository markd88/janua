import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { websiteSchema, type WebsiteValues } from "./source-schema.js";
import { useAddSource } from "./use-add-source.js";

/** The "Add website" button and its dialog. The address is kept until it is saved, also while the dialog is closed. */
export function AddWebsiteDialog() {
  const [isOpen, setIsOpen] = useState(false);
  const { register, handleSubmit, reset, formState } = useForm<WebsiteValues>({
    resolver: zodResolver(websiteSchema),
    defaultValues: { url: "" },
  });
  const { addSource, isPending, error, clearError } = useAddSource("website", {
    onAdded: () => {
      setIsOpen(false);
      reset();
    },
  });
  const message = formState.errors.url?.message ?? error?.message;

  function changeOpen(open: boolean): void {
    if (open) clearError();
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Add website</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <div className="flex items-start justify-between gap-4.5">
          <DialogTitle>Add website</DialogTitle>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        {/* A refusal by the server is also in the error bar of the page, but the dialog covers that. */}
        {message ? <ErrorMessage message={message} /> : null}
        {/* Not checked by the browser, so that the message is the same in all of them. */}
        <form
          className="grid gap-4"
          noValidate
          onSubmit={handleSubmit((values) => addSource({ type: "website", ...values }))}
        >
          <div className="grid gap-2">
            <Label htmlFor="new-website-url">Website address</Label>
            <Input
              id="new-website-url"
              type="url"
              autoFocus
              required
              placeholder="https://www.example.com"
              {...register("url")}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isPending}>
              Add website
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
