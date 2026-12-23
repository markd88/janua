# Working on Janua

Janua is a self-hosted AI lead-capture chat widget. It is a pnpm monorepo: `packages/api` (server), `packages/admin` (Admin UI), `packages/widget` (embeddable script).

## Read before you change code

- [Architecture](docs/architecture.md): how a message becomes a lead, where data is stored, where configuration comes from.
- [Backend structure](docs/coding-standards/backend-structure.md): where code goes, which layer may import which, checklists for endpoints and database changes.
- [Practices](docs/coding-standards/practices.md): naming, errors, configuration, logging, tests, dependencies.
- [Frontend structure](docs/coding-standards/frontend-structure.md): where Admin code goes, how it loads data, handles errors and is tested, checklists for pages, queries and forms.
- [API contract](packages/api/openapi.json): generated, do not edit.

## Commands

Needs Node.js 26 and pnpm 12.

```bash
pnpm install
pnpm dev            # API, widget and Admin on http://localhost:3000
pnpm lint           # ESLint and Prettier
pnpm check          # build, type-check and test; does not run lint
pnpm gen:openapi    # after changing a route or schema
pnpm gen:api-client # after gen:openapi: updates the Admin's API client
```

CI also runs `pnpm check:openapi` and `pnpm check:api-client`, which fail if a generated file is out of date. Run them after staging the generated files.

Run `pnpm lint` and `pnpm check` before every commit.
