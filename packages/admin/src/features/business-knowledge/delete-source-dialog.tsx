import { useState } from "react";
import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog.js";
import type { ContentSourceListItem } from "../../lib/api.js";
import { useDeleteSource } from "./use-delete-source.js";

/** The "Delete" button of a source, which asks before it does anything. */
export function DeleteSourceDialog({ source }: { source: ContentSourceListItem }) {
  const [isOpen, setIsOpen] = useState(false);
  const { deleteSource, isDeleting, error, clearError } = useDeleteSource(source.id, {
    onDeleted: () => setIsOpen(false),
  });

  function changeOpen(open: boolean): void {
    if (open) clearError();
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          aria-label={`Delete ${source.name}`}
          disabled={isDeleting}
        >
          Delete
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-110">
        <DialogTitle className="wrap-anywhere">Delete {source.name}</DialogTitle>
        <DialogDescription>Delete this source? The assistant will stop using it.</DialogDescription>
        {/* Also in the error bar of the page, but the dialog covers that. */}
        {error ? <ErrorMessage message={error.message} /> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={isDeleting} onClick={deleteSource}>
            Delete
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
