import { useEffect, useEffectEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { AddFaqDialog } from "./add-faq-dialog.js";
import { FaqTable } from "./faq-table.js";
import { useFaqs } from "./use-faqs.js";

export function FaqCard() {
  const { data, isPending, changePage } = useFaqs();
  const newQuestion = readNewQuestion(useLocation().state);
  const navigate = useNavigate();

  // The dialog has taken it by now. Without this, a reload or the browser's Back button would open the dialog again.
  const forgetNewQuestion = useEffectEvent(() => void navigate(".", { replace: true, state: null }));
  useEffect(() => {
    if (newQuestion !== undefined) forgetNewQuestion();
  }, [newQuestion]);

  return (
    <Card title="FAQ" action={<AddFaqDialog newQuestion={newQuestion} showFirstPage={() => changePage(1)} />}>
      {isPending ? <p className="text-muted-foreground">Loading FAQ...</p> : null}
      {/* Not after a failure, when nothing is known about the list. */}
      {data?.items.length === 0 ? (
        <EmptyState
          title="Add your first customer question"
          detail="Good starters: pricing, opening hours, appointment booking, refunds, and emergencies."
        />
      ) : null}
      {data?.items.length ? (
        <FaqTable faqs={data.items} pagination={data.pagination} onPageChange={(page) => void changePage(page)} />
      ) : null}
    </Card>
  );
}

/** The question that the page Activity passes on with its link. The state of a page can hold anything. */
function readNewQuestion(state: unknown): string | undefined {
  if (typeof state !== "object" || state === null || !("newFaqQuestion" in state)) return undefined;
  const { newFaqQuestion: question } = state;
  return typeof question === "string" && question.length > 0 && question.length <= 300 ? question : undefined;
}
