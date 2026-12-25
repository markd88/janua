import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "../../components/empty-state.js";
import { buttonVariants } from "../../components/ui/button-variants.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../lib/toast.js";
import { useLeadCounts } from "../../lib/use-lead-counts.js";
import { ConversationDialog } from "./conversation-dialog.js";
import { pageHeadingId } from "../../lib/focus-heading.js";
import { LeadSearch } from "./lead-search.js";
import { LeadStatusFilter } from "./lead-status-filter.js";
import { LeadTable } from "./lead-table.js";
import { exportAddress } from "./lead-view.js";
import { NoLeadsFound } from "./no-leads-found.js";
import { NotificationsDialog } from "./notifications-dialog.js";
import { useLeadView } from "./use-lead-view.js";
import { useLeads } from "./use-leads.js";

export function LeadInboxPage() {
  const showToast = useToast();
  const { view, changeView } = useLeadView();
  const { data, isPending, isPlaceholderData, refetch, changePage } = useLeads(view, (page, options) =>
    changeView({ page }, { replace: options?.isCorrection ?? false }),
  );
  const { data: counts, refetch: refetchCounts } = useLeadCounts();
  const searchInput = useRef<HTMLInputElement>(null);
  // Kept here and not in the table, so that the dialog stays open when its lead leaves the table.
  const [conversation, setConversation] = useState<{ id: string; openedBy: HTMLElement } | null>(null);
  const isEmpty = data?.items.length === 0;

  async function refresh(): Promise<void> {
    void refetchCounts();
    const { isSuccess } = await refetch();
    if (isSuccess) showToast("Leads refreshed");
  }

  function showAll(): void {
    changeView({ status: undefined, q: "" });
    // The button that was clicked is about to go.
    searchInput.current?.focus();
  }

  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={pageHeadingId} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">
          Lead Center
        </h2>
        {/* Always there, so that screen readers say how many leads a filter or a search has found. */}
        <span aria-live="polite" className="text-muted-foreground">
          {data ? formatLeadCount(data.pagination.total) : null}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <NotificationsDialog />
          <a className={buttonVariants({ variant: "outline" })} href={exportAddress(view)} download>
            Export CSV
          </a>
          <Button variant="outline" onClick={() => void refresh()}>
            Refresh Leads
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <LeadStatusFilter status={view.status} counts={counts} onChange={(status) => changeView({ status })} />
        <LeadSearch q={view.q} inputRef={searchInput} onSearch={(q) => changeView({ q }, { replace: true })} />
      </div>
      {isPending || (isEmpty && isPlaceholderData) ? <p className="text-muted-foreground">Loading leads...</p> : null}
      {/* Not after a failure, when nothing is known about the inbox, or while the answer is that of another filter. */}
      {isEmpty && !isPlaceholderData ? (
        view.status || view.q ? (
          <NoLeadsFound view={view} onShowAll={showAll} />
        ) : (
          <EmptyState
            title="Your lead inbox is empty"
            detail="Install the widget on your site, then test with a message like 'Can someone call me?' to make sure capture works."
          >
            <Link className={buttonVariants()} to="/site">
              Install the widget
            </Link>
          </EmptyState>
        )
      ) : null}
      {data?.items.length ? (
        <LeadTable
          leads={data.items}
          pagination={data.pagination}
          sort={view.sort}
          order={view.order}
          isLoading={isPlaceholderData}
          onSort={changeView}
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

function formatLeadCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "lead" : "leads"}`;
}
