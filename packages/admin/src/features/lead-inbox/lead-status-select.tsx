import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.js";
import type { Lead } from "../../lib/api.js";
import { useUpdateLeadStatus } from "./use-update-lead-status.js";

const statusLabels: Record<Lead["status"], string> = {
  new: "New",
  contacted: "Contacted",
  not_interested: "Not interested",
};

/** Shows a lead's status and saves a new one as soon as it is chosen. */
export function LeadStatusSelect({ lead }: { lead: Lead }) {
  const { mutate, isPending, variables } = useUpdateLeadStatus(lead.id);
  const status = isPending ? variables : lead.status;

  return (
    <Select value={status} onValueChange={(value) => mutate(value as Lead["status"])}>
      <SelectTrigger aria-label={`Status of ${lead.name}`} className="min-w-38">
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
