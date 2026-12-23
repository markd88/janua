import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createQueryClient } from "../../lib/query-client.js";
import { ErrorMessageContext } from "./error-message-context.js";
import { ToastProvider } from "./toast-provider.js";

/** What the whole Admin UI shares: the query client, the message of the error bar and the toast. */
export function AppProviders({ children }: { children: ReactNode }) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [queryClient] = useState(() =>
    createQueryClient({ showError: setErrorMessage, clearError: () => setErrorMessage(null) }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorMessageContext value={errorMessage}>
        <ToastProvider>{children}</ToastProvider>
      </ErrorMessageContext>
    </QueryClientProvider>
  );
}
