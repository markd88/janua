/**
 * Logs a failure that the server handled and that a request log line would not show.
 * Leaves out the error's message, which can quote what a visitor wrote or a URL with a secret in it.
 */
export function logFailure(event: string, error: unknown, fields: Record<string, unknown> = {}): void {
  console.error(
    JSON.stringify({ ts: new Date().toISOString(), level: "error", event, ...fields, ...failureDetails(error) }),
  );
}

/** What is safe to log or store about any error: its type, HTTP status and code. */
export function failureDetails(error: unknown): { errorType: string; status?: number; code?: string } {
  const { status, code, cause } = asDetails(error);
  return {
    errorType: error instanceof Error && isIdentifier(error.name) ? error.name : "unknown",
    status: typeof status === "number" ? status : undefined,
    // A failed fetch has the network error, such as ECONNREFUSED, as its cause.
    code: [code, asDetails(cause).code].find(isIdentifier),
  };
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^\w{1,64}$/.test(value);
}

function asDetails(value: unknown): { status?: unknown; code?: unknown; cause?: unknown } {
  return value && typeof value === "object" ? value : {};
}
