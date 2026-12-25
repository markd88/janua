import { Fragment } from "react";
import { SortableTableHead } from "../../components/sortable-table-head.js";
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
import type { Lead, Pagination } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { formatDate } from "../../lib/format-date.js";
import { ContactText } from "./contact-text.js";
import { DeleteLeadDialog } from "./delete-lead-dialog.js";
import { FailedNotificationRow } from "./failed-notification-row.js";
import { focusHeadingOnRemoval } from "../../lib/focus-heading.js";
import { LeadStatusSelect } from "./lead-status-select.js";
import type { LeadSort } from "./lead-view.js";

const columns: Array<{ label: string; sort?: LeadSort["sort"] }> = [
  { label: "Name", sort: "name" },
  { label: "Phone" },
  { label: "Email" },
  { label: "Created", sort: "created_at" },
  { label: "Status", sort: "status" },
];

/** One page of leads, in the order of the server, which sorts all of them. `isLoading` while others will replace it. */
export function LeadTable({
  leads,
  pagination,
  sort,
  order,
  isLoading,
  onSort,
  onPageChange,
  onShowConversation,
}: {
  leads: Lead[];
  pagination: Pagination;
  isLoading: boolean;
  onSort: (sort: LeadSort) => void;
  onPageChange: (page: number) => void;
  onShowConversation: (conversationId: string, button: HTMLElement) => void;
} & LeadSort) {
  /** A second click on a heading turns the order around. */
  function sortBy(column: LeadSort["sort"]): void {
    onSort({ sort: column, order: column === sort && order === "asc" ? "desc" : "asc" });
  }

  return (
    <section aria-busy={isLoading} className={cn("min-w-0 transition-opacity", isLoading && "opacity-60")}>
      {/* The columns have a minimum width that fits usual words, so that only longer ones are split to keep the table narrow. */}
      <Table aria-label="lead center table" className="[&_td]:px-3 [&_th]:px-3">
        <TableHeader>
          <TableRow>
            {columns.map(({ label, sort: column }) =>
              column ? (
                <SortableTableHead
                  key={label}
                  label={label}
                  order={column === sort ? order : undefined}
                  onSort={() => sortBy(column)}
                />
              ) : (
                <TableHead key={label}>{label}</TableHead>
              ),
            )}
            <TableHead className="text-right">Conversation</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {leads.map((lead) => {
            const { notificationStatus, lastNotifyError } = lead;
            // A pending lead with an error failed at least once and is tried again.
            const hasFailed =
              notificationStatus === "failed" || (notificationStatus === "pending" && !!lastNotifyError);
            return (
              <Fragment key={lead.id}>
                <TableRow ref={focusHeadingOnRemoval} className={hasFailed ? "border-0" : undefined}>
                  <TableRowHead className="min-w-37.5 wrap-anywhere">
                    {lead.name}
                    {lead.company ? <div className="font-normal text-muted-foreground">{lead.company}</div> : null}
                  </TableRowHead>
                  <TableCell className="min-w-42 wrap-anywhere text-muted-foreground tabular-nums">
                    {lead.phone ? <ContactText text={lead.phone} /> : "-"}
                  </TableCell>
                  <TableCell className="min-w-54 wrap-anywhere text-muted-foreground">
                    {lead.email ? <ContactText text={lead.email} /> : "-"}
                  </TableCell>
                  {/* Narrow, with the time below the date, which leaves the room to the email address. */}
                  <TableCell className="w-24 text-muted-foreground tabular-nums">
                    {formatDate(lead.createdAt)}
                  </TableCell>
                  <TableCell>
                    <LeadStatusSelect lead={lead} />
                  </TableCell>
                  <TableCell>
                    {/* Close to the edge, which keeps the table narrow. */}
                    <div className="-mr-1.5 flex items-center justify-end">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-haspopup="dialog"
                        disabled={!lead.conversationId}
                        onClick={(event) =>
                          lead.conversationId && onShowConversation(lead.conversationId, event.currentTarget)
                        }
                      >
                        Show conversation
                      </Button>
                      <DeleteLeadDialog lead={lead} />
                    </div>
                  </TableCell>
                </TableRow>
                {hasFailed ? <FailedNotificationRow lead={lead} columnCount={columns.length + 1} /> : null}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      <TablePagination {...pagination} isDisabled={isLoading} onPageChange={onPageChange} />
    </section>
  );
}
