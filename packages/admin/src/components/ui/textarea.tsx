import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "min-h-24 w-full min-w-0 resize-y rounded-[9px] border border-input bg-white px-3 py-2 text-sm transition-[color,box-shadow] outline-none placeholder:text-hint focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}
