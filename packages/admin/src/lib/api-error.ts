/** Any failure, with a message for the merchant. `status` is 0 without a usable response, for example offline. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ApiError";
  }
}

/**
 * Turns whatever a request failed with into an `ApiError`. `status` is that of the response, if there was one.
 * Only for the API client: an `Error` from anywhere else does not mean that the server cannot be reached.
 */
export function toApiError(error: unknown, status = 0): ApiError {
  if (error instanceof ApiError) return error;
  // Thrown by JSON.parse, for a successful response.
  if (error instanceof SyntaxError) return unreadableResponseError();
  // Thrown by fetch. Its own text differs between browsers and does not say what to do.
  if (error instanceof Error) {
    return new ApiError(0, undefined, "Could not reach the server. Check your connection and try again.");
  }
  const { code, message } = readErrorBody(error);
  if (message) return new ApiError(status, code, message);
  return new ApiError(status, code, status ? `Admin request failed: ${status}` : "Failed to load admin");
}

/**
 * What to tell the merchant about an error from a query or mutation. The client has already made an `ApiError` of a
 * failed request, so anything else is a mistake in the Admin's own code. It is kept as the `cause`.
 */
export function toShownError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(0, undefined, "Something went wrong in the Admin. Reload the page and try again.", {
    cause: error,
  });
}

/** For a successful response without the expected content, for example from a proxy. */
export function unreadableResponseError(): ApiError {
  return new ApiError(0, undefined, "The server sent a response the Admin could not read.");
}

/** Whether the server refused the request because it is not signed in, or because the password is wrong. */
export function isAuthInvalid(error: ApiError): boolean {
  return error.status === 401 && error.code === "AUTH_INVALID";
}

/** Reads `{ error: { code, message } }`. A proxy in front of the server may answer with anything else. */
function readErrorBody(body: unknown): { code?: string; message?: string } {
  if (typeof body !== "object" || body === null || !("error" in body)) return {};
  const { error } = body;
  if (typeof error !== "object" || error === null) return {};
  return {
    code: "code" in error && typeof error.code === "string" ? error.code : undefined,
    message: "message" in error && typeof error.message === "string" ? error.message : undefined,
  };
}
