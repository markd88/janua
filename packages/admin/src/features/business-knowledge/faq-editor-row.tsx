import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { TableCell, TableRow } from "../../components/ui/table.js";
import { Textarea } from "../../components/ui/textarea.js";
import type { QaPair } from "../../lib/api.js";
import { faqSchema, type FaqValues } from "./faq-schema.js";
import { useUpdateFaq } from "./use-update-faq.js";

/** Takes the place of a FAQ's row while it is edited. Stays open when saving fails. */
export function FaqEditorRow({
  faq,
  draft,
  needsFocus,
  onChange,
  onCancel,
  onSaved,
}: {
  faq: QaPair;
  /** What the editor starts with when it appears. */
  draft: FaqValues;
  /** Asked once, when the editor appears. */
  needsFocus: () => boolean;
  onChange: (draft: FaqValues) => void;
  onCancel: () => void;
  onSaved: (saved: FaqValues) => void;
}) {
  const { updateFaq, isSaving } = useUpdateFaq(faq, { onSaved });
  const { register, handleSubmit, getValues, setFocus } = useForm<FaqValues>({
    resolver: zodResolver(faqSchema),
    defaultValues: draft,
  });

  useEffect(() => {
    if (needsFocus()) setFocus("question");
  }, []);

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={3} className="rounded-[10px] bg-muted/60 px-4 py-4">
        <form
          className="grid gap-3"
          // Reaches the form after the field's own handler, so the values already have the edit.
          onChange={() => onChange({ ...getValues() })}
          onSubmit={handleSubmit((values) => updateFaq(values))}
        >
          <Input aria-label="Question" required {...register("question")} />
          <Textarea aria-label="Answer" required {...register("answer")} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={isSaving}>
              Save
            </Button>
            {/* A save that is running cannot be taken back, and the editor would open again with the old text. */}
            <Button variant="outline" size="sm" disabled={isSaving} onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </TableCell>
    </TableRow>
  );
}
