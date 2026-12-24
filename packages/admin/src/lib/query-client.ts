import { MutationCache, notifyManager, QueryCache, QueryClient } from "@tanstack/react-query";
import { isAuthInvalid, toShownError, type ApiError } from "./api-error.js";
import { isSignedOut, sessionQueryKey, type Session } from "./session.js";

type RequestMeta = {
  /** The component shows a failure itself, so the error bar ignores these requests. */
  showsOwnError?: boolean;
  /** The query is asked for again and again by itself, so doing that says nothing about other requests. */
  isPolled?: boolean;
  /** The request is an attempt to sign in: a 401 means a wrong password, not an expired session. */
  isSignIn?: boolean;
};

declare module "@tanstack/react-query" {
  interface Register {
    defaultError: ApiError;
    queryMeta: RequestMeta;
    mutationMeta: RequestMeta;
  }
}

export const SESSION_EXPIRED_MESSAGE = "Session expired. Please sign in again.";

/**
 * Creates the query client, which handles the failures of every query and mutation in one place:
 * - A 401 `AUTH_INVALID` ends the session, which brings up the sign-in page.
 * - A successful sign-in starts one. Both remove all other data from the cache, so that nothing of one session is
 *   shown in the next.
 * - Any other failure goes to `showError`.
 * - `clearError` is called once a request succeeds that was sent after the failure. One sent before it, such as
 *   another part of the same page, says nothing about whether the problem is over. Nor does a query that is polled:
 *   once it has loaded, it only clears the message of its own failure.
 */
export function createQueryClient({
  showError,
  clearError,
}: {
  showError: (message: string) => void;
  clearError: () => void;
}): QueryClient {
  // Counts events, to tell which came first.
  let clock = 0;
  let lastErrorAt = 0;
  let lastErrorFrom: object | undefined;
  let signedInAt = 0;
  const sentAt = new WeakMap<object, number>();

  function handleStart(request: object): void {
    sentAt.set(request, ++clock);
  }

  /** Call it inside `notifyManager.batch`. */
  function setSession(session: Session): void {
    queryClient.setQueryData<Session>(sessionQueryKey, session);
    // Together with the change of page. Earlier, a page that is about to go could load its data once more.
    notifyManager.schedule(() =>
      queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== sessionQueryKey[0] }),
    );
  }

  /** `isRepeat`: a polled query that had loaded before. */
  function handleSuccess(request: object, meta: RequestMeta = {}, isRepeat = false): void {
    const canClear = !meta.showsOwnError && (!isRepeat || lastErrorFrom === request);
    if (canClear && (sentAt.get(request) ?? 0) > lastErrorAt) {
      notifyManager.schedule(clearError);
    }
    if (meta.isSignIn) {
      signedInAt = ++clock;
      notifyManager.batch(() => setSession("signed-in"));
    }
  }

  function handleError(cause: unknown, request: object, meta: RequestMeta = {}): void {
    const error = toShownError(cause);
    // Not a failed request but a mistake in the Admin: the message on the page does not say which.
    if (error !== cause) console.error(cause);
    const isExpired = isAuthInvalid(error) && !meta.isSignIn;
    // Late answers to requests of a page that is gone must not replace the message on the sign-in page.
    if (!meta.isSignIn && isSignedOut(queryClient)) return;
    // A slow request of the session before says nothing about the current one.
    if (isExpired && (sentAt.get(request) ?? 0) < signedInAt) return;
    if (meta.showsOwnError && !isExpired) return;
    lastErrorAt = ++clock;
    lastErrorFrom = request;
    // Together, or the page that is about to go would show the message for a moment.
    notifyManager.batch(() => {
      if (isExpired) setSession("signed-out");
      notifyManager.schedule(() => showError(isExpired ? SESSION_EXPIRED_MESSAGE : error.message));
    });
  }

  const queryCache = new QueryCache({
    onError: (error, query) => handleError(error, query, query.meta),
    onSuccess: (_data, query) =>
      handleSuccess(query, query.meta, query.meta?.isPolled && query.state.dataUpdateCount > 1),
  });
  queryCache.subscribe((event) => {
    if (event.type === "updated" && event.action.type === "fetch") handleStart(event.query);
  });

  const queryClient = new QueryClient({
    queryCache,
    mutationCache: new MutationCache({
      onMutate: (_variables, mutation) => handleStart(mutation),
      onError: (error, _variables, _result, mutation) => handleError(error, mutation, mutation.meta),
      onSuccess: (_data, _variables, _result, mutation) => handleSuccess(mutation, mutation.meta),
    }),
    defaultOptions: {
      // A failure is shown at once. Without "always", a request made offline would wait silently instead of failing.
      queries: { retry: false, refetchOnWindowFocus: false, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });
  return queryClient;
}
