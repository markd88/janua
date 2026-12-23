import { z } from "zod";

/** The query parameters of every list endpoint. */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).meta({ description: "Page number, starting at 1." }),
  limit: z.coerce.number().int().min(1).max(100).default(20).meta({ description: "Items per page." }),
});

const paginationSchema = z
  .object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int().meta({ description: "Number of items on all pages." }),
  })
  .meta({ id: "Pagination" });

export type PaginationInput = z.infer<typeof paginationQuerySchema>;

export interface Page<T> {
  items: T[];
  pagination: z.infer<typeof paginationSchema>;
}

/** The response of a list endpoint. */
export function pageSchema<T extends z.ZodType>(itemSchema: T) {
  return z.object({ items: z.array(itemSchema), pagination: paginationSchema });
}

export function paginate<T>(items: T[], input: PaginationInput): Page<T> {
  const start = (input.page - 1) * input.limit;
  return {
    items: items.slice(start, start + input.limit),
    pagination: { ...input, total: items.length },
  };
}
