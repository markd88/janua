import { ErrorMessage } from "../../components/error-message.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog.js";
import type { LeadNotifications } from "../../lib/api.js";
import { useLeadNotifications } from "./use-lead-notifications.js";
import { useTestNotification } from "./use-test-notification.js";

const kindTexts: Record<LeadNotifications["kind"], string> = {
  none: "Notifications are not set up.",
  slack: "New leads are sent to Slack.",
  discord: "New leads are sent to Discord.",
  webhook: "New leads are sent to your webhook.",
};

/** The "Notifications" button of the page, and the dialog that says where new leads are sent and tries it. */
export function NotificationsDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Notifications</Button>
      </DialogTrigger>
      <DialogContent className="max-w-120">
        <DialogTitle>Notifications</DialogTitle>
        <DialogDescription>Janua can send you a message for each new lead.</DialogDescription>
        <NotificationSettings />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog, so that opening it again starts without the result of an earlier test. */
function NotificationSettings() {
  const { kind: loadedKind, error: loadError } = useLeadNotifications();
  const { sendTest, isSending, result, error: testError } = useTestNotification();
  // The test knows better than what was loaded before it.
  const kind = result?.status === "not_configured" ? "none" : loadedKind;
  const error = testError ?? loadError;

  return (
    <>
      <div aria-live="polite" className="grid gap-2 wrap-anywhere">
        {!kind && !error ? <p>Loading...</p> : null}
        {kind ? <p className="font-medium">{kindTexts[kind]}</p> : null}
        {kind === "none" ? (
          <p>
            Set JANUA_LEAD_WEBHOOK_URL to a Slack or Discord webhook address, or to your own, and start Janua again. The
            README has the steps.
          </p>
        ) : null}
        {result?.status === "sent" ? (
          <p>Test sent. Check {kind === "webhook" ? "your receiver" : "the channel"}.</p>
        ) : null}
        {result?.status === "failed" ? <p className="text-destructive">The test failed: {result.error}</p> : null}
      </div>
      {error ? <ErrorMessage message={error.message} /> : null}
      <div className="flex flex-wrap gap-2">
        {kind && kind !== "none" ? (
          <Button disabled={isSending} onClick={sendTest}>
            Send a test
          </Button>
        ) : null}
        <DialogClose asChild>
          <Button variant="outline">Close</Button>
        </DialogClose>
      </div>
    </>
  );
}
