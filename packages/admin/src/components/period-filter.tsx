import { PERIODS, type Period } from "../lib/use-period.js";
import { Button } from "./ui/button.js";

/** Buttons that choose how many days a page of numbers shows. */
export function PeriodFilter({ days, onChange }: { days: Period; onChange: (days: Period) => void }) {
  return (
    <div role="group" aria-label="Period" className="flex flex-wrap gap-1">
      {PERIODS.map((period) => (
        <Button
          key={period}
          variant="ghost"
          size="sm"
          aria-pressed={period === days}
          className="aria-pressed:bg-accent aria-pressed:text-foreground"
          onClick={() => onChange(period)}
        >
          {period} days
        </Button>
      ))}
    </div>
  );
}
