import {
  hashKey,
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryFunctionContext,
  type QueryKey,
} from "@tanstack/react-query";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { toShownError, unreadableResponseError, type ApiError } from "./api-error.js";
import type { Pagination } from "./api.js";

type Page = { items: unknown[]; pagination: Pagination };

/** `isCorrection`: nobody asked for this page, but the one before it does not exist. */
type PageState = { page: number; setPage: (page: number, options?: { isCorrection: boolean }) => void };

/** How long a page counts as just loaded. */
const JUST_LOADED_MS = 1_000;

/**
 * Loads a list page by page. `data` is always the last page that loaded: while another one loads, and when that fails,
 * the rows and their pagination stay as they are. The error bar shows the failure, and `changePage` can be called again.
 *
 * `isPending` is true while the first page to be shown is loading, and false after that has failed.
 *
 * When the `queryKey` changes, for example with a filter, the rows of the old one also stay until the new ones have
 * loaded, and `isPlaceholderData` is true. `changePage` does nothing then, so disable what calls it. If that fails, `data` is undefined: the old rows would not fit the filter.
 *
 * When a page no longer exists because the list got shorter, the last existing one takes its place.
 *
 * With `showsOwnError`, failures stay out of the error bar, also that of `changePage`, and the caller has to show
 * `error`, with `retry` to try again.
 *
 * `refetchInterval` says after how many milliseconds the page is loaded again by itself, if at all.
 *
 * The query key of a page is `[...queryKey, page]`. Pages start at 1. The hook remembers the page itself, unless
 * `pageState` does, for example in the address.
 */
export function usePagedQuery<T extends Page>({
  queryKey,
  queryFn,
  pageState,
  refetchInterval = () => false,
  showsOwnError = false,
}: {
  queryKey: QueryKey;
  queryFn: (page: number) => Promise<T>;
  pageState?: PageState;
  refetchInterval?: (data: T) => number | false;
  showsOwnError?: boolean;
}) {
  const queryClient = useQueryClient();
  const [ownPage, setOwnPage] = useState(1);
  const { page, setPage } = pageState ?? { page: ownPage, setPage: (next: number) => setOwnPage(next) };
  const lastChange = useRef(0);
  /** The page that `changePage` could not load. */
  const [failedChange, setFailedChange] = useState<{ page: number; error: ApiError } | null>(null);
  const pageQuery = (number: number) => ({
    queryKey: [...queryKey, number],
    queryFn: (context: QueryFunctionContext) => loadPage(number, context),
    meta: { showsOwnError },
  });

  const intervalFor = (loaded: T | undefined) => (loaded ? refetchInterval(loaded) : false);
  const { data, error, isPending, isPlaceholderData, refetch } = useQuery({
    ...pageQuery(page),
    refetchInterval: ({ state }) => intervalFor(state.data),
    // Only while that is so: at other times, loading the page again is something the merchant has asked for.
    meta: { showsOwnError, isPolled: intervalFor(queryClient.getQueryData<T>([...queryKey, page])) !== false },
    // changePage has just loaded the page it switches to, which must not be loaded twice. A page or filter that was
    // shown earlier is loaded again.
    staleTime: JUST_LOADED_MS,
    refetchOnMount: "always",
    placeholderData: keepPreviousData,
  });

  // The page on screen has gone, and `data` is already the one that takes its place.
  const existingPage = data && !isPlaceholderData ? data.pagination.page : page;
  const correctPage = useEffectEvent(() => setPage(existingPage, { isCorrection: true }));
  useEffect(() => {
    if (existingPage !== page) correctPage();
  }, [existingPage, page]);

  // A page that is still loading belongs to what was on screen when it was asked for. It must not replace another list,
  // or bring the merchant back who has left. A layout effect, because React can run others after the next click, whose
  // page would then be dropped.
  const listHash = hashKey(queryKey);
  useLayoutEffect(() => () => void lastChange.current++, [listHash, page]);

  async function loadPage(number: number, { client, queryKey: pageKey, signal }: QueryFunctionContext): Promise<T> {
    const query = client.getQueryCache().find({ queryKey: pageKey, exact: true });
    let result: T;
    do {
      // An invalidation does not restart a request for a page that has never loaded, and the answer, which may be
      // older than the change, would then count as current. So this notices it, and asks again.
      if (query?.state.isInvalidated) query.setState({ isInvalidated: false });
      result = await fetchExistingPage(queryFn, number);
    } while (query?.state.isInvalidated && !signal.aborted);

    const { page: loadedPage } = result.pagination;
    if (loadedPage !== number && !signal.aborted) client.setQueryData([...queryKey, loadedPage], result);
    return result;
  }

  /** Loads a page, then switches to it. Of several calls, the last one counts. */
  async function changePage(next: number): Promise<void> {
    // The pages on screen are those of another list.
    if (isPlaceholderData) return;
    const change = ++lastChange.current;
    setFailedChange(null);
    try {
      const { pagination } = await queryClient.fetchQuery(pageQuery(next));
      if (change === lastChange.current) setPage(pagination.page);
    } catch (cause) {
      // Otherwise the query client has already shown the error.
      if (showsOwnError && change === lastChange.current) setFailedChange({ page: next, error: toShownError(cause) });
    }
  }

  return {
    data,
    error: failedChange?.error ?? (error && toShownError(error)),
    isPending,
    isPlaceholderData,
    refetch,
    /** Tries again what `error` is about. */
    retry: () => (failedChange ? changePage(failedChange.page) : refetch()),
    changePage,
  };
}

/** Fetches a page, or the last one if the list has fewer pages. */
async function fetchExistingPage<T extends Page>(queryFn: (page: number) => Promise<T>, number: number): Promise<T> {
  const result = await queryFn(number);
  if (!isPage(result)) throw unreadableResponseError();
  const lastPage = Math.max(1, Math.ceil(result.pagination.total / result.pagination.limit));
  return number > lastPage ? fetchExistingPage(queryFn, lastPage) : result;
}

/** Whether an answer has a list and its pagination. The types only say what the server should send. */
export function isPage(value: Partial<Page>): value is Page {
  const { items, pagination } = value;
  return (
    Array.isArray(items) &&
    [pagination?.page, pagination?.limit, pagination?.total].every((number) => Number.isInteger(number))
  );
}
