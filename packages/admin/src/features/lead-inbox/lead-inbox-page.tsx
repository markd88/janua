import { useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "../../components/empty-state.js";
import { buttonVariants } from "../../components/ui/button-variants.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../lib/toast.js";
import { ConversationDialog } from "./conversation-dialog.js";
import { LeadTable } from "./lead-table.js";
import { useLeads } from "./use-leads.js";

export function LeadInboxPage() {
  const showToast = useToast();
  const { data, isPending, refetch, changePage } = useLeads();
  // Kept here and not in the table, so that the dialog stays open when its lead leaves the table.
  const [conversation, setConversation] = useState<{ id: string; openedBy: HTMLElement } | null>(null);

  async function refresh(): Promise<void> {
    const { isSuccess } = await refetch();
    if (isSuccess) showToast("Leads refreshed");
  }

  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-lg font-semibold tracking-tight">Lead Center</h2>
        {data?.items.length ? <span className="text-muted-foreground">{data.pagination.total} total leads</span> : null}
        <Button variant="outline" className="ml-auto" onClick={() => void refresh()}>
          Refresh Leads
        </Button>
      </div>
      {isPending ? <p className="text-muted-foreground">Loading leads...</p> : null}
      {/* Not after a failure, when nothing is known about the inbox. */}
      {data?.items.length === 0 ? (
        <EmptyState
          title="Your lead inbox is empty"
          detail="Install the widget on your site, then test with a message like 'Can someone call me?' to make sure capture works."
        >
          <Link className={buttonVariants()} to="/site">
            Install the widget
          </Link>
        </EmptyState>
      ) : null}
      {data?.items.length ? (
        <LeadTable
          leads={data.items}
          pagination={data.pagination}
          onPageChange={(page) => void changePage(page)}
          onShowConversation={(id, openedBy) => setConversation({ id, openedBy })}
        />
      ) : null}
      {conversation ? (
        <ConversationDialog
          conversationId={conversation.id}
          openedBy={conversation.openedBy}
          onClose={() => setConversation(null)}
        />
      ) : null}
    </div>
  );
}
