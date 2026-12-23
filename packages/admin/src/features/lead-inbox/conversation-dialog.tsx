import { Button } from "../../components/ui/button.js";
import { Dialog, DialogContent, DialogTrigger } from "../../components/ui/dialog.js";
import { ConversationTranscript } from "./conversation-transcript.js";

/** The button that shows a lead's conversation, and the dialog it opens. Disabled once the conversation is deleted. */
export function ConversationDialog({ conversationId }: { conversationId: string | null }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={!conversationId}>
          Show conversation
        </Button>
      </DialogTrigger>
      {conversationId ? (
        <DialogContent>
          <ConversationTranscript conversationId={conversationId} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
