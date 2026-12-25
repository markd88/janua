import { Button } from "../../components/ui/button.js";
import { TableCell, TableRow, TableRowHead } from "../../components/ui/table.js";
import type { ContentSourceListItem } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { formatDate, formatShortDate } from "../../lib/format-date.js";
import { DeleteSourceDialog } from "./delete-source-dialog.js";
import { EditTextDialog } from "./edit-text-dialog.js";
import { isBeingRead } from "../../lib/use-sources.js";
import { statusTag } from "./source-status.js";
import { useRecrawlSource } from "./use-recrawl-source.js";
import { WarningsDialog } from "./warnings-dialog.js";

export function SourceRow({ source }: { source: ContentSourceListItem }) {
  const { recrawlSource, isStarting } = useRecrawlSource(source.id);
  const tag = statusTag(source);
  // A website that has not been read has no passages, and no time of an update that would mean anything.
  const hasContent = source.status === "ready" || source.passageCount > 0;
  // The name of a website is its host, which is not the whole address if that has a path.
  const address = source.url && new URL(source.url).pathname !== "/" ? source.url : undefined;

  return (
    <TableRow>
      <TableRowHead className="wrap-anywhere">
        <span title={source.url}>{source.name}</span>
        {address ? <small className="block text-[0.8125rem] font-normal text-muted-foreground">{address}</small> : null}
      </TableRowHead>
      <TableCell className="text-muted-foreground">{source.type === "website" ? "Website" : "Text"}</TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <span className={cn("rounded-md border px-2 py-0.5 text-[0.8125rem] font-medium", tag.className)}>
            {tag.label}
          </span>
          {!isBeingRead(source) && source.warnings.length > 0 ? <WarningsDialog source={source} /> : null}
        </div>
        {source.status === "failed" ? (
          <div className="mt-1 line-clamp-2 text-muted-foreground wrap-anywhere" title={source.error}>
            {source.error}
          </div>
        ) : null}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">{hasContent ? source.passageCount : "—"}</TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {hasContent ? <span title={formatDate(source.updatedAt)}>{formatShortDate(source.updatedAt)}</span> : "—"}
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          {source.type === "text" ? <EditTextDialog source={source} /> : null}
          {source.type === "website" && !isBeingRead(source) ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Re-crawl ${source.name}`}
              disabled={isStarting}
              onClick={recrawlSource}
            >
              Re-crawl
            </Button>
          ) : null}
          <DeleteSourceDialog source={source} />
        </div>
      </TableCell>
    </TableRow>
  );
}
