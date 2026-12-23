import { useMemo } from "react";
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
import { useTableSort } from "../../lib/use-table-sort.js";
import { ContactText } from "./contact-text.js";
import { formatDate } from "./format-date.js";
import { LeadStatusSelect } from "./lead-status-select.js";
import { sortLeads, type LeadSort } from "./sort-leads.js";

const sortableColumns: Array<{ id: LeadSort["column"]; label: string }> = [
  { id: "name", label: "Name" },
  { id: "phone", label: "Phone" },
  { id: "email", label: "Email" },
  { id: "createdAt", label: "Created" },
  { id: "status", label: "Status" },
];

/** One page of leads. Sorting applies to that page only. */
export function LeadTable({
  leads,
  pagination,
  onPageChange,
  onShowConversation,
}: {
  leads: Lead[];
  pagination: Pagination;
  onPageChange: (page: number) => void;
  onShowConversation: (conversationId: string, button: HTMLElement) => void;
}) {
  const { sort, sortBy } = useTableSort<LeadSort["column"]>({ column: "createdAt", order: "desc" });
  const sortedLeads = useMemo(() => sortLeads(leads, sort), [leads, sort]);

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex min-h-16 items-center justify-between gap-4 px-2.25">
        <h2 className="text-xl font-semibold">Lead Center</h2>
        <span className="text-sm text-muted-foreground">{pagination.total} total leads</span>
      </div>
      {/* The columns have a minimum width that fits usual words, so that only longer ones are split to keep the table narrow. */}
      <Table aria-label="lead center table" className="[&_td]:px-2.25 [&_th]:px-2.25">
        <TableHeader>
          <TableRow>
            {sortableColumns.map(({ id, label }) => (
              <SortableTableHead
                key={id}
                label={label}
                order={sort.column === id ? sort.order : undefined}
                onSort={() => sortBy(id)}
              />
            ))}
            <TableHead className="text-right">Conversation</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedLeads.map((lead) => (
            <TableRow key={lead.id}>
              <TableRowHead className="min-w-37.5 wrap-anywhere">
                {lead.name}
                {lead.company ? <div className="text-muted-foreground">{lead.company}</div> : null}
              </TableRowHead>
              <TableCell className="min-w-32.5 wrap-anywhere">
                {lead.phone ? <ContactText text={lead.phone} /> : "-"}
              </TableCell>
              <TableCell className="min-w-54 wrap-anywhere">
                {lead.email ? <ContactText text={lead.email} /> : "-"}
              </TableCell>
              {/* Narrow, with the time below the date, which leaves the room to the email address. */}
              <TableCell className="w-24">{formatDate(lead.createdAt)}</TableCell>
              <TableCell>
                <LeadStatusSelect lead={lead} />
              </TableCell>
              <TableCell className="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  aria-haspopup="dialog"
                  disabled={!lead.conversationId}
                  onClick={(event) =>
                    lead.conversationId && onShowConversation(lead.conversationId, event.currentTarget)
                  }
                >
                  Show conversation
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <TablePagination {...pagination} onPageChange={onPageChange} />
    </section>
  );
}
