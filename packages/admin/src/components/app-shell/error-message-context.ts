import { createContext } from "react";

/** The message of the error bar. Set by the query client, see `lib/query-client.ts`. */
export const ErrorMessageContext = createContext<string | null>(null);
