import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn("w-full text-sm", className)} {...props} />
    </div>
  );
}

export function TableHeader(props: ComponentProps<"thead">) {
  return <thead {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("border-b border-border transition-colors hover:bg-muted/50", className)} {...props} />;
}

/** A column heading. */
export function TableHead({ className, ...props }: ComponentProps<"th">) {
  // Temporary, only undoes legacy.css: border-b-0 text-sm text-foreground tracking-normal normal-case
  return (
    <th
      scope="col"
      className={cn(
        "h-14 border-b-0 px-4 py-2 text-left align-middle text-sm font-semibold tracking-normal whitespace-nowrap text-foreground normal-case",
        className,
      )}
      {...props}
    />
  );
}

/** The first cell of a row, which names the row for screen readers. */
export function TableRowHead({ className, ...props }: ComponentProps<"th">) {
  // Temporary, only undoes legacy.css: border-b-0 text-sm text-foreground tracking-normal normal-case
  return (
    <th
      scope="row"
      className={cn(
        "border-b-0 px-4 py-3 text-left align-middle text-sm font-normal tracking-normal text-foreground normal-case",
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  // Temporary, only undoes legacy.css: border-b-0
  return <td className={cn("border-b-0 px-4 py-3 align-middle", className)} {...props} />;
}
