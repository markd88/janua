export type Session = "signed-in" | "signed-out";

/** Where the query cache keeps the `Session`. */
export const sessionQueryKey = ["admin-session"] as const;
