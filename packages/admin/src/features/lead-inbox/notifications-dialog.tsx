import { useState } from "react";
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
import { useSaveLeadNotifications } from "./use-save-lead-notifications.js";
import { useTestNotification } from "./use-test-notification.js";
import { WebhookForm } from "./webhook-form.js";

const kindTexts: Record<LeadNotifications["kind"], string> = {
  none: "Notifications are not set up. New leads are only in the Lead Inbox.",
  slack: "New leads are sent to Slack.",
  discord: "New leads are sent to Discord.",
  webhook: "New leads are sent to your webhook.",
};

/** The "Notifications" button of the page, and the dialog that says where new leads are sent, sets it and tries it. */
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

/** Mounted with the dialog, so that opening it again starts without an address or the result of an earlier test. */
function NotificationSettings() {
  const { notifications, error: loadError } = useLeadNotifications();
  const { sendTest, isSending, result, error: testError, reset: forgetTest } = useTestNotification();
  // The test knows better than what was loaded before it.
  const kind = result?.status === "not_configured" ? "none" : notifications?.kind;
  const hasWebhook = kind !== undefined && kind !== "none";
  const error = testError ?? loadError;

  return (
    <>
      <div aria-live="polite" className="grid gap-2 wrap-anywhere">
        {!kind && !error ? <p>Loading...</p> : null}
        {kind ? <p className="font-medium">{kindTexts[kind]}</p> : null}
        {hasWebhook && notifications?.webhookHint ? (
          <p className="text-muted-foreground">{notifications.webhookHint}</p>
        ) : null}
        {result?.status === "sent" ? (
          <p>Test sent. Check {kind === "webhook" ? "your receiver" : "the channel"}.</p>
        ) : null}
        {result?.status === "failed" ? <p className="text-destructive">The test failed: {result.error}</p> : null}
      </div>
      {error ? <ErrorMessage message={error.message} /> : null}
      {hasWebhook ? (
        <div className="flex flex-wrap gap-2">
          <Button disabled={isSending} onClick={sendTest}>
            Send a test
          </Button>
          <RemoveAddress onRemoved={forgetTest} />
        </div>
      ) : null}
      {kind ? <WebhookForm hasWebhook={hasWebhook} onSaved={forgetTest} /> : null}
      <DialogClose asChild>
        <Button variant="outline" className="justify-self-start">
          Close
        </Button>
      </DialogClose>
    </>
  );
}

/** The "Remove" button, which asks before it does anything. */
function RemoveAddress({ onRemoved }: { onRemoved: () => void }) {
  const [isAsking, setIsAsking] = useState(false);
  const [hasKept, setHasKept] = useState(false);
  const { save, isPending, error, reset } = useSaveLeadNotifications();

  function keep(): void {
    // Or the error of a failed attempt would be back with the next question.
    reset();
    setHasKept(true);
    setIsAsking(false);
  }

  if (!isAsking) {
    return (
      // Gets the focus back from "Keep address", which is gone then.
      <Button variant="outline" autoFocus={hasKept} onClick={() => setIsAsking(true)}>
        Remove
      </Button>
    );
  }
  return (
    <div className="grid basis-full gap-2">
      <p id="remove-address-question">Janua cannot show the address again. New leads will only be in the Lead Inbox.</p>
      {error ? <ErrorMessage message={error.message} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={isPending} aria-describedby="remove-address-question" onClick={() => save(null, onRemoved)}>
          Remove address
        </Button>
        {/* Has the focus, because the button that was clicked is gone. */}
        <Button
          variant="outline"
          autoFocus
          disabled={isPending}
          aria-describedby="remove-address-question"
          onClick={keep}
        >
          Keep address
        </Button>
      </div>
    </div>
  );
}
