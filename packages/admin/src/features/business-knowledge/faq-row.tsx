import { Button } from "../../components/ui/button.js";
import { TableCell, TableRow, TableRowHead } from "../../components/ui/table.js";
import type { QaPair } from "../../lib/api.js";
import { useDeleteFaq } from "./use-delete-faq.js";

export function FaqRow({ faq, onEdit }: { faq: QaPair; onEdit: () => void }) {
  const deletion = useDeleteFaq(faq.id);

  return (
    <TableRow>
      <TableRowHead className="wrap-anywhere">{faq.question}</TableRowHead>
      <TableCell className="truncate text-muted-foreground">{faq.answer}</TableCell>
      <TableCell>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onEdit}>
            Edit
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            disabled={deletion.isPending}
            onClick={() => deletion.mutate()}
          >
            Delete
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
