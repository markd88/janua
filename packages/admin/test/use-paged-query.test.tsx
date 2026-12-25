import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { expect, it } from "vitest";
import { usePagedQuery } from "../src/lib/use-paged-query.js";

const loadPage = async (page: number) => ({ items: [`Row of page ${page}`], pagination: { page, limit: 1, total: 2 } });

it("turns the page when that is asked for in the moment in which another page has come into view", async () => {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const shown: number[] = [];
  const { result } = renderHook(
    () => {
      const query = usePagedQuery({ queryKey: ["rows"], queryFn: loadPage });
      const page = query.data?.pagination.page;
      const { changePage } = query;
      const isTurnedBack = useRef(false);
      // Page 2 can be seen now, and React has not run the other effects yet: the earliest possible click.
      useLayoutEffect(() => {
        if (page) shown.push(page);
        if (page !== 2 || isTurnedBack.current) return;
        isTurnedBack.current = true;
        void changePage(1);
      }, [page]);
      return query;
    },
    { wrapper },
  );
  await waitFor(() => expect(shown).toEqual([1]));

  await result.current.changePage(2);

  await waitFor(() => expect(shown).toEqual([1, 2, 1]));
});
