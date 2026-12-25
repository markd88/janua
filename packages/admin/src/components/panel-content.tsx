import type { ReactNode } from "react";
import { cn } from "../lib/cn.js";
import { focusCardHeadingOnRemoval } from "../lib/focus-heading.js";
import { ErrorMessage } from "./error-message.js";
import { Button } from "./ui/button.js";

/**
 * What a panel shows of its own request: that it is loading, the error with `Try again`, or the children. If there is
 * `data` after a failure, the error stands above the children. The query needs `showsOwnError`, or the error bar shows
 * the failure as well. Put it in a `Card`, whose heading gets the focus when `Try again` goes.
 */
export function PanelContent<T>({
  query: { data, error, isPending, isPlaceholderData = false, refetch },
  children,
}: {
  query: {
    data: T | undefined;
    error: Error | null;
    isPending: boolean;
    /** Whether `data` is still that of another period. */
    isPlaceholderData?: boolean;
    refetch: () => unknown;
  };
  children: (data: T) => ReactNode;
}) {
  return (
    <>
      {error ? (
        <div className="grid justify-items-start gap-2">
          <ErrorMessage message={error.message} />
          <Button ref={focusCardHeadingOnRemoval} variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : null}
      {isPending ? <p className="text-muted-foreground">Loading...</p> : null}
      {data === undefined ? null : (
        <div
          aria-busy={isPlaceholderData}
          className={cn("grid min-w-0 grid-cols-1 gap-4 transition-opacity", isPlaceholderData && "opacity-50")}
        >
          {children(data)}
        </div>
      )}
    </>
  );
}
