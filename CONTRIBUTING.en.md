# Contributing

[日本語](CONTRIBUTING.md) | English

Bug reports, feature ideas and pull requests are welcome. Write issues and pull requests in Japanese or English.

## Issues

- Open bug reports and feature requests from the [issue templates](https://github.com/izu12ki/tact/issues/new/choose).
- Search for an existing issue on the same topic first.
- **Don't open issues for vulnerabilities.** Report them privately as described in [SECURITY.en.md](SECURITY.en.md).

## Before a pull request

For small bug fixes and typo fixes, send a pull request directly.

For new features, changes to screen or API behavior, DB schema changes, or new dependencies, discuss them in an issue first, so that work isn't wasted on a direction that doesn't fit.

## Development environment

[mise](https://mise.jdx.dev/) installs Node.js and pnpm. The DB is a local D1 (a SQLite file that Cloudflare's Vite plugin creates in `apps/web/.cloudflare/state`), so you don't need to start a separate server.

```bash
mise install
pnpm install
cd apps/web
cp .dev.vars.example .dev.vars   # change BETTER_AUTH_SECRET
pnpm db:migrate:local            # create the tables in the local D1
pnpm dev                         # http://localhost:5173
```

See [Local development](https://tact-docs.hirano-i.workers.dev/en/contributing/local-dev/) in the documentation for details. Start the documentation site with `pnpm docs:dev`.

## Making changes

### Where code goes

- Put business logic and permission checks in `apps/web/src/lib/server/services/`, and add unit tests there.
- Screens (`apps/web/src/routes/`) only call services.
- Check major operations that span screens with E2E tests (`apps/web/e2e/`). Tests run in parallel, so each test creates its own projects and users (see the top of `apps/web/e2e/support.ts`).
- Screen text lives in `apps/web/messages/<locale>/*.json` (Japanese and English). See [`apps/web/messages/README.md`](apps/web/messages/README.md) for the conventions and glossary.

### Changing the DB schema

When you change `apps/web/src/lib/server/db/schema.ts`, generate a migration and commit it with the change.

```bash
cd apps/web
pnpm db:generate --name <what-changed>
pnpm db:migrate:local
```

`pnpm db:migrate:local` (`pnpm db:migrate:remote` in production) converts the migrations in `drizzle/` into a form that `cf d1 migrations apply` reads (`pnpm db:sync`, output to the gitignored `.d1-migrations/`), then applies them.

People who self-host run the migrations themselves on every update. Make sure existing data stays intact and that defaults for new columns make sense.

### D1 constraints

The DB is Cloudflare D1. Its SQL is SQLite, with the constraints below. The unit-test DB (`createTestDb`) reproduces 1–4, so violations fail the tests.

1. `db.transaction()` isn't available. Put writes that must succeed or fail together in `db.batch()` (a batch runs as one transaction).
2. A query can bind up to 100 variables. For `IN`, use `inList` from `apps/web/src/lib/server/db/limits.ts` instead of `drizzle-orm`'s `inArray` (enforced by ESLint), and split multi-row inserts with `insertChunks`.
3. Selects inside `db.batch()` return rows keyed by column name, so columns with the same name (such as `id` or `name` from joined tables) overwrite each other. When you join inside a batch, alias the columns (`` sql`${column}`.as('alias') ``).
4. LIKE patterns are limited to 50 bytes (about 16 Japanese characters). For substring matches on user input, use `instr` instead of LIKE.
5. On the Workers Free plan, a request can make up to 50 queries (`db.batch()` counts as one). When queries grow with the number of people or items, batch them or send them from the screen in parts (the Backlog user import sends 8 people at a time).
6. Foreign key constraints can't be turned off. In migrations that rebuild a table (the ones where drizzle emits `PRAGMA foreign_keys=OFF`), `DROP TABLE` deletes the `ON DELETE CASCADE` child rows. Don't rebuild tables that other tables reference. `pnpm db:sync` replaces `PRAGMA foreign_keys=OFF` with `PRAGMA defer_foreign_keys = on`, but that only prevents constraint-violation errors.

### CPU time

The Workers Free plan allows 10 ms of CPU time per request. Every round trip to D1 costs CPU time, so put the reads of one screen (a load or remote query) into a single batch (see the top of `apps/web/src/lib/server/services/project-access.ts`). Reads sent with `ctx.readBatch` are combined into one round trip when they are issued together in the same request. For measuring and checking on the free plan, see [Local development](https://tact-docs.hirano-i.workers.dev/en/contributing/local-dev/) in the documentation.

### Documentation

For changes users can see, update the documentation in the same pull request.

- Steps, settings and screens: `apps/docs/src/content/docs/` (Japanese) and `apps/docs/src/content/docs/en/` (English). Update both.
- REST API: `skills/tact/reference.md` (and `SKILL.md` if needed)

### Changesets

Add a changeset to changes that affect users (new features, bug fixes, changes to settings or steps).

```bash
pnpm changeset
```

Choose the `web` package. The summary goes into the release notes as is, so write it for users. If the change needs a DB migration, a new Cloudflare resource or a new environment variable, say so in the summary. See [.changeset/README.md](.changeset/README.md) for choosing the bump type and when a changeset isn't needed.

### Commit messages

Use the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) format.

```text
feat(web): show the project name in bold in the sidebar
fix(web): keep category order stable
docs: describe multiple categories in the API reference
```

| Type           | When                                      |
| -------------- | ----------------------------------------- |
| `feat`         | New features                              |
| `fix`          | Bug fixes                                 |
| `docs`         | Documentation only                        |
| `test`         | Tests only                                |
| `refactor`     | Code cleanup that doesn't change behavior |
| `perf`         | Performance improvements                  |
| `style`        | Formatting only                           |
| `ci` / `chore` | CI, build, configuration and the like     |

The scope is where you changed things (`web`, `e2e` and so on). Put only one change in each commit.

## Checks

Before sending a pull request, make sure all of these pass. CI runs the same ones.

```bash
pnpm lint
pnpm check
pnpm test:unit
pnpm test:e2e     # the first time, run pnpm --filter web exec playwright install chromium
pnpm docs:build   # if you changed the documentation
```

Fix formatting with `pnpm --filter web format`.

## Pull requests

- Target `main`. Keep each pull request to one topic.
- Follow the template: what you changed and why, and how you checked it. Add screenshots for screen changes.
- If there is a related issue, write `Closes #123`.

## License

Changes you contribute are published under the same [MIT License](LICENSE) as this repository.
