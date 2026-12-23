import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Label({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      className={cn("block text-[0.84375rem] leading-none font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}
