/**
 * Rejects with a `TimeoutError` if the work takes longer, or with the reason of `signal` once that is aborted. The work
 * gets a signal that is aborted in both cases. Work that ignores it goes on, but is no longer waited for.
 */
export async function withTimeLimit<T>(
  limitMs: number,
  work: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const limit = new AbortController();
  const timer = setTimeout(
    () => limit.abort(new DOMException(`Took longer than ${limitMs} ms`, "TimeoutError")),
    limitMs,
  );
  const either = signal ? AbortSignal.any([limit.signal, signal]) : limit.signal;
  try {
    either.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      either.addEventListener("abort", () => reject(either.reason), { once: true });
    });
    return await Promise.race([work(either), aborted]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the error is that of a time limit, such as the one of `withTimeLimit`. */
export function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}
