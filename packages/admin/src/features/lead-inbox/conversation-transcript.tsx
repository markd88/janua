import { Button } from "../../components/ui/button.js";
import { DialogClose, DialogDescription, DialogTitle } from "../../components/ui/dialog.js";
import { cn } from "../../lib/cn.js";
import { formatDate } from "./format-date.js";
import { useConversationMessages } from "./use-conversation-messages.js";

/** What the conversation dialog shows. Asks for new messages for as long as it is shown. */
export function ConversationTranscript({ conversationId }: { conversationId: string }) {
  const { data: messages, error, isPending, dataUpdatedAt } = useConversationMessages(conversationId);

  return (
    <>
      <div className="flex items-start justify-between gap-4.5">
        <div className="grid min-w-0 gap-2">
          <p className="w-fit rounded-full border border-border px-2.5 py-1.5 text-xs font-bold tracking-widest text-muted-foreground uppercase">
            Conversation
          </p>
          <DialogTitle className="wrap-anywhere">Conversation {conversationId}</DialogTitle>
          <div className="flex flex-wrap gap-1 text-sm text-muted-foreground">
            <DialogDescription>Live, refreshes every 2s</DialogDescription>
            {dataUpdatedAt ? <span>· Updated {formatDate(dataUpdatedAt)}</span> : null}
          </div>
        </div>
        <DialogClose asChild>
          <Button variant="outline">Close</Button>
        </DialogClose>
      </div>
      <div className="grid gap-2">
        {isPending ? <p>Loading transcript...</p> : null}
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
    </>
  );
}
