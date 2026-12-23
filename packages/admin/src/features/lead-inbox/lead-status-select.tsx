import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.js";
import type { Lead } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { useUpdateLeadStatus } from "./use-update-lead-status.js";

const statusLabels: Record<Lead["status"], string> = {
  new: "New",
  contacted: "Contacted",
  not_interested: "Not interested",
};

const statusColors: Record<Lead["status"], string> = {
  new: "border-tag-green-line bg-tag-green-fill text-tag-green-text",
  contacted: "border-tag-blue-line bg-tag-blue-fill text-tag-blue-text",
  not_interested: "border-tag-gray-line bg-tag-gray-fill text-tag-gray-text",
};

/** Shows a lead's status as a coloured tag and saves a new one as soon as it is chosen. */
export function LeadStatusSelect({ lead }: { lead: Lead }) {
  const { mutate, isPending, variables } = useUpdateLeadStatus(lead.id);
  const status = isPending ? variables : lead.status;

  return (
    <Select value={status} onValueChange={(value) => mutate(value as Lead["status"])}>
      <SelectTrigger
        aria-label={`Status of ${lead.name}`}
        className={cn("h-7 w-fit gap-1.5 rounded-md px-2 text-[0.8125rem] font-medium", statusColors[status])}
      >
        <SelectValue>{statusLabels[status]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {Object.entries(statusLabels).map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
