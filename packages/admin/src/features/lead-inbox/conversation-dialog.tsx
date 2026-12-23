import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog.js";
import { cn } from "../../lib/cn.js";
import { formatDate } from "./format-date.js";
import { useConversationMessages } from "./use-conversation-messages.js";

/** Shows a conversation, and asks for its new messages, for as long as it is rendered. */
export function ConversationDialog({
  conversationId,
  openedBy,
  onClose,
}: {
  conversationId: string;
  /** The button that opened it, which gets the focus back if it is still on the page. */
  openedBy: HTMLElement;
  onClose: () => void;
}) {
  const { messages, error, updatedAt } = useConversationMessages(conversationId);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          openedBy.focus();
        }}
      >
        <div className="flex items-start justify-between gap-4.5">
          <div className="grid min-w-0 gap-2">
            <p className="w-fit rounded-full border border-border px-2.5 py-1.5 text-xs font-bold tracking-widest text-muted-foreground uppercase">
              Conversation
            </p>
            <DialogTitle className="wrap-anywhere">Conversation {conversationId}</DialogTitle>
            <div className="flex flex-wrap gap-1 text-sm text-muted-foreground">
              <DialogDescription>Live, refreshes every 2s</DialogDescription>
              {updatedAt ? <span>· Updated {formatDate(updatedAt)}</span> : null}
            </div>
          </div>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        <div className="grid gap-2">
          {!messages && !error ? <p>Loading transcript...</p> : null}
          {error ? <p className="text-destructive">{error.message}</p> : null}
          {!error && messages?.length === 0 ? <p>No conversation messages yet.</p> : null}
          {messages?.map((message, index) => (
            <div
              // Messages are only ever added at the end.
              key={index}
              className={cn(
                "grid gap-1 rounded-2xl border border-border px-3.5 py-3",
                message.role === "user" ? "bg-accent" : "bg-white",
              )}
            >
              <strong>{message.role}</strong>
              <p className="wrap-anywhere">{message.content}</p>
              <small className="text-muted-foreground">{formatDate(message.createdAt)}</small>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
