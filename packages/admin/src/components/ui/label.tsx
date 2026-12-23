import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.js";

export function Label({ className, ...props }: ComponentProps<"label">) {
  // Temporary, only undoes legacy.css: tracking-normal
  return <label className={cn("block text-sm leading-none font-semibold tracking-normal", className)} {...props} />;
}
