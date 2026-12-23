/**
 * Logs a failure that the server handled and that a request log line would not show.
 * Records the error's type, HTTP status and code but not its message, which can quote what a visitor wrote.
 * A caller that knows its messages are safe passes them in `fields`.
 */
export function logFailure(event: string, error: unknown, fields: Record<string, unknown> = {}): void {
  const { status, code, cause } = asDetails(error);
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      event,
      ...fields,
      errorType: error instanceof Error ? error.name : typeof error,
      status: typeof status === "number" ? status : undefined,
      // A failed fetch has the network error, such as ECONNREFUSED, as its cause.
      code: [code, asDetails(cause).code].find((value) => typeof value === "string"),
    }),
  );
}

function asDetails(value: unknown): { status?: unknown; code?: unknown; cause?: unknown } {
  return value && typeof value === "object" ? value : {};
}
