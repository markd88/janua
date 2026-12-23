import type { QueryClient } from "@tanstack/react-query";

export type Session = "signed-in" | "signed-out";

/** Where the query cache keeps the `Session`. */
export const sessionQueryKey = ["admin-session"] as const;

/** Whether nobody is signed in, or the session has ended. */
export function isSignedOut(queryClient: QueryClient): boolean {
  return queryClient.getQueryData<Session>(sessionQueryKey) === "signed-out";
}
