import { EmptyState } from "../../components/empty-state.js";
import { Button } from "../../components/ui/button.js";
import { statusLabels } from "./lead-status.js";
import type { LeadView } from "./lead-view.js";

/** Stands in for the table when the filter or the search leaves nothing of the leads. */
export function NoLeadsFound({ view: { status, q }, onShowAll }: { view: LeadView; onShowAll: () => void }) {
  const withStatus = status ? ` with the status “${statusLabels[status]}”` : "";
  const matching = q ? ` match “${q}”` : "";

  return (
    <EmptyState
      title={`No leads${withStatus}${matching}`}
      detail={
        q ? "The search looks at the name, email, phone and company." : "Choose another status, or show all leads."
      }
    >
      <Button onClick={onShowAll}>Show all leads</Button>
    </EmptyState>
  );
}
