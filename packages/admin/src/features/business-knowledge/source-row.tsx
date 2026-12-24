import { Button } from "../../components/ui/button.js";
import { TableCell, TableRow, TableRowHead } from "../../components/ui/table.js";
import type { ContentSource } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { formatDate } from "../../lib/format-date.js";
import { DeleteSourceDialog } from "./delete-source-dialog.js";
import { isBeingRead, statusTag } from "./source-status.js";
import { TextSourceDialog } from "./text-source-dialog.js";
import { useRecrawlSource } from "./use-recrawl-source.js";
import { WarningsDialog } from "./warnings-dialog.js";

export function SourceRow({ source }: { source: ContentSource }) {
  const { recrawlSource, isStarting } = useRecrawlSource(source.id);
  const tag = statusTag(source);
  // A website that has not been read has no passages, and no time of an update that would mean anything.
  const hasContent = source.status === "ready" || source.passageCount > 0;

  return (
    <TableRow>
      <TableRowHead className="wrap-anywhere">{source.name}</TableRowHead>
      <TableCell className="text-muted-foreground">{source.type === "website" ? "Website" : "Text"}</TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <span
            className={cn("rounded-md border px-2 py-0.5 text-[0.8125rem] font-medium wrap-anywhere", tag.className)}
          >
            {tag.label}
          </span>
          {!isBeingRead(source) && source.warnings.length > 0 ? <WarningsDialog source={source} /> : null}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">{hasContent ? source.passageCount : "—"}</TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {hasContent ? formatDate(source.updatedAt) : "—"}
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          {source.type === "text" ? <TextSourceDialog source={source} /> : null}
          {source.type === "website" && !isBeingRead(source) ? (
            <Button variant="ghost" size="sm" disabled={isStarting} onClick={recrawlSource}>
              Re-crawl
            </Button>
          ) : null}
          <DeleteSourceDialog id={source.id} />
        </div>
      </TableCell>
    </TableRow>
  );
}
