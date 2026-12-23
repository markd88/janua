import { describe, expect, it } from "vitest";
import { ApiError, toApiError, toShownError } from "../src/lib/api-error.js";

const summary = ({ status, code, message }: ApiError) => ({ status, code, message });

describe("toApiError", () => {
  it("takes the code and message from the API's error body", () => {
    const body = { error: { code: "NOT_FOUND", message: "Lead not found" } };

    expect(summary(toApiError(body, 404))).toEqual({ status: 404, code: "NOT_FOUND", message: "Lead not found" });
  });

  it.each([["<html>Bad Gateway</html>"], [""], [undefined], [{ error: "nope" }], [{ error: null }]])(
    "names the status when the body is %j",
    (body) => {
      expect(summary(toApiError(body, 502))).toEqual({
        status: 502,
        code: undefined,
        message: "Admin request failed: 502",
      });
    },
  );

  it("says what to do about a request that got no response, instead of the browser's own text", () => {
    expect(summary(toApiError(new TypeError("Failed to fetch")))).toEqual({
      status: 0,
      code: undefined,
      message: "Could not reach the server. Check your connection and try again.",
    });
  });

  it("explains a successful response that is not JSON, without the parser's own message", () => {
    let parserError: unknown;
    try {
      JSON.parse("<html>");
    } catch (error) {
      parserError = error;
    }

    expect(summary(toApiError(parserError, 200))).toEqual({
      status: 0,
      code: undefined,
      message: "The server sent a response the Admin could not read.",
    });
  });

  it("has a message even when nothing is known", () => {
    expect(summary(toApiError(undefined))).toEqual({ status: 0, code: undefined, message: "Failed to load admin" });
  });

  it("returns an ApiError unchanged", () => {
    const error = new ApiError(400, "REQUEST_INVALID", "phone: Too big");

    expect(toApiError(error, 500)).toBe(error);
  });
});

describe("toShownError", () => {
  it("returns an ApiError unchanged", () => {
    const error = new ApiError(400, "REQUEST_INVALID", "phone: Too big");

    expect(toShownError(error)).toBe(error);
  });

  it("does not blame the connection for any other error, and keeps it as the cause", () => {
    const mistake = new TypeError("Failed to read a property");

    const error = toShownError(mistake);

    expect(summary(error)).toEqual({
      status: 0,
      code: undefined,
      message: "Something went wrong in the Admin. Reload the page and try again.",
    });
    expect(error.cause).toBe(mistake);
  });
});
