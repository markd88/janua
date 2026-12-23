# Working on Janua

Janua is a self-hosted AI lead-capture chat widget. It is a pnpm monorepo: `packages/api` (server), `packages/admin` (Admin UI), `packages/widget` (embeddable script).

## Read before you change code

- [Architecture](docs/architecture.md): how a message becomes a lead, where data is stored, where configuration comes from.
- [Backend structure](docs/coding-standards/backend-structure.md): where code goes, which layer may import which, checklists for endpoints and database changes.
- [Practices](docs/coding-standards/practices.md): naming, errors, configuration, logging, tests, dependencies.
- Frontend structure: coming with the admin rebuild.
- [API contract](packages/api/openapi.json): generated, do not edit.

## Commands

Needs Node.js 26 and pnpm 12.

```bash
pnpm install
pnpm dev            # API, widget and Admin on http://localhost:3000
pnpm lint           # ESLint and Prettier
pnpm check          # build, type-check and test; does not run lint
pnpm gen:openapi    # after changing a route or schema
```

Run `pnpm lint` and `pnpm check` before every commit.
