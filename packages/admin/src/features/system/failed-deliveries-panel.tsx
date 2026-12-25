import { Link } from "react-router-dom";
import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { PanelContent } from "../../components/panel-content.js";
import { TablePagination } from "../../components/table-pagination.js";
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
import type { FailedDelivery } from "../../lib/api.js";
import { focusCardHeadingOnRemoval } from "../../lib/focus-heading.js";
import { formatShortDate } from "../../lib/format-date.js";
import { useResendNotification } from "../../lib/use-resend-notification.js";
import { useFailedDeliveries } from "./use-failed-deliveries.js";

const NOT_KNOWN = "Not known";

/** Never shows the address for leads, which can hold a secret. */
export function FailedDeliveriesPanel() {
  const { changePage, retry, ...query } = useFailedDeliveries();

  return (
    <Card title="Leads that could not be sent">
      <PanelContent query={{ ...query, refetch: retry }}>
        {({ items, pagination }) =>
          // Not by the rows: when the last one of a page was sent, other pages may be left.
          pagination.total === 0 ? (
            <EmptyState
              title="No failed deliveries"
              detail="When a lead cannot be sent to the address under Notifications in the Lead Inbox, it appears here with the reason."
            />
          ) : (
            <>
              <p className="text-muted-foreground">
                Janua has stopped trying to send these. The leads themselves are safe. Check the address under
                Notifications in the{" "}
                <Link className="underline" to="/leads">
                  Lead Inbox
                </Link>
                , and then send them again.
              </p>
              <div className="min-w-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Lead</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Attempts</TableHead>
                      <TableHead>Last attempt</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((item) => (
                      <DeliveryRow key={item.leadId} delivery={item} />
                    ))}
                  </TableBody>
                </Table>
                <TablePagination {...pagination} onPageChange={(page) => void changePage(page)} />
              </div>
            </>
          )
        }
      </PanelContent>
    </Card>
  );
}

function DeliveryRow({ delivery }: { delivery: FailedDelivery }) {
  const { leadId, name, error: reason, attempts, lastAttemptAt } = delivery;
  const { resend, isSending, hasFailedAgain, error } = useResendNotification(leadId, { showsOwnError: true });

  return (
    <TableRow ref={focusCardHeadingOnRemoval}>
      <TableRowHead dir="auto" className="min-w-37.5 wrap-anywhere">
        {name}
      </TableRowHead>
      <TableCell className="min-w-50 wrap-anywhere">{reason}</TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        {attempts === null ? NOT_KNOWN : attempts.toLocaleString("en-US")}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
        {lastAttemptAt === null ? NOT_KNOWN : formatShortDate(lastAttemptAt)}
      </TableCell>
      <TableCell className="text-right">
        <Button
          variant="outline"
          size="sm"
          aria-label={`Send again: ${name}`}
          aria-disabled={isSending}
          onClick={resend}
        >
          Send again
        </Button>
        <p role="status" className="text-muted-foreground">
          {isSending ? "Sending..." : null}
        </p>
        {/* The toast has already said it to screen readers. */}
        {hasFailedAgain && !isSending ? <p className="mt-1 text-destructive">It failed again.</p> : null}
        {error ? (
          <p role="alert" className="mt-1 text-destructive">
            {error.message}
          </p>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
