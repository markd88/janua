import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { AddFaqDialog } from "./add-faq-dialog.js";
import { FaqTable } from "./faq-table.js";
import { useFaqs } from "./use-faqs.js";

export function FaqCard() {
  const { data, isPending, changePage } = useFaqs();

  return (
    <Card title="FAQ" action={<AddFaqDialog showFirstPage={() => changePage(1)} />}>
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
