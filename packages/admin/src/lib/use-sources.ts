import { useQuery } from "@tanstack/react-query";
import { listContentSources, type ContentSourceListItem, type ListContentSourcesResponse } from "./api.js";
import { unreadableResponseError } from "./api-error.js";
import { z } from "./zod.js";

export const sourcesQueryKey = ["sources"] as const;

export type SourceList = ListContentSourcesResponse;

/** How often the list is asked for while the server is reading a website. */
const POLL_INTERVAL_MS = 2_000;

// What the page cannot do without.
const sourceListSchema = z.object({ sources: z.array(z.object({ warnings: z.array(z.string()) })) });

export function isBeingRead({ status }: ContentSourceListItem): boolean {
  return status === "waiting" || status === "reading";
}

/**
 * Every source. Asked for again and again while one is waiting or being read, to show how far it is. At other times
 * after each `refetchInterval`, in milliseconds, if it is given. With `showsOwnError`, the caller has to show a failure.
 */
export function useSources({
  refetchInterval = false,
  showsOwnError = false,
}: { refetchInterval?: number | false; showsOwnError?: boolean } = {}) {
  return useQuery({
    queryKey: sourcesQueryKey,
    queryFn: fetchSources,
    meta: { isPolled: true, showsOwnError },
    refetchInterval: ({ state: { data } }) => {
      if (!data) return false;
      return data.sources.some(isBeingRead) ? POLL_INTERVAL_MS : refetchInterval;
    },
  });
}

async function fetchSources(): Promise<SourceList> {
  const list = await listContentSources();
  if (!sourceListSchema.safeParse(list).success) throw unreadableResponseError();
  return list;
}
