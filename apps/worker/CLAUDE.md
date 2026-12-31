# apps/worker

The Cloudflare Worker: a Hono app for `/api/*` over D1 (Drizzle). Each rule says when it applies and why; the long notes are in `docs/dev/`.

## Config and deploy

- **Editing `wrangler.jsonc`:** run `npm run cf-typegen -w @home-budget/worker` and commit `worker-configuration.d.ts`; keep `nodejs_compat` (the test pool adds it silently, so only production notices a missing flag).
- **Adding a binding:** `AI` goes only in the generated demo and production configs, never in `wrangler.jsonc` (it makes `wrangler dev` and the test pool ask for a Cloudflare login) and never in `public-demo`, which takes no binding or variable at all (a stranger may only be handed files).
- **Secrets** (`SETTINGS_KEY`, `BACKUP_KEY`, `DISCORD_*`, `BUG_REPORT_TOKEN`, `BUG_REPORT_REPO`, `BILL_EMAIL_ALLOWLIST`, `CANARY_TOKENS`): Worker secrets in `Bindings`, never vars, never in a config file, never logged. A leak in a committed file is permanent.
- **`AUTH_MODE=stub` and `NOW_OVERRIDE=allowed`** live only in the local `wrangler.jsonc` and test bindings. In a deployed config they turn off token verification and let anyone set the clock.
- **`src/index.ts` exports** only the app and `AppType`: workerd treats every export of the main module as an entrypoint. `scheduled` is attached with `Object.assign`.
- **A migration that adds a column or table the Worker reads** (`api/load.ts` reads every `people` column) is applied to D1 before the Worker that uses it is deployed; the other order is safe.
- **Testing with time:** fake timers don't reach the KV / R2 / cache simulators. Tick a job at a later date than the seed's and the health check fails: call `keepHealthFresh()`.

## Database

- **Schema change:** edit `schema.ts`, run `npm run db:generate -w @home-budget/worker`, commit the SQL and `migrations/meta`. An applied migration is never edited; triggers go in a hand-written migration.
- **Rebuilding a table** (SQLite can't add a CHECK in place) drops its triggers: recreate them in the same migration and set `PRAGMA defer_foreign_keys = ON`. Prefer `ALTER TABLE ADD col` with a null default, which keeps them.
- **D1 limits** (a bigger statement fails only on the real D1): 100 bound values or fewer per statement (read ids 90 at a time). In a CHECK use `IS`, not `=`, against `date()` / `time()`: NULL passes a CHECK.
- **Tests** start on an empty, migrated D1 per file: seed in `beforeAll` (`seedAddams`), use unique ids, remember nothing can be deleted. Call routes with a role (`test/api/helpers.ts`), never a fake session.

## API

- **Money math** lives in `packages/core`. A route loads rows, calls core, then shapes JSON or persists core's plan.
- **A write** is one `db.batch`: a guarded audit line, then the change only while that line exists. It is idempotent on `requestId` (a repeat gets the first answer, another person's repeat is a 409) and refuses stale pages in SQL as well as in core. On the page-form writes a refusal, `stale` or `gone` is a 200 answer that writes nothing; a lost race on a Ledger write is a 409. Two presses at once can both pass core's check (a known limit). `created_by` comes from the session, never the body, so keep schemas strict (a Ledger write may name the owner; core checks it).
- **Remove means archive** (`archived_at`), so history stays; a setting change is a new row from a later date. Only a Ledger Remove (with its parts and roll state), taking back a waiting setting row and the 30-minute purge of `ledger_work` really delete (`bank_links` is working data a pull rewrites).
- **Audit lines** never hold a key, a phone number or a bank line. The Ledger, account, Bob, flags and plans write content-free ones (fixed words, ids, counts); the page editors keep only the fields they changed.
- **A new view that carries an envelope id, name, tag or note** goes through `privacyFor(household, viewer)` (built from every envelope row, archived too, so archiving never un-hides one), and a note through `privacy.entryNote`. No exception for the Admin: another person's private envelope is an opaque `private-N` for everyone. Give the new view a case in `test/api/masking.test.ts`.
- **Rule tables (aliases, recurring, cards, tags) are written by people only,** through `src/api`; anything automatic proposes. A job that rewrites a rule silently changes how every later bank line is read. `test/db/rule-table-writes.test.ts` enforces it; its allowlist names the known exceptions.
- **Admin-only routes** call `requireAdmin` first, so a Member gets 403 before the body is read. Writes are rate-limited per person from `audit_log` (`api/rate-limit.ts`): put the request's `clock.now` in every audit line. The app sets no cookie (a new one must be `__Host-`; `no-cookies.test.ts`).
- **Time** comes from `c.var.clock` only (`api/clock.ts` is the one file that calls `new Date()`), so `X-Now` can pin it in tests.
- **Admin-only facts** (bank trust, job-health detail) never go into a Member's snapshot: a Member gets the small freshness shape. Nobody gets the admin's bare phone number, only `adminSmsLink`.

## Jobs, bank, backups, Bob and Discord

- **A failing job** saves its failure state first, then throws after the tick so Workers Issues sees it. A pull claims its slot first and is not retried (the backup claims on success, so a failure retries next tick).
- **SimpleFIN:** check the key before sending a setup token (a token works once). Every bridge request sends the Basic header and the bare address, never credentials in the URL. Nothing in `simplefin/` logs.
- **The bank's "transacted" date is never read**; a line sits on its posted day. Fix merchant-name gaps by unifying names, never by smarter word matching.
- **Backup:** the key is checked before the database is read, so no plaintext is ever written. Never log a key or a row.
- **Local only:** local D1, never `--remote`.
- **Bob proposes, the app writes:** a model never writes. A Confirm press calls the app's own writer. Reserve a place (`reserveAsk`) before any model call, so the daily cap holds.
- **The Discord interactions route is public:** verify the Ed25519 signature over the raw body before anything is parsed; no bot token ever sits in the Worker; every reply carries `allowed_mentions: { parse: [] }` and fits 2000 characters.
- **Webhook notices** (and the "problem report #N logged" line) say job names, codes and counts, never a value or a report's words. The morning brief and the slash commands may show real amounts, but another person's private envelope shows its amount and never its name.

## Notes (read before touching that area)

- Config, headers, database: `docs/dev/worker-setup.md` · routes, auth, snapshots, writes: `docs/dev/worker-api.md`
- Per-page routes and writes (Aliases, Tags, Cards, Recurring, Settings, Account, Envelopes, Money movements, Ledger, Recap, Breakdown, Year in review, Reminders, Receipts, Sale events, Christmas, Planned costs, Savings plans, Debts, Taxes, Retirement, College, Flags): `docs/dev/worker-pages.md`
- SimpleFIN, hourly jobs, bank pull, job health, backup: `docs/dev/worker-jobs.md` · Discord, Bob, morning brief, Escrow change-over: `docs/dev/worker-bots.md`
- Tables, roles and sign-in: `docs/data-model.md` (keep it in step with `schema.ts`, `access.ts`, `auth.ts`, `clock.ts`)
