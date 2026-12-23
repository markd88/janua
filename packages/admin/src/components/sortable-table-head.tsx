import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { cn } from "../lib/cn.js";
import { TableHead } from "./ui/table.js";

/** A column heading that sorts the table when clicked. `order` is undefined while another column sorts it. */
export function SortableTableHead({
  label,
  order,
  onSort,
}: {
  label: string;
  order: "asc" | "desc" | undefined;
  onSort: () => void;
}) {
  const Arrow = order === "desc" ? ArrowDownIcon : ArrowUpIcon;
  // Temporary, only undoes legacy.css: border-0 bg-transparent p-0 text-inherit shadow-none hover:transform-none hover:bg-transparent hover:shadow-none
  return (
    <TableHead aria-sort={order && (order === "asc" ? "ascending" : "descending")}>
      <button
        type="button"
        onClick={onSort}
        className="group inline-flex cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent p-0 font-semibold text-inherit shadow-none outline-none hover:transform-none hover:bg-transparent hover:shadow-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {label}
        <Arrow
          aria-hidden="true"
          className={cn("size-4", !order && "opacity-0 group-hover:opacity-50 group-focus-visible:opacity-50")}
        />
      </button>
    </TableHead>
  );
}
