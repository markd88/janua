import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useRef, useState } from "react";

/**
 * Loads a list page by page. `data` is always the last page that loaded: while another one loads, and when that fails,
 * the rows and their pagination stay as they are. The error bar shows the failure, and `changePage` can be called again.
 *
 * The query key of a page is `[...queryKey, page]`. Pages start at 1.
 */
export function usePagedQuery<T>({ queryKey, queryFn }: { queryKey: QueryKey; queryFn: (page: number) => Promise<T> }) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const lastChange = useRef(0);
  const pageQuery = (number: number) => ({ queryKey: [...queryKey, number], queryFn: () => queryFn(number) });

  const { data, refetch } = useQuery({
    ...pageQuery(page),
    // changePage has just loaded the page it switches to, so only opening the list loads by itself.
    staleTime: Infinity,
    refetchOnMount: "always",
  });

  /** Loads a page, then switches to it. Of several calls, the last one counts. */
  async function changePage(next: number): Promise<void> {
    const change = ++lastChange.current;
    try {
      await queryClient.fetchQuery(pageQuery(next));
    } catch {
      // The query client has already shown the error.
      return;
    }
    if (change === lastChange.current) setPage(next);
  }

  return { data, refetch, changePage };
}
