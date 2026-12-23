/** Any failed request. `status` is 0 when there was no usable response, for example without a connection. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Turns whatever a request failed with into an `ApiError`. `status` is that of the response, if there was one. */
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
