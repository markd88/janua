/** Far more than a provider needs to end a response after the last piece of its answer. */
const MAX_WAIT_FOR_END_MS = 5_000;

/**
 * Call it when an answer is read, also if that failed or nobody wants the rest. A complete answer has nothing more to
 * say, but its response has to end before the connection can be used for the next request. That happens in the
 * background, so nobody waits for it and it cannot make the answer fail. In any other case, the connection is closed:
 * a provider that keeps it open after an error would hold it.
 */
export function releaseStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  { isComplete }: { isComplete: boolean },
): void {
  // Fails if the stream did.
  const close = () => void reader.cancel().catch(() => undefined);
  if (!isComplete) return close();

  const timer = setTimeout(close, MAX_WAIT_FOR_END_MS);
  timer.unref?.();
  void readToEnd(reader)
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

async function readToEnd(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  while (!(await reader.read()).done);
}
