import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { TableRow, TableRowHead } from "../../components/ui/table.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { QaPair } from "../../lib/api.js";
import { faqSchema, type FaqValues } from "./faq-schema.js";
import { useUpdateFaq } from "./use-update-faq.js";

/** Takes the place of a FAQ's row while it is edited. Stays open when saving fails. */
export function FaqEditorRow({ faq, onClose }: { faq: QaPair; onClose: () => void }) {
  const update = useUpdateFaq(faq, { onSaved: onClose });
  const { register, handleSubmit } = useForm<FaqValues>({
    resolver: zodResolver(faqSchema),
    defaultValues: { question: faq.question, answer: faq.answer },
  });

  return (
    <TableRow>
      <TableRowHead colSpan={3}>
        <form className="grid gap-3" onSubmit={handleSubmit((values) => update.mutate(values))}>
          <Input aria-label="Question" autoFocus required {...register("question")} />
          <Textarea aria-label="Answer" required {...register("answer")} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={update.isPending}>
              Save
            </Button>
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </TableRowHead>
    </TableRow>
  );
}
