import { useQuery, useQueryClient, type QueryFunctionContext, type QueryKey } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { unreadableResponseError } from "./api-error.js";
import type { Pagination } from "./api.js";

type Page = { items: unknown[]; pagination: Pagination };

/**
 * Loads a list page by page. `data` is always the last page that loaded: while another one loads, and when that fails,
 * the rows and their pagination stay as they are. The error bar shows the failure, and `changePage` can be called again.
 *
 * `isPending` is true while the first page to be shown is loading, and false after that has failed.
 *
 * When a page no longer exists because the list got shorter, the last existing one takes its place.
 *
 * The query key of a page is `[...queryKey, page]`. Pages start at 1.
 */
export function usePagedQuery<T extends Page>({
  queryKey,
  queryFn,
}: {
  queryKey: QueryKey;
  queryFn: (page: number) => Promise<T>;
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const lastChange = useRef(0);
  const pageQuery = (number: number) => ({
    queryKey: [...queryKey, number],
    queryFn: (context: QueryFunctionContext) => loadPage(number, context),
  });

  const { data, isPending, refetch } = useQuery({
    ...pageQuery(page),
    // changePage has just loaded the page it switches to, so only opening the list loads by itself.
    staleTime: Infinity,
    refetchOnMount: "always",
  });

  // The page on screen has gone, and `data` is already the one that takes its place.
  if (data && data.pagination.page !== page) setPage(data.pagination.page);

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
    const change = ++lastChange.current;
    try {
      const { pagination } = await queryClient.fetchQuery(pageQuery(next));
      if (change === lastChange.current) setPage(pagination.page);
    } catch {
      // The query client has already shown the error.
    }
  }

  return { data, isPending, refetch, changePage };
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
