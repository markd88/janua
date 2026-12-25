# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, [open an issue](https://github.com/markd88/janua/issues) first, so that you do not build something that does not fit the [roadmap](./ROADMAP.md). For a security problem, see [SECURITY.md](./SECURITY.md).

## Run it

You need Node.js 26 or newer and pnpm 12. With fnm or nvm, the included `.nvmrc` selects the right Node.js version. Node.js 26 does not include Corepack, so install pnpm with npm:

```bash
npm install -g pnpm@12.30.1
pnpm install
```

Run the API, widget and Admin in watch mode, with the `fake` provider unless you set another:

```bash
pnpm dev
```

Open `http://localhost:3000/admin` (password `admin-key`) or `http://localhost:3000/demo`. Reload the page to see changes to the Admin and the widget. If port 3000 is in use, set `PORT`.

`pnpm dev` runs the server from `packages/api`, so it differs from Docker in two ways: it does not read `.env`, so set variables in your shell, and relative paths start there. By default the database is `packages/api/data/janua.db` and the config file is `packages/api/config/agent-config.json`.

To run your code in Docker, as users do:

```bash
./scripts/quickstart.sh --build
```

## Read first

- [Architecture](./docs/architecture.md): how a message becomes a lead, and where data is stored.
- [Backend structure](./docs/coding-standards/backend-structure.md): where code goes, and how to add an endpoint or background work.
- [Frontend structure](./docs/coding-standards/frontend-structure.md): how the Admin is organized, and how to add a page.
- [Practices](./docs/coding-standards/practices.md): naming, errors, tests and dependencies.

Coding agents start from [AGENTS.md](./AGENTS.md).

## Make a change

1. **Write the test first**, and see it fail for the reason that you expect.
2. **After a change to a route or schema of the API**, generate the contract and the Admin's client, and commit them:

   ```bash
   pnpm gen:openapi
   pnpm gen:api-client
   ```

3. **Describe it in the [changelog](./CHANGELOG.md)**, under `Unreleased`, if someone who runs Janua will notice it.
4. **Update the documents** that it makes untrue. A test checks their links.
5. **Before each commit**, run both. `pnpm check` builds, type-checks and tests, but does not run lint. Stop `pnpm dev` before, or the build of the Admin refuses to run:

   ```bash
   pnpm lint
   pnpm check
   ```

On every pull request, CI runs the same, checks that the generated files are up to date, and starts the Docker image once.

### Changes to the database

Installations apply new migrations when they start, and cannot undo them. Janua also refuses a database with a migration that it does not know, and recognises each by its timestamp. So once a migration is pushed:

- **Never change its `when`** in `packages/api/src/db/migrations/meta/_journal.json`. An installation that has run it would refuse its own database.
- **Never edit its SQL in a way that changes what it does.** Installations that have run it do not run it again, and would then differ from new ones. Add another migration instead.

[Database changes](./docs/coding-standards/backend-structure.md#database-changes) has the steps for a new one.

### Dependencies

Only add versions that were published at least 24 hours ago, because malicious releases are often found within a day. pnpm holds newer ones back. Do not relax this: never add `minimumReleaseAgeExclude`. If a version is too new, pin the one before it. The packages that may run a script when they are installed are in `allowBuilds`, and that list should stay as short as it is.

## Releases

For maintainers. Pushing a version tag publishes the image and a GitHub release, so only a maintainer pushes one, and never a tool or an agent by itself.

1. Set the version in `packages/api/package.json`. No other file has it, but the contract repeats it: run `pnpm gen:openapi` and `pnpm gen:api-client`.
2. In the changelog, give what is under `Unreleased` a heading such as `## 0.3.0 (2027-01-31)`, and begin it with `### What you must do`, also if that is nothing. This section becomes the notes of the release.
3. Commit, push to `main`, and wait for CI.
4. Rehearse it. This checks, builds and starts the images as a release does, and publishes nothing:

   ```bash
   gh workflow run release.yml -f tag=v0.3.0
   ```

5. Push the tag:

   ```bash
   git tag -a v0.3.0 -m "Janua 0.3.0"
   git push origin v0.3.0
   ```

[`release.yml`](./.github/workflows/release.yml) then refuses a tag that does not match the version or has no section in the changelog, and one whose commit is not on `main`, also in a rehearsal. It runs CI, builds and starts an image on each architecture, and only then gives them the names `0.3.0`, `0.3` and `latest` and creates the release. `0.3` and `latest` never move back to an older version.

- **If a run fails**, run its failed jobs again. If the code has to change, release the next patch version: a published version is never replaced. If the run failed before the image had the name `0.3.0`, nothing was released, and you can use the number again instead: delete what the run left of the package on GitHub (`0.3.0-amd64`, `0.3.0-arm64`), and move the tag.
- **The first image of a new package is private** on GitHub. Make it public in the settings of the package, or nobody else can pull it. Until then, the quickstart builds from source.
- **`docker-compose.yml` on `main` has to work with the last release**, because people update the two separately. Add variables, but do not rename or remove one that the last release needs.
