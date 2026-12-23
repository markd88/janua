import { useContext } from "react";
import { ErrorMessageContext } from "./error-message-context.js";

/** Shows why the last request failed, or nothing. */
export function ErrorBar() {
  const message = useContext(ErrorMessageContext);
  if (!message) return null;
  return (
    <div role="alert" className="rounded-2xl border border-destructive/25 bg-red-500/10 px-4 py-3.5 text-destructive">
      {message}
    </div>
  );
}
