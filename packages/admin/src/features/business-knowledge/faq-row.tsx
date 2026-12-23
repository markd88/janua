import { useEffect, useRef } from "react";
import { Button } from "../../components/ui/button.js";
import { TableCell, TableRow, TableRowHead } from "../../components/ui/table.js";
import type { QaPair } from "../../lib/api.js";
import { useDeleteFaq } from "./use-delete-faq.js";

export function FaqRow({
  faq,
  needsFocus,
  onEdit,
}: {
  faq: QaPair;
  /** Asked once, when the row appears. */
  needsFocus: () => boolean;
  onEdit: () => void;
}) {
  const { deleteFaq, isPending } = useDeleteFaq(faq.id);
  const editButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (needsFocus()) editButton.current?.focus();
  }, []);

  return (
    <TableRow>
      <TableRowHead className="wrap-anywhere">{faq.question}</TableRowHead>
      <TableCell className="truncate text-muted-foreground">{faq.answer}</TableCell>
      <TableCell>
        <div className="flex justify-end gap-2">
          <Button ref={editButton} variant="outline" size="sm" onClick={onEdit}>
            Edit
          </Button>
          <Button variant="outline" size="sm" className="text-destructive" disabled={isPending} onClick={deleteFaq}>
            Delete
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
