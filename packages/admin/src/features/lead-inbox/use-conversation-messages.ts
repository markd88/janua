import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { listConversationMessages, type ConversationMessage } from "../../lib/api.js";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { isPage } from "../../lib/use-paged-query.js";

const PAGE_SIZE = 100;
const POLL_INTERVAL_MS = 2_000;

/**
 * All messages of a conversation, oldest first, kept up to date while the component is shown and the browser tab is
 * visible. After a failure, `messages` still has those loaded before, and `error` stays until a request succeeds.
 */
export function useConversationMessages(conversationId: string) {
  const query = useQuery({
    queryKey: ["conversation-messages", conversationId],
    queryFn: ({ client, queryKey, signal }) =>
      fetchMessages(conversationId, client.getQueryData<ConversationMessage[]>(queryKey) ?? [], signal),
    refetchInterval: POLL_INTERVAL_MS,
    // Forgotten when closed, so that opening it again starts with the first page.
    gcTime: 0,
    meta: { showsOwnError: true },
  });

  // As long as nothing has loaded, the query forgets its error with every new attempt.
  const [lastError, setLastError] = useState(query.error);
  if (query.error && query.error !== lastError) setLastError(query.error);

  const error = query.isPending ? lastError : query.error;

  return {
    messages: query.data,
    error: error && toShownError(error),
    updatedAt: query.dataUpdatedAt,
  };
}

/**
 * Loads the messages that are not in `loaded` yet. Messages are only ever added at the end, so all pages before the
 * last loaded one are complete and are not requested again.
 */
async function fetchMessages(
  id: string,
  loaded: ConversationMessage[],
  signal: AbortSignal,
): Promise<ConversationMessage[]> {
  let page = Math.max(1, Math.ceil(loaded.length / PAGE_SIZE));
  const messages = loaded.slice(0, (page - 1) * PAGE_SIZE);
  for (; ; page += 1) {
    const result = await listConversationMessages({
      path: { id },
      query: { page, limit: PAGE_SIZE },
      signal,
    });
    if (!isPage(result)) throw unreadableResponseError();
    const { items, pagination } = result;
    messages.push(...items);
    if (items.length === 0 || messages.length >= pagination.total) return messages;
  }
}
