import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    // A scroll bar that is always visible, because the last columns may be out of view on a narrow screen.
    <div className="w-full overflow-x-auto [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/25">
      <table className={cn("w-full text-sm", className)} {...props} />
    </div>
  );
}

export function TableHeader(props: ComponentProps<"thead">) {
  return <thead className="[&_tr]:border-0 [&_tr]:hover:bg-transparent" {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("border-b border-border transition-colors hover:bg-muted/60", className)} {...props} />;
}

/** A column heading. */
export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      scope="col"
      className={cn(
        "h-12 bg-muted px-4 py-2 text-left align-middle font-normal whitespace-nowrap text-muted-foreground first:rounded-l-[10px] last:rounded-r-[10px]",
        className,
      )}
      {...props}
    />
  );
}

/** The first cell of a row, which names the row for screen readers. */
export function TableRowHead({ className, ...props }: ComponentProps<"th">) {
  return <th scope="row" className={cn("h-14 px-4 py-2.5 text-left align-middle font-medium", className)} {...props} />;
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td className={cn("h-14 px-4 py-2.5 align-middle", className)} {...props} />;
}
