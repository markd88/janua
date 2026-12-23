import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Input({ className, ...props }: ComponentProps<"input">) {
  // Temporary, only undoes legacy.css: shadow-none
  return (
    <input
      className={cn(
        "h-12 w-full min-w-0 rounded-xl border border-input bg-white px-3.5 text-base shadow-none transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}
