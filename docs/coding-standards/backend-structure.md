# Backend structure

How code in `packages/api/src` is organised, and where new code goes. For what the server does, read [the architecture overview](../architecture.md) first.

## Folders

| Folder                 | Holds                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `<domain>/`            | One business area: `chat`, `conversation`, `lead`, `knowledge`, `job`, `daily-count`, `insight`, `admin-auth`, `site`, `backup`, `setup`       |
| `clients/`             | Code that talks to external systems: `clients/llm/`, `clients/webhook/`, `clients/crawler/`                                                    |
| `common/`              | Code shared by every domain: `common/config/`, `common/error/`, `common/http/`, `common/net/`, `common/text/`, `common/time/`, `common/trace/` |
| `db/`                  | `db/schema.ts`, opening the database, generated migrations                                                                                     |
| `openapi/`             | The script that writes `packages/api/openapi.json`                                                                                             |
| `app.ts` / `server.ts` | `app.ts` wires everything into an app; `server.ts` reads the config, opens the database, listens                                               |

**Make a new domain** when the feature has its own vocabulary and rules, usually with its own table. Leads have a status, a notification state and a rule for repeated submissions, so they are `lead/`. A change that only adds to an existing concept stays in that domain: business info and FAQs are both what the assistant knows, so they share `knowledge/`.

**Put code in `common/`** only when it knows nothing about any domain and either two or more domains need it (`common/http/pagination.ts`) or it applies to the whole app (`common/http/request-logging.ts`). Until then, keep it in the domain that uses it: moving it later is cheap, and an early shared version tends to fit only its first user. `common/trace/` does not meet this rule, because only `chat/` writes traces; do not take it as an example.

**Put code in `clients/`** when it speaks to a system outside the process. A client receives plain values and knows no business rules: `clients/webhook/webhook-client.ts` posts any JSON payload to a URL, `clients/webhook/webhook-format.ts` knows which JSON Slack and Discord take, and `lead/` decides what a lead event or message says.

## Layers

**The file suffix decides the layer.** Lint recognises `-api`, `-service`, `-dao` and `-dto` by file name and nothing else. A file named `lead-notes.ts` escapes the rules for APIs, services and DAOs: it can import `hono` or its own domain's DAO and still pass lint. Only the rules for a whole folder (`clients/`, `common/`, and no DAO of another domain) still apply to it. So a service or a DAO must carry its suffix.

| Suffix     | Does                                                                               | Example                       |
| ---------- | ---------------------------------------------------------------------------------- | ----------------------------- |
| `-api`     | Declares routes, reads the validated request, calls a service, shapes the response | `lead/lead-api.ts`            |
| `-service` | Business rules: checks, ordering, what counts as an error                          | `lead/lead-service.ts`        |
| `-dao`     | Queries, and the mapping from rows to domain types                                 | `lead/lead-dao.ts`            |
| `-dto`     | Maps a domain type to a different response shape. No domain needs one yet          | none                          |
| `-types`   | Zod schemas, the types inferred from them, constants                               | `lead/lead-types.ts`          |
| `-util`    | Small helpers with no rules of their own                                           | `admin-auth/password-util.ts` |

Create only the files a domain needs. Leads are returned as they are, so `lead/` has no DTO.

### What lint enforces

These rules are `layerPolicies` in [`eslint.config.mjs`](../../eslint.config.mjs). They apply to `import type` too.

| Code in                             | Must not import          | Why                                                                 |
| ----------------------------------- | ------------------------ | ------------------------------------------------------------------- |
| `*-api.ts`                          | a DAO, `clients/`, `db/` | Rules skipped by one handler are rules that do not hold             |
| `*-service.ts`, `*-dao.ts`, clients | `hono`, `@hono/*`        | Business logic can be called and tested without an HTTP request     |
| `*-service.ts`                      | `*-api.ts`, `*-dto.ts`   | The HTTP shape is built on the service, not the reverse             |
| `clients/`                          | any domain               | A client stays usable whatever the business rules become            |
| any domain                          | another domain's DAO     | The owner's rules apply to everyone who touches its data            |
| `common/`                           | any domain               | Shared code that depends on one domain drags it into all the others |

When one domain needs another, it takes the other's service. `lead/lead-service.ts` receives `ConversationService` and calls `appendMessage`; it never sees the conversation DAO. Importing another domain's `-types` file is fine.

### What review enforces

Lint does not catch these:

- **`app.ts` is the only place that creates DAOs and wires services.** One place shows the whole dependency graph. Tests may create a DAO directly to set up or inspect data.
- **Services use a DAO, not `db/`.** SQL in a service cannot be reused or replaced.
- **DAOs do not import services**, and hold no rules about who may do what. `conversation/conversation-dao.ts` stores a visitor ID; `conversation/conversation-service.ts` rejects the wrong visitor. One business rule does sit in a DAO: `upsert` in `lead/lead-dao.ts` decides which earlier lead a submission updates. Put new rules in a service.
- **`db/` does not import a domain.**
- **Each table belongs to one domain.** `settings` is the exception: it is a key-value table, used by `site/settings-dao.ts` and, for one key each, by `knowledge/business-info-dao.ts` (`business_info`), `knowledge/knowledge-dao.ts` (`demo_content_seeded`), `lead/lead-settings-dao.ts` (`lead.notifications`), `chat/assistant-settings-dao.ts` (`assistant.settings`), `setup/setup-dao.ts` (`setup.dismissed`) and `db/database.ts` (`maintenance.rewritten_for_0_3`).

## Dependencies are arguments

Every API, every DAO and every service wired in `app.ts` is made by a factory function that takes what it needs. There is no container and no module-level instance, so a test can pass a replacement.

```ts
export type LeadDao = ReturnType<typeof createLeadDao>;

export function createLeadDao(db: Database) {
```

`createServices` in `app.ts` calls the factories in dependency order: `siteService` before `conversationService`, which needs it. External effects are arguments too: `createLeadNotificationService` takes `notify`, and `packages/api/test/lead.test.ts` passes one that records what would have been sent.

## Routes and the API contract

JSON endpoints are declared with `createRoute` and registered with `api.openapi` on a router from `createApiRouter()`. The schema validates the request, types the handler and generates [`packages/api/openapi.json`](../../packages/api/openapi.json), so the three cannot disagree. Pages, scripts and `/health` in `site/site-api.ts` use plain `api.get` and are not part of the contract.

- Build responses with `jsonResponse` and `errorResponses` from `common/http/api-contract.ts`. `errorResponses` adds 429 and 500 itself. A route with a request body also declares 413.
- Give every route a unique `operationId`.
- List endpoints take `paginationQuerySchema`, declare their response with `pageSchema(itemSchema)` and return `paginate(...)`: `{ items, pagination }`. All three are in `common/http/pagination.ts`.
- Admin endpoints start with `/api/admin/` and set `security: ADMIN_SECURITY`. That field only documents them. The guard itself is middleware in `admin-auth/admin-auth-api.ts` and covers only routes mounted after it, so keep `createAdminAuthApi` first in `app.ts`. The same-origin check and the Admin rate limits are middleware that `app.ts` adds before it, in that order.
- Public endpoints called by the widget need CORS and a rate limit, which `app.ts` adds per path. The limit on the size of request bodies covers all of `/api/*` and runs between the two, so that browsers can read the 413 and nothing else reads the body earlier. They also have to check the site token with `siteService.assertSiteToken`.

Run `pnpm gen:openapi` after changing a route or a schema and commit the result. Never edit `openapi.json` by hand. `pnpm check:openapi` regenerates it and fails if it differs from the version in git's index, so stage the new file before running it. The Admin's API client is generated from this file: if a path under `/api/admin/` changed, run `pnpm gen:api-client` next and commit its result too.

## Checklist: add an endpoint

1. **Schema.** Put schemas shared with other files in `<domain>-types.ts`. A request body used by one route can stay in the API file, like `leadSubmissionSchema`.
2. **DAO**, if it needs new data access. If the schema of the database changes, follow [Database changes](#database-changes) first.
3. **Service.** Add the method, and throw an `AppError` subclass for expected failures.
4. **API.** Declare the route with every error status it can return, then register the handler.
5. **`app.ts`.** For a public path, add CORS and the rate limit.
6. **Contract.** Run `pnpm gen:openapi`. For a path under `/api/admin/`, also follow the frontend's [checklist for a new or changed endpoint](frontend-structure.md#checklist-use-a-new-or-changed-endpoint), even if no page uses it yet: CI fails if the Admin's client is out of date, and no check notices if the Admin's tests keep the old rules for a request body.
7. **Tests.** Add them to `packages/api/test/<domain>.test.ts`.
8. **Changelog.** Describe the change in [`CHANGELOG.md`](../../CHANGELOG.md).

For a new domain, also create its DAO and service in `createServices`, add the service to the returned object, and mount its API in `createApp` after `createAdminAuthApi`. Lint covers the new folder without configuration.

## Checklist: add a kind of background work

For work that must survive a restart or be tried again. [Background work](../architecture.md#background-work) describes the queue.

1. **Kind.** Add it to `JOB_KINDS` in `job/job-types.ts` and to the `kind` column of `jobs` in `db/schema.ts`. That needs no migration, because the column is plain text in SQLite. `GET /api/admin/jobs` then lists it, so generate the contract and the Admin's client again.
2. **Handler.** The service of the domain that owns the work calls `jobService.register` when it is created. `job/` imports no other domain.
   - `run` makes one attempt. It reads its subject by the key, so that it works on the newest state, and does nothing if the subject is gone. It turns every failure that it expects into a result, and writes the result in `store`, not before.
   - `retryWaitMs` says how long to wait after a failure, or that there is no further attempt.
   - `onStop` is `wait` if cutting the work off would do harm, and only for short work, because the shutdown waits for it. Otherwise it is `abort`, and `run` has to respect its signal.
3. **Queue.** Call `enqueue` in the transaction that causes the work. The job starts after it.
4. **Cancel.** Call `cancel` in the transaction that deletes the subject. No foreign key does that.
5. **`prepare`.** At the start, make the queue and the domain agree: add the jobs that are missing, and clear the queue if the settings no longer allow the work.
6. **Tests.** Pass a `jobClock` that the test moves (`fake-job-clock.ts`). Cover a failure that is tried again, a restart, a deletion while the job runs, and a shutdown.
7. **Docs.** Add the kind to the table in the architecture overview, and describe the change in [`CHANGELOG.md`](../../CHANGELOG.md).

## Database changes

The schema changes only through generated migrations, because the server applies them to existing databases at startup.

1. Edit `packages/api/src/db/schema.ts`.
2. Run `pnpm --filter @janua/api db:generate`.
3. Read the generated SQL in `packages/api/src/db/migrations/`, and commit it with its `meta/` files.

Do not edit a migration that has been pushed: databases that already ran it will not run it again. Do not change its `when` in `meta/_journal.json` either: by that, `openDatabase` recognises the migrations it knows, and it refuses a database with any other. `openDatabase` applies pending migrations, so there is no separate migration step when developing or deploying.
