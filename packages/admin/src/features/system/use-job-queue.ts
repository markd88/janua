import { useQuery } from "@tanstack/react-query";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { getJobQueue, type JobQueue } from "../../lib/api.js";
import { z } from "../../lib/zod.js";
import { POLL_INTERVAL_MS } from "./poll-interval.js";

const jobQueueSchema = z.object({
  kinds: z.array(
    z.object({
      kind: z.enum(["lead_delivery", "source_read", "embedding"]),
      isRunning: z.boolean(),
      waiting: z.number(),
      retrying: z.number(),
      oldestWaitMs: z.number().nullable(),
    }),
  ),
}) satisfies z.ZodType<JobQueue>;

/** What background work is owed now. Asked for again and again. The panel shows a failure itself. */
export function useJobQueue() {
  const { error, ...query } = useQuery({
    queryKey: ["job-queue"],
    queryFn: async () => {
      const { success, data } = jobQueueSchema.safeParse(await getJobQueue());
      if (!success) throw unreadableResponseError();
      return data;
    },
    // Not after a first request that failed: the message and its button would come and go.
    refetchInterval: ({ state }) => state.data !== undefined && POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
    meta: { showsOwnError: true, isPolled: true },
  });
  return { ...query, error: error && toShownError(error) };
}
