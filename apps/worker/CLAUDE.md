# apps/worker

The Cloudflare Worker: a Hono app for `/api/*`. Workers Static Assets serves `../web/dist` before the Worker
runs; only `/api/*` reaches it (`run_worker_first`), other unknown paths get `index.html` (SPA fallback).

- Tests run inside workerd via `@cloudflare/vitest-plugin` (`vitest.config.ts` reads `wrangler.jsonc`).
  Call the Worker with `exports.default.fetch()` from `cloudflare:workers`.
- After changing `wrangler.jsonc`, run `npm run cf-typegen -w @home-budget/worker` and commit
  `worker-configuration.d.ts`.
- The plugin adds `nodejs_compat` during tests even if the config lacks it: keep the flag in `wrangler.jsonc`.
- Fake timers don't reach the KV / R2 / cache simulators.
- `wrangler.jsonc` stays local only (`workers_dev: false`, no account ID, no secrets).
- `/api/*` gets Hono's `secureHeaders` (CSP `default-src 'none'`); static files get `apps/web/public/_headers`.
- Unknown `/api/*` paths are JSON 404s. `GET /api/health` → `{ "status": "ok" }`, `no-store`.
- `npm run app:a11y` (repo root) runs this under `wrangler dev` and checks the real responses.

## Database (D1 + Drizzle; ADR 0014)

- **Layout:** `src/db/schema.ts` (tables) · `enums.ts` (fixed choices, checked against core types) · `checks.ts` (shared
  CHECK SQL) · `map.ts` (pure row ↔ core type mapping) · `settings.ts` (effective-dated reads, `householdSettings`) ·
  `seed.ts` (`addamsSeedRows`, `seedAddams(db)`) · `seed-sql.ts` (the same rows as SQL) · `index.ts` (`createDb(env.DB)`).
  `migrations/` holds the generated SQL; `scripts/write-seed-sql.mjs` writes the local seed script.
- **Changing the schema:** edit `schema.ts`, run `npm run db:generate -w @home-budget/worker`, commit the SQL and
  `migrations/meta`. Never edit an applied migration. Triggers go in a hand-written migration
  (`drizzle-kit generate --custom --name=…`). `test/db/migrations.test.ts` fails when an enum list, a cents column or
  a trigger drifts from the migrations.
- **Rules the database enforces:** integer cents, real dates / ISO timestamps, fixed choices, archive instead of
  delete (triggers), append-only audit and pull logs, `NO ACTION` foreign keys. Keep GLOB / LIKE patterns at 50 bytes
  or less (D1 refuses longer ones; the test scans for it) and statements at 100 bound values or fewer.
  In a CHECK use `IS`, not `=`, against `date()` / `time()`: NULL passes a CHECK.
- **Tests:** `vitest.config.ts` reads the migrations and `test/setup.ts` applies them, so every test file starts on an
  empty, migrated D1 of its own (the tests inside one file share it: seed in `beforeAll`, use unique ids, and
  remember nothing can be deleted). `test/db/helpers.ts` has `testDb()`, `failure()`, `expectSeeded()`.
  For read-route tests: `await seedAddams(createDb(env.DB))`, then call `exports.default.fetch()`.
- **Local database:** `npm run db:reset:local -w @home-budget/worker` wipes the local D1, migrates and seeds it;
  `db:migrate:local` and `db:seed:local` do the two steps. `wrangler dev` uses the same local state. The seed is a
  script on `--local` only; there is no seed route. The `DB` binding in `wrangler.jsonc` is a placeholder
  (`"local"`): demo and production bind their own in CI-generated configs.
- **Stored but checked in the Worker:** an entry's or alias's `owner` is a person id or `household` (no FK, there is
  no household row); a weekly amount only belongs to a weekly envelope; envelope parts add up (`resolveSplit`).
- **Mapping conventions:** optional core fields are absent, never `undefined` / `null`; a read re-checks dates
  (`parseIsoDate`) and cents, so a corrupt row throws. Aliases keep `cardPayment` only when true, accounts keep
  `words` only when not empty.
