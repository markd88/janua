import { Trash2Icon } from "lucide-react";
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
import type { Lead } from "../../lib/api.js";
import { useDeleteLead } from "./use-delete-lead.js";

/** The delete button of a lead, which asks before it does anything. */
export function DeleteLeadDialog({ lead }: { lead: Lead }) {
  const [isOpen, setIsOpen] = useState(false);
  const { deleteLead, isDeleting, error, clearError } = useDeleteLead(lead.id, { onDeleted: () => setIsOpen(false) });

  function changeOpen(open: boolean): void {
    // The lead stays in the list for a moment after it has been deleted.
    if (open && isDeleting) return;
    if (open) clearError();
    setIsOpen(open);
  }

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={`Delete lead ${lead.name}`}
          aria-disabled={isDeleting}
        >
          <Trash2Icon aria-hidden="true" className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-110">
        <DialogTitle>Delete lead</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          Delete the lead from {lead.name}? This cannot be undone.
        </DialogDescription>
        {/* Also in the error bar of the page, but the dialog covers that. */}
        {error ? <ErrorMessage message={error.message} /> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={isDeleting} onClick={deleteLead}>
            Delete lead
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
