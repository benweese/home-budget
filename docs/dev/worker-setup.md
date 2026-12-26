# Worker notes: config, headers and database

Moved out of `apps/worker/CLAUDE.md` so the file that loads on every session stays short. Covers the generated config, the public demo mode, the `/api/*` headers, the deployed check and the D1 and Drizzle rules. The rules are unchanged; the folder's `CLAUDE.md` keeps the short list of rules that prevent real mistakes and links here.

## Config, headers and the deployed check

The Cloudflare Worker: a Hono app for `/api/*`. Workers Static Assets serves `../web/dist` before the Worker
runs; only `/api/*` reaches it (`run_worker_first`), other unknown paths get `index.html` (SPA fallback).

- Tests run inside workerd via `@cloudflare/vitest-plugin` (`vitest.config.ts` reads `wrangler.jsonc`).
  Call the Worker with `exports.default.fetch()` from `cloudflare:workers`.
- After changing `wrangler.jsonc`, run `npm run cf-typegen -w @home-budget/worker` and commit
  `worker-configuration.d.ts`.
- The plugin adds `nodejs_compat` during tests even if the config lacks it: keep the flag in `wrangler.jsonc`.
- Fake timers don't reach the KV / R2 / cache simulators.
- `wrangler.jsonc` stays local only (`workers_dev: false`, no account ID, no secrets). A deployment uses a generated
  config instead: `npm run config:generate -w @home-budget/worker -- --mode demo|production|public-demo` writes the gitignored
  `wrangler.generated.jsonc` from `D1_DATABASE_ID`, `TEAM_DOMAIN`, `POLICY_AUD` and an optional `CUSTOM_DOMAIN`
  (a `routes` entry; Access must cover that host before the deploy, see `docs/deploy.md`). It also binds the backup
  bucket `BACKUPS`, named per mode, and Workers AI as `AI` (Bob), and turns on Workers Issues (logic and refusals in
  `scripts/generate-config-lib.ts`, tests in `scripts/generate-config.test.ts`, a Node project; commands in
  `docs/deploy.md`). Change a fixed part of `wrangler.jsonc` (assets, migrations folder, compatibility, `DB`, `BACKUPS`) and
  the generator's copy together: a test fails when they differ.
- **Public demo (`--mode public-demo`, ADR 0021):** the generator's third mode writes an assets-only config (no `main`, no bindings,
  no variables, an empty `crons` list that removes the old hourly trigger: a stranger can only be given the built files). Same Worker name as `demo`. It takes only `CUSTOM_DOMAIN`
  (`workers_dev` is on only without one) and ignores the Access settings. Logic in `scripts/generate-config-lib.ts`
  (`validatePublicDemo`, `buildPublicDemoConfig`), tests in `scripts/public-demo-config.test.ts` against the fixture
  `public-demo-config.golden.ts`. Don't add a binding or a variable to it: the deployed site is checked by `npm run security:check:public`
  (`scripts/public-demo-check-lib.ts`), and docs/deploy.md ("Public demo") lists the steps to take Access off and wipe the old demo.
- **`/api/*` headers** (`src/index.ts`, on every answer: errors, 404s, 405s, 413s and the 500 included): `Cache-Control: no-store`,
  `Strict-Transport-Security: max-age=63072000; includeSubDomains`, CSP `default-src 'none'; frame-ancestors 'none'`,
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, a closed `Permissions-Policy`. No CORS header is ever set.
  `test/api/security-headers.test.ts` holds all of it, the 500 with no detail, and the logging audit (the only `console` calls in
  `src/` are `errors.ts`, which writes the error's kind, and two in `jobs/bodies.ts`, the health check's and the backup's own sentences; a test greps for any other). Don't `export` anything but the app and
  `AppType` from `src/index.ts`: workerd treats every export of the main module as an entrypoint. Static files get
  `apps/web/public/_headers` (HSTS and DENY too).
- **Deployed check:** `npm run security:check -- https://<site>` (`scripts/security-check.mjs`, logic and tests in
  `scripts/security-check-lib.ts`); what it can and can't see behind Access is in `docs/deploy.md`. A change to the headers
  above changes its rules too.
- Unknown `/api/*` paths are JSON 404s. `GET /api/health` → `{ "status": "ok" }`, `no-store`; `?check=pull` adds the missed-run check (200 / 503, see Hourly jobs).
- `npm run app:a11y` (repo root) runs this under `wrangler dev` and checks the real responses.

Plain-language tour of the tables, roles, sign-in (verified, and the local stub) and clock override: `docs/data-model.md` (ADR 0018 for why).
Keep it in step when the schema, `access.ts`, `auth.ts` or `clock.ts` change.

## Database (D1 + Drizzle; ADR 0014)

- **Layout:** `src/db/schema.ts` (tables) · `enums.ts` (fixed choices, checked against core types) · `checks.ts` (shared
  CHECK SQL) · `map.ts` (pure row ↔ core type mapping) · `settings.ts` (effective-dated reads, `householdSettings`) ·
  `seed.ts` (`addamsSeedRows`, `seedAddams(db)`) · `seed-sql.ts` (the same rows as SQL) · `index.ts` (`createDb(env.DB)`).
  `migrations/` holds the generated SQL; `scripts/write-seed-sql.mjs` writes the local seed script.
- **Changing the schema:** edit `schema.ts`, run `npm run db:generate -w @home-budget/worker`, commit the SQL and
  `migrations/meta`. Never edit an applied migration. Triggers go in a hand-written migration
  (`drizzle-kit generate --custom --name=…`). `test/db/migrations.test.ts` fails when an enum list, a cents column or
  a trigger drifts from the migrations.
- **Rules the database enforces:** integer cents (safe range), 0 / 1 flags, real dates / ISO timestamps, fixed
  choices, archive instead of delete (DELETE triggers) and no `INSERT OR REPLACE` over an existing row or unique key
  (REPLACE deletes without firing DELETE triggers), ids and keys that never change, append-only audit and pull logs,
  `NO ACTION` foreign keys. Keep GLOB / LIKE patterns at 50 bytes
  or less (D1 refuses longer ones; the test scans for it) and statements at 100 bound values or fewer.
  In a CHECK use `IS`, not `=`, against `date()` / `time()`: NULL passes a CHECK.
- **Tests:** `vitest.config.ts` reads the migrations and `test/setup.ts` applies them, so every test file starts on an
  empty, migrated D1 of its own (the tests inside one file share it: seed in `beforeAll`, use unique ids, and
  remember nothing can be deleted). `test/db/helpers.ts` has `testDb()`, `failure()`, `expectSeeded()`.
  For read-route tests: `await seedAddams(createDb(env.DB))`, then call `exports.default.fetch()`.
- **Local database:** `npm run db:reset:local -w @home-budget/worker` wipes the local D1, migrates and seeds it;
  `db:migrate:local` and `db:seed:local` do the two steps. `wrangler dev` uses the same local state. The seed is a
  script on `--local` only; there is no seed route. The `DB` binding in `wrangler.jsonc` is a placeholder
  (`"local"`): demo and production bind their own in the generated config (above).
- **A recurring item's owner (MR-186):** there is no column. `loadHousehold` also reads the (not archived) aliases, and `forecastInput` gives each recurring item `ownerId` = core's `aliasOwnerOf` on its name, so the Ledger's Planned row shows it.
- **Stored but checked in the Worker:** an entry's or alias's `owner` is a person id or `household` (no FK, there is
  no household row); a weekly amount only belongs to a weekly envelope; envelope parts add up (`resolveSplit`).
- **Mapping conventions:** optional core fields are absent, never `undefined` / `null`; a read re-checks dates
  (`parseIsoDate`) and cents, so a corrupt row throws. Aliases keep `cardPayment` only when true, accounts keep
  `words` only when not empty.
- **No upserts in the Worker:** never write `INSERT OR REPLACE`, `REPLACE INTO` or `onConflictDoUpdate` (a test greps
  `src/`). Only `settings` (a setting) and `job_health` (one row) may be replaced, by design; the database allows it
  for them alone. Change a row with UPDATE and archive it; a setting change is a new row from a later date.
- **Adding a column with a CHECK:** `ALTER TABLE … ADD col … CHECK(…)` works in place when the column's default is null, and keeps the table's triggers. Prefer it to the rebuild below: `0005_entries_posted_on.sql` is hand-written that way (drizzle-kit's own output rebuilt `entries`, which would have dropped its guard triggers; its `meta` snapshot is kept).
- **Rebuild migrations:** SQLite can't add a CHECK to an existing column, so drizzle-kit rebuilds the table (create, copy, drop,
  rename), which drops that table's triggers. Any migration that rebuilds a table must recreate its triggers
  (0001 and 0002), and use `PRAGMA defer_foreign_keys = ON`. The first three migrations were regenerated together
  because nothing had applied them yet; from here never edit an applied one.
- **Seeding twice:** `db:seed:local` isn't idempotent (the second run fails on the first duplicate). `db:reset:local`
  is the way to start over. The seeded `reconcile_mode` is `dry-run`.
