import { Table, TableBody, TableHead, TableHeader, TableRow } from "../../components/ui/table.js";
import type { ContentSource } from "../../lib/api.js";
import { SourceRow } from "./source-row.js";

export function SourceTable({ sources }: { sources: ContentSource[] }) {
  return (
    <div className="min-w-0">
      <Table aria-label="Sources table" className="min-w-248 table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className="w-24">Type</TableHead>
            <TableHead className="w-56">Status</TableHead>
            <TableHead className="w-24">Passages</TableHead>
            <TableHead className="w-44">Updated</TableHead>
            <TableHead className="w-44 text-right">Actions</TableHead>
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
