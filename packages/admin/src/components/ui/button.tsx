import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Button({ className, type = "button", ...props }: ComponentProps<"button">) {
  // Temporary, only undoes legacy.css: border-0 hover:transform-none hover:shadow-sm
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-primary px-4 text-sm font-bold whitespace-nowrap text-primary-foreground shadow-sm transition-colors outline-none hover:transform-none hover:bg-primary/90 hover:shadow-sm focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
