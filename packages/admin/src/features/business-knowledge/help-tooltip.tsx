import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/ui/tooltip.js";

/** A question mark that explains a field while the pointer or the focus is on it. */
export function HelpTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={100}>
      <Tooltip>
        <TooltipTrigger
          type="button"
          aria-label={label}
          className="grid size-4.5 cursor-help place-items-center rounded-full border border-input text-xs leading-none font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          ?
        </TooltipTrigger>
        <TooltipContent>{children}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
