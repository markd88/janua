# Practices

Conventions for code in this repository. Examples are from `packages/api/src` unless they say otherwise. For where files go, see [backend structure](backend-structure.md) and [frontend structure](frontend-structure.md).

## Naming

- **Files and folders are kebab-case**: `lead-intent-service.ts`. Lint checks this under `src/` and `test/` in each package, and in `scripts/`.
- **Acronyms are written as words**: `conversationId`, `webhookUrl`, `LlmClient`. `leadID` and `leadId` in one codebase means searching twice. Names that come from a library, such as `streamSSE`, stay as they are.
- **Booleans read as a yes/no statement**, with `is`, `has` or `can` for values the code works out: `isUpdate`, `isSameOriginRequest`. On/off settings end in `enabled`: `securityHeadersEnabled`. Older fields such as `related`, `shouldCapture` and `production` do not follow this. Keep the names that are part of the API, the prompts or the configuration, because renaming them breaks callers.
- **Durations and sizes carry their unit**: `timeoutMs`, `totalMemoryGb`, `SAME_EMAIL_WINDOW_MS`. A bare `timeout: 5` could be seconds or milliseconds.

## Errors

- **For an expected failure, throw a subclass of `AppError`** from `common/error/app-error.ts`. The central handler turns it into a status, a code and `{ "error": { "code", "message" } }`:

  ```ts
  if (!lead) throw new NotFoundError("Lead not found");
  ```

- **Never build an error response in a handler.** `common/error/error-handler.ts` is the only place that does, which keeps the shape identical everywhere.
- **For a fault that is not the caller's, throw a plain `Error`.** It becomes a 500 with a fixed message, and the details go only to the log. `db/stored-json.ts` does this for a corrupt row. Clients do it too (`LlmRequestError` adds the provider's status and error code), and the calling service decides what the failure means: `lead/lead-delivery-service.ts` tries a failed webhook again or records the failure on the lead.
- **Catch only to do something with the error.** Once a chat stream has started, the status is already sent, so `chat/chat-service.ts` catches, logs the failure and ends the stream with an `error` event. Visitors get a fixed message, never the model provider's.

## Configuration

- **Decide first where a setting belongs.** What is technical, such as a port or a key of the model provider, goes into the configuration. What the merchant decides about the business goes into the database and is set in the Admin, without a restart: see [Configuration](../architecture.md#configuration) in the architecture overview. No setting is in both.
- **Read settings from `AppConfig`, never from `process.env`.** `server.ts` passes the environment to `loadConfig` once. Tests pass their own, so they do not depend on the machine.
- **Invalid values stop startup.** A typo in `JANUA_RATE_LIMIT_MAX` should not silently become a default.
- **An empty variable counts as unset**, because Docker Compose passes empty strings for variables that have no value.

To add a technical setting: extend `envSchema` and the result of `loadConfig` in `common/config/config.ts`, add the field to `AppConfig` in `common/config/config-types.ts`, then add the variable to `.env.example` and `docker-compose.yml`. A variable missing from `docker-compose.yml` never reaches the container.

`JANUA_RELEASE` is the one variable that is in neither. Only the published image sets it, and it says that the image is one: anyone else who set it would hide that their Janua was built from source.

`packages/api/drizzle.config.ts` reads `process.env` because it configures a command-line tool, not the server.

`clients/crawler/thread-environment.ts` reads it to choose which of Node.js's own variables the crawl thread keeps. They are not settings of Janua.

## Logging

- **One JSON object per line**, with `ts`, `level` and `event`. Request lines have `requestId`, `method`, `path` and `status` in place of `event`.

  ```json
  { "ts": "2026-01-01T00:00:00.000Z", "level": "info", "event": "admin.auth", "source": "default" }
  ```

- **Plain text is only for the person starting the server**: the banner in `site/first-run-service.ts`, the address the server listens on, the warning about the development site token in `site/site-service.ts`, and the configuration and database errors that stop startup.
- **Log a failure that you catch and handle** with `logFailure` from `common/error/log-failure.ts`, because the request line shows a success. It records the error's type, status and code, and leaves out the message, which can quote a visitor.
- **Log a path with `loggedPath`** from `common/http/request-logging.ts`, not `c.req.path`. If the path of a route says something that must not be in the log, give the route `createPatternLoggingMiddleware` in `app.ts`: its lines then have the pattern. `/api/admin/unanswered-questions/:id` has it, because the ID is a hash of what a visitor wrote.
- **Never log secrets or what visitors write.** Log where a password came from, as above, not the password. The agent trace is off by default, and records messages and prompts only with `JANUA_AGENT_TRACE_RAW`.

## Tests

API tests are in `packages/api/test/`, one file per domain or shared concern. `createTestApp()` in `test-app.ts` returns a complete app with an in-memory database and the fake model. Most tests send it a request and check the response.

Admin tests are in `packages/admin/test/`. Most render the whole Admin against a fake server: see [frontend structure](frontend-structure.md#tests).

Tests of the scripts are in `scripts/test/`. They copy the script into a temporary folder and put fakes of `docker`, `curl` and others first in `PATH`, so that no test reaches the Docker daemon, the network or the `.env` of this folder. Only `docker compose config` is real in some tests, which are skipped where Compose is not installed. `scripts/quickstart.sh` has to run with bash 3.2, which macOS has.

Write tests for:

- **Behaviour a caller can see**: `captures leads`.
- **Boundaries**: `creates a new lead when the same email returns after 24 hours`.
- **Bugs that were fixed**: `reports a storage failure as a server error rather than a bad site token`.

Do not write tests for:

- **One-off checks**, such as that a file was moved or a name is gone. They can never fail again for a useful reason.
- **Implementation details**, such as which private function was called. They fail on refactoring and miss real bugs.

In API tests, replace only what leaves the process: pass `llm` or `notify` to `createTestApp`. For what happens after a wait, pass a `jobClock` that the test moves (`fake-job-clock.ts`). The database is real SQLite, so constraints and migrations are tested too.

## Comments

Explain why, or a rule the code cannot show. Do not repeat what the next line does.

```ts
// Deleted explicitly rather than by the cascade, to count them.
```

Use a `/** ... */` comment on an exported function when its name and types leave something out, such as the order of a list or the error it throws.

## Keep it small

Add a parameter, an option or an abstraction when a second caller needs it, not before. Unused flexibility still has to be read, tested and kept working. `LlmClient` is an interface because three clients implement it; `LeadDao` is just the return type of its factory, because there is one.

## Dependencies

- **Only add versions published at least 24 hours ago.** Malicious releases are often found and removed within a day. pnpm 12 prefers older versions by default, but falls back to a newer one when nothing else matches, so check the publish date when you pin an exact version. Never add `minimumReleaseAgeExclude`.
- **Commit `pnpm-lock.yaml`** with the `package.json` change. CI installs with `--frozen-lockfile`.
- **The project builds with TypeScript 7, and lint uses TypeScript 6.** `typescript-eslint` needs a compiler API that 7 does not have, so `.pnpmfile.mjs` gives the lint packages a private copy of 6. Do not downgrade the project's `typescript` to fix a lint problem. The generator of the Admin's API client has the same limit, so it is installed in a package of its own, `packages/api-client-generator`.

## Before you commit

```bash
pnpm lint           # ESLint and Prettier
pnpm check          # build, type-check and test
pnpm check:openapi  # after staging openapi.json, if a route or schema changed
pnpm check:api-client  # after staging packages/admin/src/api-client, if openapi.json changed
```

`pnpm check` does not run lint, so run both. `pnpm format` fixes formatting. CI has two independent jobs: one runs all four, the other builds the Docker image and smoke-tests it. Either can fail without stopping the other.

Record every change to the HTTP API, environment variables, `agent-config.json` or the database schema in [`CHANGELOG.md`](../../CHANGELOG.md): people who host Janua read it before upgrading.

**A version tag, such as `v0.2.0`, runs the same checks and then publishes.** `.github/workflows/release.yml` calls `ci.yml`, builds the image on a machine of each architecture, smoke-tests it, and only then gives it the names that people use and creates the release. What it decides is in `scripts/release-info.ts`, which has tests: a workflow can only be tried on GitHub. A published version is never replaced: each image says its commit, and before a run pushes one or gives it a name, `release-info.ts --check` stops it if the version has a release or an image of another commit. Which versions exist, it asks the registry. When the registry gives no clear answer, it goes on only if GitHub's API says that there is no package at all. An error of the network never counts as "not published". A run that published the image and then failed can be run again for the same commit. Started by hand under `Actions`, the workflow is a rehearsal and publishes nothing.

- **Pin actions to a commit**, with the version in a comment: `actions/checkout@<40 characters> # v7.0.1`. A tag can be moved to other code, and the release may write packages. Take the commit from the action's own repository.
- **Never write `${{ }}` in a `run` command.** Pass the value through `env`: the name of a tag could otherwise run as a command.
