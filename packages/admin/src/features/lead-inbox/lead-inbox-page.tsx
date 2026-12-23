import { useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "../../components/empty-state.js";
import { buttonVariants } from "../../components/ui/button-variants.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../lib/toast.js";
import { LeadTable } from "./lead-table.js";
import { useLeads } from "./use-leads.js";

export function LeadInboxPage() {
  const showToast = useToast();
  const [page, setPage] = useState(1);
  const { data, refetch } = useLeads(page);

  async function refresh(): Promise<void> {
    const { isSuccess } = await refetch();
    if (isSuccess) showToast("Leads refreshed");
  }

  return (
    <div className="grid min-w-0 gap-6">
      <Button className="justify-self-end" onClick={() => void refresh()}>
        Refresh Leads
      </Button>
      {/* Neither while loading nor after a failure, when nothing is known about the inbox. */}
      {data?.items?.length === 0 ? (
        <EmptyState
          title="Your lead inbox is empty"
          detail="Install the widget on your site, then test with a message like 'Can someone call me?' to make sure capture works."
        >
          <Link className={buttonVariants()} to="/site">
            Install the widget
          </Link>
        </EmptyState>
      ) : null}
      {data?.items?.length ? (
        <LeadTable leads={data.items} pagination={data.pagination} onPageChange={setPage} />
      ) : null}
    </div>
  );
}
