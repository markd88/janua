import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog.js";
import type { ContentSourceListItem } from "../../lib/api.js";
import { textSourceSchema, type TextSourceValues } from "./source-schema.js";
import { TextSourceForm } from "./text-source-form.js";
import { useTextSource } from "./use-text-source.js";
import { useUpdateTextSource } from "./use-update-text-source.js";

type Update = ReturnType<typeof useUpdateTextSource>;

/** The "Edit" button of a text source and its dialog. An edit starts from what is stored each time it opens. */
export function EditTextDialog({ source }: { source: ContentSourceListItem }) {
  const [isOpen, setIsOpen] = useState(false);
  // Not in the content of the dialog, which is gone while it is closed: a save goes on then.
  const update = useUpdateTextSource(source.id, { onSaved: () => setIsOpen(false) });

  function changeOpen(open: boolean): void {
    if (open) update.clearError();
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Edit ${source.name}`}>
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <div className="flex items-start justify-between gap-4.5">
          <DialogTitle className="wrap-anywhere">Edit {source.name}</DialogTitle>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        <StoredText id={source.id} update={update} />
      </DialogContent>
    </Dialog>
  );
}

/** Loads the text when the dialog opens, and only then shows the form. */
function StoredText({ id, update }: { id: string; update: Update }) {
  const { values, error } = useTextSource(id);
  if (error) return <ErrorMessage message={error.message} />;
  if (!values) return <p className="text-muted-foreground">Loading text...</p>;
  return <EditForm values={values} update={update} />;
}

function EditForm({ values, update }: { values: TextSourceValues; update: Update }) {
  const form = useForm<TextSourceValues>({ resolver: zodResolver(textSourceSchema), defaultValues: values });
  return (
    <TextSourceForm
      form={form}
      submitLabel="Save"
      isPending={update.isPending}
      error={update.error}
      onSubmit={update.updateTextSource}
    />
  );
}
