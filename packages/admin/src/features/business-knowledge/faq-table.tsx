import { useMemo } from "react";
import { SortableTableHead } from "../../components/sortable-table-head.js";
import { TablePagination } from "../../components/table-pagination.js";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "../../components/ui/table.js";
import type { Pagination, QaPair } from "../../lib/api.js";
import { useTableSort } from "../../lib/use-table-sort.js";
import { FaqEditorRow } from "./faq-editor-row.js";
import { FaqRow } from "./faq-row.js";
import { sortFaqs, type FaqSort } from "./sort-faqs.js";
import { useFaqDrafts } from "./use-faq-drafts.js";

const sortableColumns: Array<{ id: FaqSort["column"]; label: string }> = [
  { id: "question", label: "Question" },
  { id: "answer", label: "Answer" },
];

/**
 * One page of FAQs. Sorting applies to that page only. Several can be edited at once, so that opening another editor
 * discards nothing.
 */
export function FaqTable({
  faqs,
  pagination,
  onPageChange,
}: {
  faqs: QaPair[];
  pagination: Pagination;
  onPageChange: (page: number) => void;
}) {
  const { sort, sortBy } = useTableSort<FaqSort["column"]>({ column: "question", order: "asc" });
  const { drafts, change, open, cancel, finish, remove, needsFocus } = useFaqDrafts();
  const sortedFaqs = useMemo(() => sortFaqs(faqs, sort), [faqs, sort]);

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-border">
      <Table aria-label="FAQ table" className="min-w-120 table-fixed">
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
          {sortedFaqs.map((faq) => {
            const draft = drafts[faq.id];
            return draft ? (
              <FaqEditorRow
                key={faq.id}
                faq={faq}
                draft={draft}
                needsFocus={() => needsFocus(faq.id)}
                onChange={(values) => change(faq.id, values)}
                onCancel={() => cancel(faq.id)}
                onSaved={(saved) => finish(faq.id, saved)}
              />
            ) : (
              <FaqRow
                key={faq.id}
                faq={faq}
                needsFocus={() => needsFocus(faq.id)}
                onEdit={() => open(faq)}
                onDeleted={() => remove(faq.id)}
              />
            );
          })}
        </TableBody>
      </Table>
      <TablePagination {...pagination} onPageChange={onPageChange} />
    </div>
  );
}
