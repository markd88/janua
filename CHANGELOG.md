# Changelog

## Unreleased

Janua has no compatibility guarantees yet. Check these before upgrading.

### Changed

- **Renamed** `ADMIN_API_KEY` to `JANUA_ADMIN_API_KEY`. The old name is ignored.
- **Renamed** `LEAD_WEBHOOK_URL` to `JANUA_LEAD_WEBHOOK_URL`. The old name is ignored.
- Invalid configuration now stops startup instead of being silently replaced by a default. This covers environment variables (non-numeric numbers, booleans other than `true`, `false`, `1` or `0`, unknown LLM providers, `openai` without `OPENAI_API_KEY`) and malformed or wrongly typed `agent-config.json`.
- An empty environment variable or an empty string in `agent-config.json` now counts as unset. For example, `"webhookUrl": ""` no longer hides `JANUA_LEAD_WEBHOOK_URL`, and an empty `JANUA_ALLOWED_ORIGINS` allows every origin.
- Every failed request now answers with `{ "error": { "code", "message" } }`, including unmatched routes (404 `NOT_FOUND`, previously plain text) and unexpected failures (500 `SERVER_ERROR` with the fixed message `Internal server error`; details only go to the server log).
- `PATCH /api/admin/leads/:id/status` for a missing lead now returns 404 `NOT_FOUND` instead of 400 `REQUEST_INVALID`.
- `DELETE /api/admin/knowledge/:id` for a missing FAQ now returns 404 `NOT_FOUND` instead of 200 `{ "deleted": false }`.
- A `REQUEST_INVALID` message for a body that fails validation now lists every invalid field as `field: reason`. A body that is not JSON gets `Request body must be valid JSON`.
- `POST /api/lead` no longer returns internal error messages in a 500 response.
- Storage failures in `GET /api/widget-config`, `POST /api/conversation/restore`, `POST /api/chat` and `POST /api/lead` are no longer reported as 401 `SITE_TOKEN_INVALID`; they return 500 `SERVER_ERROR`.
- The default migrations directory is now `packages/api/src/db/migrations`.
- In `GET /api/admin/settings`, `runtime.nodeEnv` is now `production` or `development`, `runtime.publicBaseUrl` has no trailing slash, and `runtime.databaseConfigured` is always `true`.
- The startup log no longer prints the Admin API key source, and reports the Admin password source as `password` or `password-hash`.

### Added

- A startup warning (`admin.default_credentials`) while the default Admin password or API key is in use.
- Docker Compose now passes `JANUA_ADMIN_PASSWORD` and `JANUA_ADMIN_PASSWORD_HASH` to the app.
