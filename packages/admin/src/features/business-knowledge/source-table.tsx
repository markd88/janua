import { Table, TableBody, TableHead, TableHeader, TableRow } from "../../components/ui/table.js";
import type { ContentSourceListItem } from "../../lib/api.js";
import { SourceRow } from "./source-row.js";

export function SourceTable({ sources }: { sources: ContentSourceListItem[] }) {
  return (
    <div className="min-w-0">
      {/* Narrower cells than in other tables, so that this one fits beside the sidebar in a window of 1280 px. */}
      <Table
        aria-label="Sources table"
        className="min-w-236 table-fixed [&_td]:px-3 [&_td:last-child]:px-2 [&_th]:px-3 [&_th:last-child]:px-2"
      >
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className="w-20">Type</TableHead>
            <TableHead className="w-64">Status</TableHead>
            <TableHead className="w-22">Passages</TableHead>
            <TableHead className="w-38">Updated</TableHead>
            <TableHead className="w-42 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sources.map((source) => (
            <SourceRow key={source.id} source={source} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
