import { useQuery } from "@tanstack/react-query";
import { getAdminSession } from "../../lib/api.js";
import { ApiError, unreadableResponseError } from "../../lib/api-error.js";
import { sessionQueryKey, type Session } from "../../lib/session.js";

/**
 * Whether the browser is signed in. Asks the server once; after that, signing in and the query client keep it current.
 * If the server cannot say, the result is "signed-out" and the error bar shows why.
 */
export function useSession(): Session | "checking" {
  const { data, isPending } = useQuery({ queryKey: sessionQueryKey, queryFn: fetchSession, staleTime: Infinity });
  return isPending ? "checking" : (data ?? "signed-out");
}

async function fetchSession(): Promise<Session> {
  try {
    const { authenticated } = await getAdminSession();
    if (authenticated !== true) throw unreadableResponseError();
    return "signed-in";
  } catch (error) {
    // Not signed in yet, which is no reason for an error message.
    if (error instanceof ApiError && error.status === 401) return "signed-out";
    throw error;
  }
}
