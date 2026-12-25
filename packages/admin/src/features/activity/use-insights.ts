import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { getInsights, type Insights } from "../../lib/api.js";
import type { Period } from "../../lib/use-period.js";
import { z } from "../../lib/zod.js";

/** What the panels read. Without it, one of them would crash or show a number that is not true. */
const insightsSchema = z.object({
  from: z.string(),
  to: z.string(),
  countedSince: z.string().nullable(),
  totals: z.object({ conversations: z.number(), newLeads: z.number(), leadFormsShown: z.number() }),
  days: z.array(z.object({ day: z.string(), conversations: z.number().nullable(), newLeads: z.number().nullable() })),
  matchedSince: z.string().nullable(),
  topMatches: z.array(
    z.object({
      kind: z.enum(["faq", "page", "text"]),
      label: z.string(),
      url: z.string().nullable(),
      count: z.number(),
    }),
  ),
}) satisfies z.ZodType<Insights>;

/**
 * What was counted in a period. Three panels show parts of it, and each shows a failure itself. While another period
 * loads, `data` is still that of the one before, and `isPlaceholderData` is true.
 */
export function useInsights(days: Period) {
  const { error, ...query } = useQuery({
    queryKey: ["insights", days],
    queryFn: async () => {
      const { success, data } = insightsSchema.safeParse(await getInsights({ query: { days: `${days}` } }));
      if (!success) throw unreadableResponseError();
      return data;
    },
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    meta: { showsOwnError: true },
  });
  return { ...query, error: error && toShownError(error) };
}

export type InsightsQuery = ReturnType<typeof useInsights>;
