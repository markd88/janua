# Changelog

## Unreleased

Janua has no compatibility guarantees yet. Check these before upgrading.

### Changed

- `GET /api/widget-config` no longer returns `avatarUrl`. The `widget.color`, `widget.position`, `widget.greeting`, `widget.avatar_url` and `widget.dark_mode` rows of the settings table are no longer read.
- `POST /api/lead` enforces the saved lead form: a required field that is missing or blank returns 400 `REQUEST_INVALID`, and a field that is switched off is not stored.
- The chat widget's lead form now stays, with what the visitor typed, until the lead is saved. When the server refuses it, the visitor sees why, and the form is drawn again if you have changed its fields in the meantime. Before, the form disappeared and the visitor's details were lost.
- **Renamed** `ADMIN_API_KEY` to `JANUA_ADMIN_API_KEY`. The old name is ignored.
- **Renamed** `LEAD_WEBHOOK_URL` to `JANUA_LEAD_WEBHOOK_URL`. The old name is ignored.
- Invalid configuration now stops startup instead of being silently replaced by a default. This covers environment variables (non-numeric numbers, booleans other than `true`, `false`, `1` or `0`, unknown LLM providers, `openai` without `OPENAI_API_KEY`) and malformed or wrongly typed `agent-config.json`.
- Boolean environment variables now accept `0` and `1`. Before, `JANUA_SECURITY_HEADERS_ENABLED=0` and `JANUA_RATE_LIMIT_ENABLED=0` left the feature on, and `JANUA_TRUST_PROXY=1` left it off.
- These mistakes now also stop startup: a `JANUA_ADMIN_PASSWORD_HASH` that is not `scrypt:<salt>:<hash>`, an unknown key anywhere in `agent-config.json`, a `JANUA_PUBLIC_BASE_URL` that is not an `http` or `https` URL, and a lead webhook URL that is invalid, contains a username or password, or points to `localhost` or a private IP address without `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK` (those deliveries already failed). Remove leftover keys from `agent-config.json` before upgrading.
- An empty environment variable or an empty string in `agent-config.json` now counts as unset. For example, `"webhookUrl": ""` no longer hides `JANUA_LEAD_WEBHOOK_URL`, and an empty `JANUA_ALLOWED_ORIGINS` allows every origin.
- Every failed request now answers with `{ "error": { "code", "message" } }`, including unmatched routes (404 `NOT_FOUND`, previously plain text) and unexpected failures (500 `SERVER_ERROR` with the fixed message `Internal server error`; details only go to the server log).
- `PATCH /api/admin/leads/:id/status` for a missing lead now returns 404 `NOT_FOUND` instead of 400 `REQUEST_INVALID`.
- `DELETE /api/admin/knowledge/:id` for a missing FAQ now returns 404 `NOT_FOUND` instead of 200 `{ "deleted": false }`.
- A `REQUEST_INVALID` message for a body that fails validation now lists every invalid field as `field: reason`. A body that is not JSON gets `Request body must be valid JSON`.
- `POST /api/lead` no longer returns internal error messages in a 500 response.
- Storage failures in `GET /api/widget-config`, `POST /api/conversation/restore`, `POST /api/chat` and `POST /api/lead` are no longer reported as 401 `SITE_TOKEN_INVALID`; they return 500 `SERVER_ERROR`.
- The Docker image now holds only the server's production dependencies, so development tools such as `drizzle-kit` are no longer available inside the container.
- The default migrations directory is now `packages/api/src/db/migrations`.
- In `GET /api/admin/settings`, `runtime.nodeEnv` is now `production` or `development`, `runtime.publicBaseUrl` has no trailing slash, and `runtime.databaseConfigured` is always `true`.
- The database schema is now created only by a new initial migration. A database from an earlier version cannot be opened: delete `data/janua.db` (or the file at `JANUA_DB_PATH`) before upgrading. Starting with such a database prints what to do and exits.
- A conversation has at most one lead. Submitting the form again in the same conversation updates that lead, and contact details left out of the new submission are kept. The same email within 24 hours still updates the earlier lead.
- Leads now outlive their conversation: `leads.conversation_id` references `conversations` and becomes `null` when the conversation expires, so `conversationId` in the leads API can be `null`.
- `leads.email` is now nullable. The leads API leaves out `email` when the visitor gave none, instead of returning an empty string.
- Added indexes on `messages (conversation_id, created_at)` and `conversations (expires_at)`, and a unique index on `leads (conversation_id)`.
- The lead webhook payload no longer includes the visitor's `siteToken` and `visitorId`.
- The lead webhook now sends the lead as stored. When a submission updates a lead, the payload has that lead's `id`, `status`, `createdAt` and kept contact details, instead of a new `id` that matched nothing. Contact details the visitor left empty are omitted.
- Every list endpoint now returns `{ "items": [...], "pagination": { "page", "limit", "total" } }`. This renames `leads` in `GET /api/admin/leads` and `qaPairs` in `GET /api/admin/knowledge` to `items`.
- `GET /api/admin/conversations/:id/messages` is now paginated like the other lists, oldest message first, instead of returning every message as `{ "messages": [...] }`.
- `page` and `limit` outside their range (`page` from 1, `limit` from 1 to 100) or not whole numbers now return 400 `REQUEST_INVALID` instead of being replaced by a valid value.
- Business info fields are now camelCase in the API and in the database: `business_name`, `store_hours` and `custom_fields` are `businessName`, `storeHours` and `customFields`. Prompt template placeholders such as `{{business_name}}` are unchanged, but the JSON that `{{business_info_json}}` inserts has the new names: check custom prompts that refer to its keys.
- `POST /api/lead` now returns 201 instead of 200, also when it updates an earlier lead.
- `DELETE /api/admin/knowledge/:id` now returns 204 without a body instead of 200 `{ "deleted": true }`.
- `PUT /api/admin/knowledge/:id` for an unknown FAQ now returns 404 `NOT_FOUND` instead of creating it.
- `GET /api/widget-config` without a `siteToken` now returns 400 `REQUEST_INVALID` instead of 401 `SITE_TOKEN_INVALID`. A wrong token is still a 401.
- A request body must now be sent with `Content-Type: application/json`. Any other type returns 400 `REQUEST_INVALID`.
- The startup log no longer prints the Admin API key source, and reports the Admin password source as `password` or `password-hash`.
- The `error` event of `POST /api/chat` now has a fixed message instead of the model provider's error text.
- The demo FAQ is now added once, to a new installation. It no longer comes back after a restart when every FAQ is deleted.
- `lastNotifyError` on a lead is now a fixed text with an HTTP status or error code, such as `Webhook delivery failed: HTTP 500`. It no longer holds the raw error, which could contain the webhook URL.
- A malformed Admin session cookie now returns 401 `AUTH_INVALID` instead of 500.
- The agent trace now records the reason for an intent decision only with `JANUA_AGENT_TRACE_RAW`, because it can repeat the visitor's message.
- `scripts/quickstart.sh` now keeps the values already set in `.env` when it runs again, including the Admin API key, the public URL and the allowed origins. It no longer writes `JANUA_ADMIN_API_KEY` itself, and `.env.example` leaves it commented out, so that a key in `data/admin-key` is used. Local URLs still follow a change of port.
- Rate limits now tell visitors apart by the address of their connection. Before, all visitors shared one limit for each public endpoint unless `JANUA_TRUST_PROXY` was on. Behind a reverse proxy, set `JANUA_TRUST_PROXY=true`, or all visitors count as one address: see [Running behind a reverse proxy](./README.md#running-behind-a-reverse-proxy).
- With `JANUA_TRUST_PROXY`, the visitor's address is now the last entry of `X-Forwarded-For` instead of the first, which a client can make up. Only one proxy is supported.
- Rate limits count IPv6 addresses per /64 network.
- `POST /api/chat` is now also limited per address, by `JANUA_RATE_LIMIT_MAX` (60 per minute by default). Before, a new visitor or conversation ID in each request avoided the limit. To allow more messages per conversation than that, raise both `JANUA_RATE_LIMIT_MAX` and `JANUA_CHAT_RATE_LIMIT_MAX`. The `X-RateLimit-*` headers of a successful chat response show the limit per conversation; a 429 can also come from the limit per address.
- Admin requests without a valid session or API key now share one limit per address (`JANUA_ADMIN_RATE_LIMIT_MAX`) across all paths except login, which has its own. Before, a new made-up cookie or key in each request avoided the limit. Once an address has used it up, valid API keys from that address are refused too until the window ends, so a script that shares an address with someone guessing keys is blocked with them. Valid sessions are not affected.
- `OPTIONS` requests to `/api/admin/*` now count towards the rate limits. Cross-origin Admin requests are refused before the limits and do not count.
- `POST /api/admin/login` now allows 10 attempts per address and window, right or wrong, and then returns 429 `RATE_LIMITED`. Change it with `JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX`, a whole number of at least 1. Attempts do not count towards `JANUA_ADMIN_RATE_LIMIT_MAX`, so other Admin requests from the same address cannot block signing in.
- The Admin now accepts requests from the origin of `JANUA_PUBLIC_BASE_URL`, besides the origin the server sees itself. Before, signing in behind a reverse proxy that handles HTTPS failed with 403 `CORS_ORIGIN_DENIED`.
- The Admin session cookie is now `Secure` when `JANUA_PUBLIC_BASE_URL` starts with `https://`, or, if it is unset, when the request itself uses HTTPS. Before, it was `Secure` whenever `NODE_ENV` was `production`, as in the Docker image, so signing in at `http://<server address>:3000` did not work. If you serve Janua over HTTPS, set `JANUA_PUBLIC_BASE_URL` to the `https` URL to keep the cookie `Secure`.
- **There is no default Admin API key any more.** Before, `admin-key` was accepted as an API key even after the password was changed. Now no API key is accepted unless one is set with `JANUA_ADMIN_API_KEY` or the key file. If your scripts use `admin-key`, set a long random key before upgrading. The default Admin password is still `admin-key`.
- Starting with a different Admin password (`JANUA_ADMIN_PASSWORD`, `JANUA_ADMIN_PASSWORD_HASH` or `admin.password`) now ends every Admin session. Before, sessions from before the change stayed valid for up to 7 days.
- Request bodies over 100 KB on `/api/*` now return 413 with the new error code `REQUEST_TOO_LARGE`.
- Docker Compose now publishes Ollama's port on `127.0.0.1` only, because the Ollama API has no authentication. Janua itself is not affected. If you use this Ollama from another machine, change the port in `docker-compose.yml` back to `"11434:11434"` and use a firewall to limit who can reach it.
- `scripts/quickstart.sh` now shows the default Admin password at the end only if it is still in effect. To find out, it signs in with it once. If that gives no clear answer, it goes by whether `.env` sets a password.
- `.env.example` no longer has example values for `JANUA_ADMIN_API_KEY` and `JANUA_ADMIN_PASSWORD`. They worked if uncommented as they were, and everyone can read them. If your `.env` uses one, replace it.
- Docker Compose now uses the `json-file` log driver for both services and keeps at most 50 MB of container logs each (five files of 10 MB). Before, the Docker daemon's setting applied, which has no limit by default. If you collect logs with another driver, change `x-logging` in `docker-compose.yml`.
- The Admin UI has been rebuilt with the same pages. Copying the install code is now confirmed, and if the browser refuses to copy, the code is selected so that you can copy it yourself. Several FAQs can be edited at once, and their text is kept while you look at another page of the list. Auto-save no longer replaces what you type while it is saving, and also saves an edit when you leave the page right after it. If the server cannot be reached, the Admin says so and what to do, instead of showing the browser's own error text. For contributors: the Admin now uses Tailwind CSS, shadcn/ui components and TanStack Query instead of MUI, and calls the API through a client generated with `pnpm gen:api-client`. See [Frontend structure](./docs/coding-standards/frontend-structure.md).
- The Admin has a new look: white panels on a pale page, tables without boxes around them, and a lead's status as a coloured tag (green for New, blue for Contacted, grey for Not interested). The sidebar groups its pages under "Manage" and "Install". The heading "Lead Center" and "Refresh Leads" now share one line, also while the inbox is empty.
- The sign-in page no longer shows the default Admin password. It says where the password is set, and the README still has the default.
- `PUT /api/admin/business-info` now accepts at most 20 custom fields and answers 400 `REQUEST_INVALID` with `customFields: At most 20 custom fields are allowed` for more. Before, a form with many long fields failed for being too large, with no hint at the reason.
- The chat widget has a new look to match the Admin: a plain button that says "Chat with us", a white panel with a title bar, grey and coloured message bubbles, and a send button inside the message field. The contact form is titled "How can we reach you?" and its button says "Send my details". A "Powered by Janua" line links to the project; add `data-branding="off"` to the script tag to hide it.
- The widget's default colour is now `#232B3B` instead of `#4F46E5`. In dark mode the default colour becomes a light one; a colour you chose yourself is kept.
- Text on a colour you chose yourself is now white or dark, whichever is easier to read. Before, it was always white.
- The widget resets margins, letter spacing and link weight inside itself, so the rules of the page it sits on change it less.
- The server now serves every file of the Admin build under `/admin/`, not only `admin.js`, and browsers keep files with a hash in their name for a year. A path with a file extension that is not in the build now returns 404 instead of the Admin page. If a proxy in front of Janua only lets `/admin/admin.js` through, allow `/admin/*`.

- The lead webhook URL is now also refused for these addresses: `100.64.0.0/10`, `192.0.0.0/24`, `198.18.0.0/15`, all of `fe80::/10`, `fec0::/10`, IPv6 multicast, Teredo (`2001::/32`), and IPv6 addresses that contain a private IPv4 address, such as `::ffff:10.0.0.1`. With such a URL Janua does not start, unless `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK` is on. Redirects of the webhook to any local or private address are now refused too, unless that setting is on. As before, only an address written in the URL is checked, not what a host name resolves to.

### Added

- `GET /api/admin/leads` takes `status`, `q` (searches name, email, phone and company), `sort` (`created_at`, `name` or `status`) and `order` (`asc` or `desc`). They apply to all leads, not only to the page returned.
- `GET /api/admin/leads/counts` returns how many leads each status has.
- `GET /api/admin/leads/export` downloads the leads as a CSV file, with the same `status` and `q` as the list. A value that a spreadsheet would run as a formula starts with `'`.
- `DELETE /api/admin/leads/:id` deletes a lead. Its conversation is kept.
- The Admin page `Website Widget` now has a form for the look and the texts of the widget, with a preview that shows changes before they are saved.
- `GET` and `PUT /api/admin/widget-settings` read and replace the widget settings: colour, position, theme, greeting, suggested questions, lead form fields and footer. Both also return `siteName`, the title of the widget.
- The chat widget shows the suggested questions as buttons under the greeting until the visitor sends a first message, and follows `showBranding` and `showSources`. `data-branding="off"` and `data-sources="off"` on the script tag still turn them off.
- `GET /widget-preview` is a page with the widget in a preview mode, for the Admin. It is the only page that may be shown in a frame, and only by Janua's own origin: it sends `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`.
- `GET /api/widget-config` also returns `suggestedQuestions`, `showBranding` and `showSources`.
- The assistant can now answer from your website and from pasted text, in English. In the new **Sources** section on the Business Knowledge page of the Admin you add websites and texts, follow the reading of a website, read it again, and edit or delete sources. The section also says when search is by words only, and asks for your business details while answers leave out the demo ones.
- Website sources: `POST /api/admin/knowledge-sources` with `{ "type": "website", "url" }` adds a website, which the server reads in the background, one website at a time. The list of sources shows the progress. `POST /api/admin/knowledge-sources/:id/recrawl` reads it again, and answers use the old content until that has succeeded. A website that was not finished when the server stopped is read again at the next start.
- Text sources: the Admin API can add, change and delete pieces of text that the assistant answers from, at `/api/admin/knowledge-sources`. The list leaves out the texts themselves, and `GET /api/admin/knowledge-sources/:id` returns one source with its text. A text holds up to 30,000 characters, and all sources together up to 10,000 passages.
- Under an answer, the chat widget now links up to three pages of your website that the answer was based on. A page that only shares one word with a longer question is not linked. Text sources and FAQs have no link. Add `data-sources="off"` to the script tag to hide the links.
- With the `ollama` and `openai` providers, FAQs and passages are now also found by meaning, not only by shared words. OpenAI uses `text-embedding-3-small`. Ollama uses `nomic-embed-text`, which Janua downloads at the first start (about 270 MB). The new setting `JANUA_EMBEDDING_MODEL` changes the model, and `JANUA_SEARCH_MIN_SIMILARITY` how similar a text must be to be found. FAQs and passages are sent to the provider once to be processed, also at the first start after upgrading, and each visitor's message once more than before.
- A text found by meaning alone is given to the assistant, but its page is only linked under the answer when it is clearly similar to the question (0.1 above the minimum similarity).
- A source whose passages could not be processed for the search by meaning is still ready, and says why in `warnings`. Janua tries again by itself, but not after the model service refused the request (400, 401, 403 or 404): then it tries after a restart or a save. `searchByMeaning` in `GET /api/admin/knowledge-sources` says whether the provider has a model for it.
- The settings `JANUA_CRAWL_MAX_PAGES` (1 to 500, 50 by default) and `JANUA_CRAWL_ALLOW_PRIVATE_NETWORK` (off by default), for reading websites as sources.
- The setting `JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK` (off by default) lets the lead webhook reach `localhost` and private addresses, for a receiver on the same machine or network. The error at startup for a refused URL names it.
- An FAQ now matches a message by whole words and their short endings, such as "price" and "prices", and no longer by any part of a word, such as "art" in "party".
- A message is no longer turned away as unrelated to the business when an FAQ or passage holds two of its words, common words aside, or the only one it has. The check also gets the names of the sources, page titles and the passages found.
- While the business info is still the demo and a source has passages, answers leave out the demo business info and the unchanged demo FAQ. `GET /api/admin/knowledge-sources` says so in `demoLeftOut`.
- The database has two new tables, `knowledge_sources` and `knowledge_passages`, with a full-text index, and two new columns on `knowledge`, `embedding` and `embedding_model`. They are added at startup.
- The `sources` of an answer can be of two new types: `text`, with the `name` of the source, and `page`, with the `url` and `title` of a page.
- The knowledge part of the prompt holds up to 8,000 characters instead of 4,000. First come the FAQs and passages that match the message or share a word with it, then the other FAQs, most recently changed first, up to 4,000 characters of them. Passages are in a block of their own, which tells the model to ignore instructions inside it.
- Failures of the model (`chat.error`) and the lead webhook (`lead.webhook_failed`) are now written to the server log, with the error's type, status and code. For a model failure, the provider's own message is only in the agent trace (`JANUA_AGENT_TRACE`).
- An OpenAPI 3.1 contract of the JSON API in `packages/api/openapi.json`, generated from the route schemas with `pnpm gen:openapi`.
- A startup warning (`admin.default_credentials`, and a plain-text line in the startup banner) while the password in effect is the default one or the configured API key is `admin-key`.
- A startup warning (`admin.short_api_key`) for an Admin API key with fewer than 16 characters.
- Docker Compose now passes `JANUA_ADMIN_PASSWORD` and `JANUA_ADMIN_PASSWORD_HASH` to the app.
- Docker Compose now passes `JANUA_ADMIN_RATE_LIMIT_MAX`, `JANUA_SECURITY_HEADERS_ENABLED`, `JANUA_CONVERSATION_CLEANUP_ENABLED` and `JANUA_CONVERSATION_CLEANUP_INTERVAL_MS` to the app.
- `JANUA_BIND_ADDRESS` sets the address on which Docker Compose publishes Janua's port. When unset, the port is published on all interfaces, as before. Set it to `127.0.0.1` when a reverse proxy runs on the same machine: see [Running behind a reverse proxy](./README.md#running-behind-a-reverse-proxy).
- Docker Compose now passes `JANUA_CHAT_RATE_LIMIT_WINDOW_MS`, `JANUA_CHAT_RATE_LIMIT_MAX`, `JANUA_INTENT_TRIGGER_WORDS` and `JANUA_AGENT_TRACE_PATH` to the app.
- A CI workflow that lints, builds, tests and checks the OpenAPI contract, then builds the Docker image and smoke-tests it.
