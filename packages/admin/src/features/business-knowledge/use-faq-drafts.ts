import { useEffect, useRef, useState } from "react";
import type { QaPair } from "../../lib/api.js";
import type { FaqValues } from "./faq-schema.js";

/**
 * The texts of the FAQs that are being edited, by id. They are kept here and not in the rows, so that they outlive a
 * row that leaves the page on screen: when it is shown again, its editor still has the text.
 */
export function useFaqDrafts() {
  const [drafts, setDrafts] = useState<Partial<Record<string, FaqValues>>>({});
  const focusId = useRef<string | null>(null);

  // By now the row that was opened or closed has taken the focus, unless it is on another page.
  useEffect(() => {
    focusId.current = null;
  }, [drafts]);

  function change(id: string, draft: FaqValues | undefined): void {
    setDrafts((current) => ({ ...current, [id]: draft }));
  }

  return {
    drafts,
    change,
    open({ id, question, answer }: QaPair): void {
      focusId.current = id;
      change(id, { question, answer });
    },
    cancel(id: string): void {
      focusId.current = id;
      change(id, undefined);
    },
    /** Closes the editor, unless more was typed while `saved` was on its way. */
    finish(id: string, saved: FaqValues): void {
      focusId.current = id;
      setDrafts((current) => {
        const draft = current[id];
        const isSaved = draft?.question === saved.question && draft.answer === saved.answer;
        return isSaved ? { ...current, [id]: undefined } : current;
      });
    },
    /**
     * Whether a row that has just appeared should take the focus: it replaced the one that was clicked, and the focus
     * went with that one. If the merchant has moved the focus elsewhere, it stays there.
     */
    needsFocus: (id: string): boolean => focusId.current === id && document.activeElement === document.body,
  };
}
