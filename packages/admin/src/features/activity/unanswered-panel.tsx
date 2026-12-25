import { Link } from "react-router-dom";
import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { PanelContent } from "../../components/panel-content.js";
import { TablePagination } from "../../components/table-pagination.js";
import { buttonVariants } from "../../components/ui/button-variants.js";
import { Button } from "../../components/ui/button.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowHead,
} from "../../components/ui/table.js";
import type { UnansweredQuestion } from "../../lib/api.js";
import { focusCardHeadingOnRemoval } from "../../lib/focus-heading.js";
import { formatDay } from "../../lib/format-day.js";
import { useDeleteQuestion } from "./use-delete-question.js";
import { useUnansweredQuestions } from "./use-unanswered-questions.js";

export function UnansweredPanel() {
  const { changePage, retry, ...query } = useUnansweredQuestions();

  return (
    <Card title="Questions without an answer">
      <div className="grid gap-1 text-muted-foreground">
        <p>
          From the last 30 days, whatever the period above. Janua found nothing about these in your FAQs, sources and
          business basics. The assistant may still have replied, for example that it does not know. If a question here
          is about your business, add an answer: the assistant then answers questions with the same words instead of
          turning them away.
        </p>
        <p>
          Janua does not store who asked. It hides email addresses, long numbers and most links, and deletes a question
          after 30 days. Delete one yourself if it holds a name, or once you have added an answer.
        </p>
      </div>
      <PanelContent query={{ ...query, refetch: retry }}>
        {({ items, pagination }) =>
          items.length === 0 ? (
            <EmptyState
              title="No open questions"
              detail="When a visitor asks something that your knowledge does not cover, the question appears here for 30 days."
            />
          ) : (
            <div className="min-w-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Question</TableHead>
                    <TableHead>Asked</TableHead>
                    <TableHead>Last asked</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <QuestionRow key={item.id} item={item} />
                  ))}
                </TableBody>
              </Table>
              <TablePagination {...pagination} onPageChange={(page) => void changePage(page)} />
            </div>
          )
        }
      </PanelContent>
    </Card>
  );
}

/** The question is what a visitor typed: always text, never a link or markup. */
function QuestionRow({ item }: { item: UnansweredQuestion }) {
  const { id, question, count, lastAskedOn, isTurnedAway } = item;
  const { deleteQuestion, isDeleting, error } = useDeleteQuestion(id);

  return (
    <TableRow ref={focusCardHeadingOnRemoval}>
      <TableRowHead dir="auto" className="min-w-50 wrap-anywhere">
        {question}
        {isTurnedAway ? (
          // With a direction of its own, so that only the question sets that of the cell.
          <p dir="ltr" className="font-normal text-muted-foreground">
            The assistant turned this away as not about your business.
          </p>
        ) : null}
      </TableRowHead>
      <TableCell className="tabular-nums">{count.toLocaleString("en-US")}</TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">{formatDay(lastAskedOn)}</TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          {/* In the state and not in the address, which ends up in the browser's history and in logs. */}
          <Link
            to="/knowledge"
            state={{ newFaqQuestion: question }}
            aria-label={`Add an answer to: ${question}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Add an answer
          </Link>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            aria-label={`Delete the question: ${question}`}
            aria-disabled={isDeleting}
            onClick={deleteQuestion}
          >
            Delete
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-1 text-right text-destructive">
            {error.message}
          </p>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
