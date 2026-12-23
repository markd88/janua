import { Dialog, DialogContent } from "../../components/ui/dialog.js";
import { ConversationTranscript } from "./conversation-transcript.js";

/** Shows a conversation for as long as it is rendered. */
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
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          openedBy.focus();
        }}
      >
        <ConversationTranscript conversationId={conversationId} />
      </DialogContent>
    </Dialog>
  );
}
