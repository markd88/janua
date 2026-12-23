import { useEffect, useRef } from "react";
import { Button } from "../../components/ui/button.js";
import { TableCell, TableRow, TableRowHead } from "../../components/ui/table.js";
import type { QaPair } from "../../lib/api.js";
import { useDeleteFaq } from "./use-delete-faq.js";

export function FaqRow({
  faq,
  needsFocus,
  onEdit,
  onDeleted,
}: {
  faq: QaPair;
  /** Asked once, when the row appears. */
  needsFocus: () => boolean;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { deleteFaq, isDeleting } = useDeleteFaq(faq.id, { onDeleted });
  const editButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (needsFocus()) editButton.current?.focus();
  }, []);

  return (
    <TableRow>
      <TableRowHead className="wrap-anywhere">{faq.question}</TableRowHead>
      <TableCell className="text-muted-foreground">
        <div className="line-clamp-2 wrap-anywhere">{faq.answer}</div>
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          <Button ref={editButton} variant="ghost" size="sm" disabled={isDeleting} onClick={onEdit}>
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            disabled={isDeleting}
            onClick={deleteFaq}
          >
            Delete
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
