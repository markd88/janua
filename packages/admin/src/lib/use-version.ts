import { useQuery } from "@tanstack/react-query";
import { getAdminSettings } from "./api.js";
import { unreadableResponseError } from "./api-error.js";
import { z } from "./zod.js";

const runtimeSchema = z.object({ version: z.string(), isRelease: z.boolean() });

/**
 * The version of Janua, with a note if it was built from source: the code may then differ from the release with that
 * number. Undefined until it is loaded, and if it cannot be: no error is shown, because nobody came for the version.
 */
export function useVersion(): string | undefined {
  const { data } = useQuery({
    queryKey: ["version"],
    queryFn: fetchVersion,
    staleTime: Infinity,
    meta: { showsOwnError: true },
  });
  return data;
}

async function fetchVersion(): Promise<string> {
  const { settings } = await getAdminSettings();
  const runtime = runtimeSchema.safeParse(settings?.runtime);
  if (!runtime.success) throw unreadableResponseError();
  const { version, isRelease } = runtime.data;
  return isRelease ? version : `${version} (built from source)`;
}
