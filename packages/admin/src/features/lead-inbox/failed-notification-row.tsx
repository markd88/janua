import { TriangleAlertIcon } from "lucide-react";
import { Button } from "../../components/ui/button.js";
import { TableCell, TableRow } from "../../components/ui/table.js";
import type { Lead } from "../../lib/api.js";
import { focusHeadingOnRemoval } from "../../lib/focus-heading.js";
import { useResendNotification } from "../../lib/use-resend-notification.js";

/**
 * The line under a lead that says why the merchant was not notified of it. While Janua goes on trying, there is nothing
 * to click. As wide as the table, never wider.
 */
export function FailedNotificationRow({ lead, columnCount }: { lead: Lead; columnCount: number }) {
  const { resend, isSending } = useResendNotification(lead.id);
  const willRetry = lead.notificationStatus === "pending";

  return (
    <TableRow>
      <TableCell colSpan={columnCount} className="h-auto pt-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
          <span className="font-medium text-destructive">Notification failed</span>
          {lead.lastNotifyError ? (
            <span className="min-w-0 wrap-anywhere text-muted-foreground">{lead.lastNotifyError}</span>
          ) : null}
          {willRetry ? (
            <span className="text-muted-foreground">Janua will try again.</span>
          ) : (
            <Button
              ref={focusHeadingOnRemoval}
              variant="outline"
              size="sm"
              aria-label={`Send again the notification about ${lead.name}`}
              aria-disabled={isSending}
              onClick={resend}
            >
              Send again
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}
