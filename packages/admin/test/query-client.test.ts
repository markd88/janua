import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ApiError } from "../src/lib/api-error.js";
import { createQueryClient } from "../src/lib/query-client.js";
import { sessionQueryKey } from "../src/lib/session.js";

const EXPIRED = "Session expired. Please sign in again.";
const authInvalid = () => new ApiError(401, "AUTH_INVALID", "Admin login required");
const serverError = () => new ApiError(500, "SERVER_ERROR", "Internal server error");

/** A signed-in query client. `shown()` is what the error bar would say. */
function setUp() {
  let message: string | null = null;
  const queryClient = createQueryClient({
    showError: (next) => (message = next),
    clearError: () => (message = null),
  });
  queryClient.setQueryData(sessionQueryKey, "signed-in");
  return { queryClient, shown: () => message, session: () => queryClient.getQueryData(sessionQueryKey) };
}

type Meta = { showsOwnError?: boolean; isSignIn?: boolean };

/** Sends a query that ends when the returned function is called. */
function startQuery(queryClient: QueryClient, key: string, meta?: Meta) {
  let end: (error?: ApiError) => void = () => undefined;
  const response = new Promise<string>((resolve, reject) => {
    end = (error) => (error ? reject(error) : resolve("data"));
  });
  const done = queryClient.fetchQuery({ queryKey: [key], queryFn: () => response, meta }).catch(() => undefined);
  return async (error?: ApiError) => {
    end(error);
    await done;
    await flush();
  };
}

/** Sends a mutation that ends when the returned function is called. */
function startMutation(queryClient: QueryClient) {
  let end: (error?: ApiError) => void = () => undefined;
  const response = new Promise<string>((resolve, reject) => {
    end = (error) => (error ? reject(error) : resolve("data"));
  });
  const done = queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: () => response })
    .execute(undefined)
    .catch(() => undefined);
  return async (error?: ApiError) => {
    end(error);
    await done;
    await flush();
  };
}

async function mutate(queryClient: QueryClient, error?: ApiError, meta?: Meta) {
  const mutationFn = () => (error ? Promise.reject(error) : Promise.resolve("data"));
  await queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn, meta })
    .execute(undefined)
    .catch(() => undefined);
  await flush();
}

/** Notifications are sent in a timer of 0 ms. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("an expired session", () => {
  it.each([[undefined], [{ showsOwnError: true }]])("is noticed by a query with meta %j", async (meta) => {
    const { queryClient, shown, session } = setUp();

    await startQuery(queryClient, "leads", meta)(authInvalid());

    expect(session()).toBe("signed-out");
    expect(shown()).toBe(EXPIRED);
  });

  it("is noticed by a mutation", async () => {
    const { queryClient, shown, session } = setUp();

    await mutate(queryClient, authInvalid());

    expect(session()).toBe("signed-out");
    expect(shown()).toBe(EXPIRED);
  });

  it("is not assumed for a 401 with another code", async () => {
    const { queryClient, shown, session } = setUp();

    await mutate(queryClient, new ApiError(401, "SITE_TOKEN_INVALID", "Bad token"));

    expect(session()).toBe("signed-in");
    expect(shown()).toBe("Bad token");
  });

  it("keeps its message when other requests of the same page fail later", async () => {
    const { queryClient, shown } = setUp();
    const endFaqs = startQuery(queryClient, "faqs");
    const endInfo = startQuery(queryClient, "info");

    await startQuery(queryClient, "leads")(authInvalid());
    await endInfo(authInvalid());
    expect(shown()).toBe(EXPIRED);
    await endFaqs(serverError());

    expect(shown()).toBe(EXPIRED);
  });

  it("is not what a wrong password means", async () => {
    const { queryClient, shown } = setUp();
    queryClient.setQueryData(sessionQueryKey, "signed-out");

    await mutate(queryClient, new ApiError(401, "AUTH_INVALID", "Invalid admin password"), { isSignIn: true });

    expect(shown()).toBe("Invalid admin password");
  });
});

describe("signing in again", () => {
  const signIn = (queryClient: QueryClient) => mutate(queryClient, undefined, { isSignIn: true });

  it("forgets everything loaded in the session before", async () => {
    const { queryClient, session } = setUp();
    await startQuery(queryClient, "faqs")();

    await startQuery(queryClient, "leads")(authInvalid());
    expect(queryClient.getQueryData(["faqs"])).toBeUndefined();
    queryClient.setQueryData(["info"], "arrived while signed out");
    await signIn(queryClient);

    expect(session()).toBe("signed-in");
    expect(queryClient.getQueryData(["info"])).toBeUndefined();
  });

  it("is not undone by a late 401 for a request of the session before", async () => {
    const { queryClient, shown, session } = setUp();
    const endSlowSave = startMutation(queryClient);
    const endSlowQuery = startQuery(queryClient, "faqs");
    await mutate(queryClient, authInvalid());
    await signIn(queryClient);

    await endSlowSave(authInvalid());
    await endSlowQuery(authInvalid());

    expect(session()).toBe("signed-in");
    expect(shown()).toBeNull();
  });

  it("still ends when a request of the new session is refused", async () => {
    const { queryClient, shown, session } = setUp();
    await mutate(queryClient, authInvalid());
    await signIn(queryClient);

    await mutate(queryClient, authInvalid());

    expect(session()).toBe("signed-out");
    expect(shown()).toBe(EXPIRED);
  });
});

describe("the error message", () => {
  it("goes away once a request sent after the failure succeeds", async () => {
    const { queryClient, shown } = setUp();
    await mutate(queryClient, serverError());
    expect(shown()).toBe("Internal server error");

    await startQuery(queryClient, "leads")();

    expect(shown()).toBeNull();
  });

  it("stays when a request sent before the failure succeeds", async () => {
    const { queryClient, shown } = setUp();
    const endFaqs = startQuery(queryClient, "faqs");

    await startQuery(queryClient, "info")(serverError());
    await endFaqs();

    expect(shown()).toBe("Internal server error");
  });

  it("ignores requests whose component shows its own error", async () => {
    const { queryClient, shown } = setUp();
    await startQuery(queryClient, "transcript", { showsOwnError: true })(serverError());
    expect(shown()).toBeNull();

    await mutate(queryClient, serverError());
    await startQuery(queryClient, "transcript", { showsOwnError: true })();

    expect(shown()).toBe("Internal server error");
  });
});

it("fails a request at once when the browser is offline, instead of waiting for a connection", async () => {
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  const { queryClient, shown } = setUp();

  await mutate(queryClient, new ApiError(0, undefined, "Failed to fetch"));
  expect(shown()).toBe("Failed to fetch");
  await startQuery(queryClient, "leads")(new ApiError(0, undefined, "No connection"));

  expect(shown()).toBe("No connection");
});

describe("a mistake in the Admin's own code", () => {
  const OWN_MISTAKE = "Something went wrong in the Admin. Reload the page and try again.";
  const mistake = new TypeError("Cannot read properties of undefined");
  const fail = () => Promise.reject(mistake);

  it("does not read as a connection problem when a query makes it, and is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { queryClient, shown } = setUp();

    await queryClient.fetchQuery({ queryKey: ["leads"], queryFn: fail }).catch(() => undefined);
    await flush();

    expect(shown()).toBe(OWN_MISTAKE);
    expect(log).toHaveBeenCalledExactlyOnceWith(mistake);
  });

  it("does not read as a connection problem when a mutation makes it, and is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { queryClient, shown } = setUp();

    const mutation = queryClient.getMutationCache().build(queryClient, { mutationFn: fail });
    await mutation.execute(undefined).catch(() => undefined);
    await flush();

    expect(shown()).toBe(OWN_MISTAKE);
    expect(log).toHaveBeenCalledExactlyOnceWith(mistake);
  });

  it("is logged also when the component shows it, and not when a request failed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { queryClient, shown } = setUp();

    await mutate(queryClient, serverError());
    expect(log).not.toHaveBeenCalled();
    const meta = { showsOwnError: true };
    await queryClient.fetchQuery({ queryKey: ["messages"], queryFn: fail, meta }).catch(() => undefined);
    await flush();

    expect(shown()).toBe("Internal server error");
    expect(log).toHaveBeenCalledExactlyOnceWith(mistake);
  });
});
