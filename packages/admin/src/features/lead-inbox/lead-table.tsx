import { useMemo, useState } from "react";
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
  const [sort, setSort] = useState<LeadSort>({ column: "createdAt", order: "desc" });
  const sortedLeads = useMemo(() => sortLeads(leads, sort), [leads, sort]);

  function sortBy(column: LeadSort["column"]): void {
    setSort({ column, order: sort.column === column && sort.order === "asc" ? "desc" : "asc" });
  }

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex min-h-16 items-center justify-between gap-4 px-4">
        <h2 className="text-xl font-semibold">Lead Center</h2>
        <span className="text-sm text-muted-foreground">{pagination.total} total leads</span>
      </div>
      <Table aria-label="lead center table" className="min-w-200">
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
              <TableRowHead className="wrap-anywhere">
                {lead.name}
                {lead.company ? <div className="text-muted-foreground">{lead.company}</div> : null}
              </TableRowHead>
              <TableCell>{lead.phone || "-"}</TableCell>
              <TableCell className="wrap-anywhere">{lead.email || "-"}</TableCell>
              <TableCell>{formatDate(lead.createdAt)}</TableCell>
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
