import { useQuery } from "@tanstack/react-query";
import { getContentSource } from "../../lib/api.js";
import { toShownError, unreadableResponseError } from "../../lib/api-error.js";
import { z } from "../../lib/zod.js";
import type { TextSourceValues } from "./source-schema.js";

// Saving sends both back, so a missing one would be lost.
const storedTextSchema = z.object({ name: z.string(), text: z.string() });

/** Loads the title and text of a text source, once: `values` never changes after that, because a form takes over. */
export function useTextSource(id: string) {
  const { data, error } = useQuery({
    queryKey: ["text-source", id],
    queryFn: () => fetchTextSource(id),
    staleTime: Infinity,
    // Forgotten when the dialog closes, so that opening it again starts with what is stored then.
    gcTime: 0,
    meta: { showsOwnError: true },
  });
  return { values: data, error: error && toShownError(error) };
}

async function fetchTextSource(id: string): Promise<TextSourceValues> {
  const { source } = await getContentSource({ path: { id } });
  const stored = storedTextSchema.safeParse(source);
  if (!stored.success) throw unreadableResponseError();
  return stored.data;
}
