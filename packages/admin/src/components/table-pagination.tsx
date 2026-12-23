import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "./ui/button.js";

/** Says which rows of a list are shown, such as "1–20 of 45", and turns its pages. Pages start at 1. */
export function TablePagination({
  page,
  limit,
  total,
  onPageChange,
}: {
  page: number;
  limit: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const first = total === 0 ? 0 : (page - 1) * limit + 1;
  const last = Math.min(page * limit, total);

  return (
    <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2 text-sm">
      <span className="mr-2">
        {formatCount(first)}–{formatCount(last)} of {formatCount(total)}
      </span>
      <Button
        variant="outline"
        size="icon"
        aria-label="Go to previous page"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeftIcon aria-hidden="true" className="size-4" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        aria-label="Go to next page"
        disabled={page * limit >= total}
        onClick={() => onPageChange(page + 1)}
      >
        <ChevronRightIcon aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}

function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}
