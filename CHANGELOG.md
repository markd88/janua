# Changelog

## Unreleased

Janua has no compatibility guarantees yet. Check these before upgrading.

### Changed

- **Renamed** `ADMIN_API_KEY` to `JANUA_ADMIN_API_KEY`. The old name is ignored.
- **Renamed** `LEAD_WEBHOOK_URL` to `JANUA_LEAD_WEBHOOK_URL`. The old name is ignored.
- Invalid configuration now stops startup instead of being silently replaced by a default. This covers environment variables (non-numeric numbers, booleans other than `true`, `false`, `1` or `0`, unknown LLM providers, `openai` without `OPENAI_API_KEY`) and malformed or wrongly typed `agent-config.json`.
- An empty environment variable or an empty string in `agent-config.json` now counts as unset. For example, `"webhookUrl": ""` no longer hides `JANUA_LEAD_WEBHOOK_URL`, and an empty `JANUA_ALLOWED_ORIGINS` allows every origin.
- The default migrations directory is now `packages/api/src/db/migrations`.
- In `GET /api/admin/settings`, `runtime.nodeEnv` is now `production` or `development`, `runtime.publicBaseUrl` has no trailing slash, and `runtime.databaseConfigured` is always `true`.
- The startup log no longer prints the Admin API key source, and reports the Admin password source as `password` or `password-hash`.

### Added

- A startup warning (`admin.default_credentials`) while the default Admin password or API key is in use.
- Docker Compose now passes `JANUA_ADMIN_PASSWORD` and `JANUA_ADMIN_PASSWORD_HASH` to the app.
