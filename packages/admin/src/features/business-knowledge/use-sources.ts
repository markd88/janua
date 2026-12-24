import { useQuery } from "@tanstack/react-query";
import { listContentSources, type ListContentSourcesResponse } from "../../lib/api.js";
import { unreadableResponseError } from "../../lib/api-error.js";
import { z } from "../../lib/zod.js";
import { isBeingRead } from "./source-status.js";

export const sourcesQueryKey = ["sources"] as const;

export type SourceList = ListContentSourcesResponse;

/** How often the list is asked for while the server is reading a website. */
const POLL_INTERVAL_MS = 2_000;

// What the page cannot do without.
const sourceListSchema = z.object({ sources: z.array(z.object({ warnings: z.array(z.string()) })) });

/** Every source. Asked for again and again while one is waiting or being read, to show how far it is. */
export function useSources() {
  return useQuery({
    queryKey: sourcesQueryKey,
    queryFn: fetchSources,
    meta: { isPolled: true },
    refetchInterval: ({ state }) => (state.data?.sources.some(isBeingRead) ? POLL_INTERVAL_MS : false),
  });
}

async function fetchSources(): Promise<SourceList> {
  const list = await listContentSources();
  if (!sourceListSchema.safeParse(list).success) throw unreadableResponseError();
  return list;
}
