import { useMemo, useState } from "react";
import { SortableTableHead } from "../../components/sortable-table-head.js";
import { TablePagination } from "../../components/table-pagination.js";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "../../components/ui/table.js";
import type { Pagination, QaPair } from "../../lib/api.js";
import { FaqEditorRow } from "./faq-editor-row.js";
import { FaqRow } from "./faq-row.js";
import { sortFaqs, type FaqSort } from "./sort-faqs.js";

const sortableColumns: Array<{ id: FaqSort["column"]; label: string }> = [
  { id: "question", label: "Question" },
  { id: "answer", label: "Answer" },
];

/** One page of FAQs, one of which can be edited at a time. Sorting applies to that page only. */
export function FaqTable({
  faqs,
  pagination,
  onPageChange,
}: {
  faqs: QaPair[];
  pagination: Pagination;
  onPageChange: (page: number) => void;
}) {
  const [sort, setSort] = useState<FaqSort>({ column: "question", order: "asc" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const sortedFaqs = useMemo(() => sortFaqs(faqs, sort), [faqs, sort]);

  function sortBy(column: FaqSort["column"]): void {
    setSort({ column, order: sort.column === column && sort.order === "asc" ? "desc" : "asc" });
  }

  /** Leaves the editor of another FAQ open, which may have been opened since. */
  function closeEditor(id: string): void {
    setEditingId((current) => (current === id ? null : current));
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-border">
      <Table aria-label="FAQ table" className="min-w-140 table-fixed">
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
            <TableHead className="w-44 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedFaqs.map((faq) =>
            faq.id === editingId ? (
              <FaqEditorRow key={faq.id} faq={faq} onClose={() => closeEditor(faq.id)} />
            ) : (
              <FaqRow key={faq.id} faq={faq} onEdit={() => setEditingId(faq.id)} />
            ),
          )}
        </TableBody>
      </Table>
      <TablePagination {...pagination} onPageChange={onPageChange} />
    </div>
  );
}
