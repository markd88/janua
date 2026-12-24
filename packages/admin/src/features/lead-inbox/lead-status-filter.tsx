import { Button } from "../../components/ui/button.js";
import type { Lead, LeadCounts } from "../../lib/api.js";
import { statusLabels } from "./lead-status.js";

/** Buttons that show the leads of one status, or all. Without `counts`, they have no numbers. */
export function LeadStatusFilter({
  status,
  counts,
  onChange,
}: {
  status: Lead["status"] | undefined;
  counts: LeadCounts | undefined;
  onChange: (status: Lead["status"] | undefined) => void;
}) {
  const filters = [
    { value: undefined, label: "All", count: counts && counts.new + counts.contacted + counts.notInterested },
    { value: "new", label: statusLabels.new, count: counts?.new },
    { value: "contacted", label: statusLabels.contacted, count: counts?.contacted },
    { value: "not_interested", label: statusLabels.not_interested, count: counts?.notInterested },
  ] as const;

  return (
    <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1">
      {filters.map(({ value, label, count }) => (
        <Button
          key={label}
          variant="ghost"
          size="sm"
          aria-pressed={value === status}
          className="gap-1.5 aria-pressed:bg-accent aria-pressed:text-foreground"
          onClick={() => onChange(value)}
        >
          {label}{" "}
          {count === undefined ? null : (
            <span className="font-normal tabular-nums">{count.toLocaleString("en-US")}</span>
          )}
        </Button>
      ))}
    </div>
  );
}
