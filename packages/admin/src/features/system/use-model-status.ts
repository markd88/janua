import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { getModelStatus, type ModelStatus } from "../../lib/api.js";
import type { Period } from "../../lib/use-period.js";
import { z } from "../../lib/zod.js";

const answerTimeSchema = z
  .object({
    count: z.number(),
    averageMs: z.number(),
    halfWithinMs: z.number().nullable(),
    mostWithinMs: z.number().nullable(),
  })
  .nullable();

/** What the panel reads. Without it, it would crash or show a number that is not true. */
const modelStatusSchema = z.object({
  from: z.string(),
  to: z.string(),
  countedSince: z.string().nullable(),
  timedSince: z.string().nullable(),
  failures: z.object({
    total: z.number(),
    timeout: z.number(),
    refused: z.number(),
    unreachable: z.number(),
    other: z.number(),
    unknown: z.number(),
  }),
  firstToken: answerTimeSchema,
  complete: answerTimeSchema,
  days: z.array(
    z.object({ day: z.string(), failures: z.number().nullable(), averageCompleteMs: z.number().nullable() }),
  ),
}) satisfies z.ZodType<ModelStatus>;

/**
 * How the model did in a period. The panel shows a failure itself. While another period loads, `data` is still that of
 * the one before, and `isPlaceholderData` is true.
 */
export function useModelStatus(days: Period) {
  const { error, ...query } = useQuery({
    queryKey: ["model-status", days],
    queryFn: async () => {
      const { success, data } = modelStatusSchema.safeParse(await getModelStatus({ query: { days: `${days}` } }));
      if (!success) throw unreadableResponseError();
      return data;
    },
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    meta: { showsOwnError: true },
  });
  return { ...query, error: error && toShownError(error) };
}
