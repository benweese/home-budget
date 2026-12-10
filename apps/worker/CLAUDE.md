# apps/worker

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
  `test/api/security-headers.test.ts` holds all of it, the 500 with no detail, and the logging audit (the only `console` call in
  `src/` is `errors.ts`, which writes the error's kind; a test greps for any other). Don't `export` anything but the app and
  `AppType` from `src/index.ts`: workerd treats every export of the main module as an entrypoint. Static files get
  `apps/web/public/_headers` (HSTS and DENY too).
- **Deployed check:** `npm run security:check -- https://<site>` (`scripts/security-check.mjs`, logic and tests in
  `scripts/security-check-lib.ts`); what it can and can't see behind Access is in `docs/deploy.md`. A change to the headers
  above changes its rules too.
- **Discord notices** (`src/notify/`, ADR 0024, steps in `docs/ops-runbook.md`): `DISCORD_WEBHOOK_URL` is an optional Worker **secret** (a channel webhook; `Bindings`, never a var or in a config). `notify/discord.ts` (`parseWebhook`, `sendNotice`, `createThrottle`) posts one JSON message and never throws, never logs, has a 5 s limit, empty `allowed_mentions` and does nothing without a valid `discord.com` webhook address. `notify/tick.ts` (`tickNotice`) turns a tick into ONE message (a line per real job, one per Setting that fell back; stubs and empty ticks say nothing; the missed-run check's line joins it, below); `jobs/scheduled.ts` sends it before it throws a job failure. `errors.ts` sends a throttled (10 min) crash alert: the error's kind and the route pattern only. Lines are job names, codes, counts and our own plain sentences (`RanJob.detail`, set only for `PullError`, `HealthError` and `BackupError`): never a value. Only `jobs/scheduled.ts` and `api/errors.ts` read the secret (a source test). `sendText` posts words as they are (the brief; no mark). `npm run discord:test -w @home-budget/worker` posts a test message from `DISCORD_WEBHOOK_URL` in the shell.
- **Bob** (`src/bob/`, route `src/api/routes/bob.ts`, `docs/bob.md`): `askBob(env, { asker, question, channel }, now, deps?)` is the one entry point (the app's `POST /api/bob`, `GET /api/bob/chips` and the Discord bot); it never throws. Only `bob/ai.ts` reads `env.AI` (a source test); `AI` is bound in the generated demo and production configs, NEVER in `wrangler.jsonc` (an `ai` binding makes `wrangler dev` and the vitest pool ask for a Cloudflare login) and never in `public-demo`. Chips answer from facts: no model, no row. Typed questions RESERVE a place before the model is called (`bob/usage.ts` `reserveAsk`: one `INSERT ... SELECT ... WHERE` that checks the daily neuron cap, default 8,000 (`BOB_DAILY_NEURON_CAP`), summed over the UTC day, and the per-asker limit (30 a household day) and books the worst case, 910 neurons, as an `ask` line; no row means "resting"), then book the real cost as a second `adjust` line (`settleAsk`; counts only, append-only, never the question or the answer, no `console` in Bob's code). The cap follows UTC because Workers AI's allowance resets at 00:00 UTC; the limit and "until midnight" follow the household day. The neuron maths is in `bob/neurons.ts`. An asker id with no active `people` row (an archived person too) is the one guest (`GUEST_ID`): a Member with no private envelopes, read, counted and booked as `guest`, with a cleaned name. `bob/ai.ts` reads the reply tolerantly (the live shape is confirmed; `usage.neurons`, when present, is the cost that is booked, else the tokens are priced; `npm run bob:smoke -w @home-budget/worker` re-checks it with your own token; docs/bob.md). Tests pass a scripted model (`deps.model`) or a scripted `AI` binding and never call out.
- **Discord bot** (`src/discord/`, ADR 0026, setup in `docs/discord-bot.md`): slash commands over HTTP interactions, read-only, one server. `POST /api/discord/interactions` (`api/routes/discord.ts`) is a **public** route (mounted before `authenticate`, `public` in `API_ROUTES`; Cloudflare Access needs a Bypass application for exactly that path). Its guards, in order: no `DISCORD_PUBLIC_KEY` secret → plain 404; a header precheck (a 128-hex `X-Signature-Ed25519` and a timestamp, else 401 before the body is read); body read whole (64 KB limit); Ed25519 signature over timestamp + raw body (`verify.ts`, never throws, 5-minute window) → 401 with no detail BEFORE anything is parsed; then `interactions.ts` answers only the guild in `DISCORD_GUILD_ID` (another server, a DM or none set → one ephemeral line). Secrets `DISCORD_PUBLIC_KEY` (route only), `DISCORD_APP_ID` and `DISCORD_GUILD_ID` (`interactions.ts` only) are Worker secrets in `Bindings`, trimmed where read, never a var, log or answer; no bot token is ever in the Worker (a source test in `test/discord/source-rules.test.ts`). Every reply carries `allowed_mentions: { parse: [] }` and fits 2000 characters. `definitions.ts` is the one command list (no imports: `scripts/discord-register.mjs` reads it in plain Node; `npm run discord:register` PUTs it as guild commands, logic in `scripts/discord-register-lib.ts`); `commands.ts` has the handlers (a test matches them one to one). A slow command (`/bob`) answers type 5 and edits the reply through `waitUntil` (`follow-up.ts`, interaction token only; a Bob that fails posts the apology, a 429/5xx is retried once inside the one 5 s limit unless `Retry-After` is over 1 s). Questions go to `bob/ask.ts` through `ask-bob.ts` as the made-up household member `discord-household` (Member's view). The number commands `/balance`, `/spend`, `/envelopes` and `/funds` (`read-commands.ts`) answer at once (type 4; handlers may be async, so `respondToInteraction` is async): `household.ts` builds the same snapshots the pages read (`readInput` + `partnerSnapshotOf` / `dashboardSnapshotOf` / `envelopesSnapshotFrom`) for the made-up Member and adds that viewer to `people` (core looks the viewer up there); core's `partnerHome`, `partnerCheck`, `dashboardHome` and `envelopesPage` give every figure and sentence (no money rule in the Worker), `format.ts` only formats and parses the typed dollars (`parseDollars` on core's `parseAmountText`, capped at `MAX_REQUEST_CENTS`), `pick.ts` picks the envelope from the ones the Member may use (never a private one). `/spend` only checks: no Add it, no pull. Any failure reading the numbers is one private line (`guarded`), never logged. Tests: `test/discord/read-commands*.test.ts` (golden against the Partner snapshot, masking, edges), `format.test.ts`, `pick.test.ts`. Test requests are signed with a key pair made in the test (`test/discord/keys.ts`).
- **Escrow split change-over** (`jobs/mortgage-changeover.ts`, MR-181): after the dispatcher, `scheduled` calls `endMortgageSetAsides` (never throws): core's `mortgageSetAsideEnds` picks the active recurring items that read as the old mortgage set-aside while the Escrow is in force and a paycheck of $2,000 or more runs, and `persistAutoEnd` (`api/recurring-writes.ts`) ends each one the day before today with ONE `system` audit line (`auto: true`), only while the row still ends as read. No schema change; migration 0020 only folds the removed `mortgage_monthly` setting's rows into the Escrow. Tests: `test/jobs/mortgage-changeover.test.ts`, `test/db/escrow-migration.test.ts`.
- **Morning brief** (`discord/brief.ts`, `jobs/brief.ts`; ADR 0026, `docs/discord-bot.md` "The morning brief"): ONE message a day to the webhook channel, real amounts allowed (the older notices stay words and counts), on whenever `DISCORD_WEBHOOK_URL` is set (no Setting, no migration). `scheduled` hands `postDailyBrief` the address (so the secret still has two readers) and calls it last; it goes even when a job failed (a failure is thrown right after it, never swallowed), and a planned item past its day shows as "overdue: <name> (was due <date>)". Gate: first tick with local hour 7 to 11; once per local day by the audit line `daily-brief@<date>` (table `scheduled_job`), written only after Discord took the post (that write is tried twice; a failed post or unreadable numbers retries each tick until noon, then is given up). `briefText` is pure on the Member's-view snapshots (core's `dashboardHome` for the balance, banner, cushion sentence and lowest day; the Partner cards over their amount; `envelopesPage` funds that owe checking; the due list = recurring and Planned lines of core's `buildForecast` for today to today+3, picked, never summed; a Planned entry with a part in a private envelope, a Private note from someone else or a leftover `#private` tag stays in its place as a `RedactedDue` — built with its amount, date and overdue "was due" day but no name, note, tag, id or paycheck mark, worded "a private bill −$7.00" — so `dueLine` can't leak a name the line never held; another person's private envelope over its amount reads "Private" with its amounts, as `/envelopes` shows it); `layout` trims to 1800 characters with "…and N more". `npm run discord:brief:preview -w @home-budget/worker` prints it from the local DB and sends nothing. Tests: `test/discord/brief.test.ts`, `test/jobs/daily-brief.test.ts`.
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

## API (Hono + Zod; read routes, page snapshots, page writes)

- **Layout:** `src/index.ts` (root app: `secureHeaders`, `/api`, JSON 404 and 500; exports `AppType`) · `src/api/app.ts`
  (the `/api` chain: `no-store`, now override, `/health`, auth, clock, then routes) · `api/routes/read.ts` (everyone
  signed in) · `api/routes/admin.ts` (Admin-only routes; the writes that aren't built are 501 stubs) ·
  `access.ts` (`API_ROUTES`, the table of every route and who may call it) · `auth.ts` · `clock.ts` · `errors.ts` ·
  `schemas.ts` (Zod query/param schemas, `validate`) · `load.ts` (one `db.batch` read of the household; a rolled entry's roll-state origin becomes its `spentOn`, the day an unposted charge counts for its envelope, MR-050) · `model.ts`
  (core inputs from rows) · `views.ts`, `dashboard.ts`, `reconcile-data.ts`, `job-health.ts`, `needs-note.ts`
  (response shapes). All money math is in `packages/core`; the Worker loads rows, calls core, shapes JSON.
- **Types for the front end:** `import type { AppType } from "@home-budget/worker"` and `hc<AppType>(base)`.
  `test/api/client.test.ts` proves the typed client works.
- **Errors:** every failure is `{ "error": { "code", "message", "issues"? } }` (`errors.ts`). Bad query or param
  is 400 `invalid_request` with `issues`; unknown path 404 `not_found`; anything thrown 500 `internal` with no detail.
- **Who may call what:** `access.ts` `API_ROUTES` lists every route as `public` | `any` | `admin`. A test fails when a
  registered route is missing from the table. Add the route to the table in the same change.
- **Auth has two modes** (`auth.ts`, `access-jwt.ts`); either way the token's `sub` is matched to
  `people.access_subject`, the role comes from `people.role`, and an unknown login is 403, an archived person or no
  role is 403.
  - **Stub** (`AUTH_MODE=stub` exactly; a var in the local `wrangler.jsonc` and the test bindings): reads the
    `Cf-Access-Jwt-Assertion` header and decodes the payload WITHOUT verifying it. Never set `AUTH_MODE` in demo or
    production config: the generator (`config:generate`) never writes it, and `test/api/deployed-config.test.ts` proves a
    Worker with only the generated vars has the dev routes and `X-Now` off.
  - **Verified** (any other value, or no `AUTH_MODE`: every deployed environment): `jose` checks the token. RS256
    only, key chosen by the token's `kid` from `${TEAM_DOMAIN}/cdn-cgi/access/certs` (the URL comes from the var,
    never from the token), `iss` equals `TEAM_DOMAIN`, `aud` contains `POLICY_AUD`, `exp` required, `exp` and `nbf`
    with 60 s tolerance. Keys are cached per isolate (10 min) and an unknown `kid` refetches at most every 30 s.
    The unsigned stub tokens are refused here. There is no stale-key fallback: a key endpoint that fails
    (non-200, bad body, redirect, offline) after the cache expires means 401 for everyone until it answers.
  - **Two vars, set in the generated demo and production config (not in `wrangler.jsonc`):** `TEAM_DOMAIN`
    (`https://<name>.cloudflareaccess.com`: https, one name, no path, no trailing slash, no port; anything else counts
    as missing) and `POLICY_AUD` (the Access application's audience tag, non-blank). If either is missing or odd,
    every route but `/api/health` is 401 (fails closed). A failed check is the same 401 ("Sign in to use the
    budget.") whatever the reason, and the token is never logged. Not covered: the Access policy itself (who may
    sign in) lives in Cloudflare.
  - **Tests:** `test/api/jwt-helpers.ts` makes RSA keys and signs tokens; `access-jwt.test.ts` is the verifier with an
    injected key source; `auth-verify.test.ts` goes through the app with `fetch` stubbed for the keys. Route tests
    that need a deployed-style login pass `{ AUTH_MODE: undefined, TEAM_DOMAIN, POLICY_AUD }` as bindings. No test
    touches the network.
- **Admin-only writes:** the routes exist as stubs (except a weekly envelope's amount (`PUT /api/envelopes/:id/weekly-amounts`, below), the Reconcile buttons, the SimpleFIN token / disconnect routes and the Aliases and Cards pages' saves, ends and removals, and the Settings editor's writes and the Recurring items page's save / end / remove, below): Member 403, Admin 501 `not_implemented`. Settings, Reconcile,
  Recurring, aliases, cards, tags, money movements, SimpleFIN and weekly amounts are Admin-only.
- **One clock:** `api/clock.ts` is the only file that calls `new Date()`. Every route reads `c.var.clock`
  (`today`, `now`, `timeZone`, from Settings). `X-Now: <ISO instant with zone>` overrides it, but only when
  `NOW_OVERRIDE=allowed` (local var); otherwise 400 `now_override_not_allowed`. A bad value is 400 `invalid_now`.
- **Private envelopes** (`privacy.ts`): only the creator sees one. Everyone else gets an opaque id
  (`private-1`, `private-2`, in id order), the name `Private`, no tag, and `#private` where a note carried its `#tag`;
  the numbers stay. It is built from EVERY envelope row, archived ones too, so archiving never un-hides one. Build every
  new view that carries an envelope id, name, tag or note through `privacyFor(household, viewer)`. **The one exception is the
  Envelopes page and its writes: the Admin changes every envelope (MR-132), so `envelopesPrivacy` (`envelopes-data.ts`) hides
  nothing from the Admin there** (a Member's private envelope is read by name, so it can be edited); its charges, the ledger,
  the dashboard and notes still go through `privacyFor`, and `test/api/masking.test.ts` knows the one path.
  `test/api/masking.test.ts` scans every route's answer for the other person's private name, tag and id. Notes are
  masked by the tag pattern and by the tag's exact text (a tag the pattern can't read, such as one imported with digits). A private envelope is never offered to
  another person to add to: the spend check's envelope list leaves it out, and a write naming it (by `private-N` or
  its real id) is refused as an unknown envelope. Bank-balance trust and job-health detail
  (`lastGoodPullAt`, mode, errors) are Admin-only.
- **Needs a note** is core's rule (`needsPaymentNote`, `needsNoteRows`: Venmo with no real words; filler
  words and digits don't count; last 45 days). The API never keeps its own copy. Venmo is the only payment app, and
  adding its notes is the member's job: the admin's Partner's-page list is empty and `PATCH /api/entries/:id/note`
  from the admin is a `problem` answer naming who adds them (the dashboard still counts them). A save works on a locked
  (Posted + confirmed) payment: it writes the note and nothing else.
- **Days:** a date in a query, path or `X-Now` must be a real day from 2000-01-01 through 2100-12-31 (`limits.ts`),
  else 400. A known path with the wrong method is a 405 with `Allow`. `/api/health` ignores `X-Now`.
- **Locks are computed** (core `isLocked`, `lockWindow`, `recordBalanceOnDay`), never stored.
- **Archived rows** are hidden from every list.
- **Try it locally:** `npm run db:reset:local -w @home-budget/worker`, `npm run app:build`, `npm run dev:worker`; then
  `npm run dev:token -- gomez` (or `morticia`) prints a stub token, and `npm run dev:token -- gomez --curl /api/me`
  prints a ready `curl`. Add `-H 'X-Now: 2026-03-02T15:00:00Z'` to pretend it is another moment.
- **Debugging** (local only; never `--remote`): `.vscode/extensions.json` recommends "Cloudflare Workers" (`cloudflare.cloudflare-workers-bindings-extension`, manages a Worker's
  bindings) and "Microsoft Edge Tools for VS Code" (`ms-edgedevtools.vscode-edge-devtools`, DevTools inside the editor for the web app).
  - _Browse the local D1:_ run `npm run db:reset:local -w @home-budget/worker`, `npm run app:build`, then `npm run dev:worker`, and press `e` in that
    terminal (or open `/cdn-cgi/local/explorer` on the dev server's address): Wrangler's Local Explorer lists the tables and runs SQL against the same local
    state the Worker reads. From the command line, in `apps/worker`: `npx wrangler d1 execute DB --local --command "SELECT id, name FROM people"`.
  - _Breakpoint a route:_ open VS Code's command palette, "Debug: JavaScript Debug Terminal", run `npm run dev:worker` there (VS Code attaches to it),
    set a breakpoint in a `src/**/*.ts` file, then call the route: `npm run dev:token -- gomez --curl /api/me` prints a ready `curl`. Outside VS Code,
    `wrangler dev` serves an inspector on port 9229 (`--inspector-port` changes it) and the `d` key opens DevTools on it (`d` is off inside a debug
    terminal). Tests run in workerd (`npm test`), not under this inspector.
- **Tests:** `test/api/helpers.ts` (`seedApi`, `call`, `withToken`, `NOW`) · call the app with a role, never with
  a fake session. Seed with `seedAddams`; the dev logins (`src/dev/logins.ts`) are added by `seedApi`.
- **Page snapshots** (`snapshots.ts`, `routes/pages.ts`): `GET /api/snapshot/partner` and `/dashboard` return core's
  `PartnerSnapshot` / `DashboardSnapshot` exactly (built from the loaded household with `model.ts`, parsed through the wire
  schema on the way out). **Only the entries the pages can read** (`ledger.entries` goes through core's `entriesForSnapshot`: old Posted lines drop out, everything not Posted and a fund's whole run stay, so every number matches the full history; the read routes (`/api/entries` and the rest) still see everything). Same masking as every read (`privacyFor`); the trust account is in neither. Notes' private tags
  read `#private`, and so does any other spelling of a private envelope's tag (`tag_aliases`, every row ever). **A Member's
  pull facts are the small shape** (`memberFreshness`: `{ trouble, lastLiveOkAt? }`): no mode, login state, bank day, last
  good pull or last failure, and no Settings problems; the Admin's are unchanged. Both snapshots' `people` carry
  `avatar` (a built-in key, or null: a stored value core doesn't know reads as null) and both roles get `adminSmsLink`.
  **`added`** (`added.ts`, both snapshots, the two page reads only): the facts core's `recentlyAdded` / `canUndo` read. One
  `AddedFact` per entry a person typed in (`source: typed`, `created_by` set, not archived), added no earlier than
  `RECENT_ADDS_DAYS + 2` days ago (a margin for the time zone: core cuts the exact day) and not after the clock's moment, newest first,
  at most `RECENT_ADDS_LIMIT`. `changedSince` comes from the audit log (one `SELECT DISTINCT` of entries with a non-create line since the
  window start, `loadChangedEntryIds`); `confirmed` from the row. **Who gets what:** every typed entry is already in the viewer's ledger
  (private envelopes masked there), so a fact adds only who and when. The row's change stamp, the audit-log flag and `confirmed` go to the
  Admin and the entry's creator only; for anyone else the fact reads "untouched, not confirmed" (`updatedAt` = `addedAt`, no `changedSince`,
  `confirmed: false`): their undo answer is "not yours" whatever the facts say, and a Member learns nothing about somebody else's entry's
  history or reconcile state. The Admin does see them for every entry, including one in a Member's private envelope: by design, it matches
  the undo refusal he would get (the reason is the entry's own state, and the envelope is masked in the row). A write's own check (Add it, move, note)
  builds the snapshot without `added` (it doesn't need it).
- **Page writes** (`writes.ts`; Member and Admin): `POST /api/entries` (`kind: "add"` with an optional accepted pull, or
  `"charge"`), `PATCH /api/entries/:id/note`, `POST /api/envelope-moves`. **Add it's answer names the entry**: a `write` carries `entryId` (`entry-<requestId>`, also on a repeat; it is not stored
  in the audit line, it is derived), so the page can offer Undo at once. Each loads fresh rows, runs core
  (`partnerAdd`, `dashboardAddCharge`, `partnerSaveNote`, `partnerMove`) on the viewer's masked snapshot, and persists only a
  `write` / `saved` result in one `db.batch`: the entry (`source: typed`), its parts, the move a pull made, and an audit line
  that also keeps the answer. Core's `problem` / `changed` answers are 200 data and write nothing. A body over 16 KB is a 413
  `payload_too_large` (hono `bodyLimit`, before it is read). A request id is 8 to 58 characters (`MAX_REQUEST_ID_LENGTH`: `entry-<id>` must stay within the 64-character id limit every read checks). Every cents number in a request is bounded (`MAX_REQUEST_CENTS`,
  $10,000,000, in the wire schema) and Add it also honours the `add_sanity_cap` Setting (an optional spending limit, none if left out; it reaches the snapshot as
  `sanityCapCents`); a
  `RangeError` out of core is a `problem` answer (`safely`), never a 500. **Idempotent on `requestId`**:
  row ids are `entry-<requestId>` / `move-<requestId>` (a pull's move is `pullmove-<requestId>`); an id already used by the OTHER
  write route is a 409; a same-person repeat with a different body gets the first answer; a repeat gets the first answer back (from the audit line), a repeat
  from someone else is 409 `conflict`; two at once write once (the guard triggers refuse the second insert, the route answers
  from the first). The body is strict: no owner or creator from the client, `created_by` is always the session person. The
  note save UPDATEs only `note` and `updated_at`, guarded on the note it read (a changed entry is 409, no audit line), so
  it works on a locked (Posted + confirmed) entry, which is the one allowed change. A note's private tag is kept in the
  stored note (core runs a second time on the unmasked rows to build it) and masked in the answer. The PATCH answers from the viewer's own (masked) run, like Add it, so what she types is never checked against rows she
  can't see; the stored note comes from the unmasked run. Both writes are one atomic batch, but core's check and the write are
  two steps (two presses at once can both pass a check, e.g. an envelope's last dollar): a known limit. Nothing is replaced or
  deleted. Everything else (Settings, unlocking a whole day, recurring...) is still an Admin-only 501 stub.
- **Undo and the Reconcile buttons** (`item-writes.ts`; rules in core: `canUndo`, `reconcileLists`, `planReconcileAction`).
  `POST /api/entries/:id/undo` (body `{ requestId }`, Member and Admin): archives the entry (and the move an accepted pull
  made, found from the entry's create audit line) only while it is typed, Planned or Charged, never touched (`updated_at` =
  `created_at`, no later audit line) and not locked, and only for the person in `created_by` or the Admin (anyone else just reads "not yours", whatever the entry). A refusal is 200
  `{ kind: "refused", reason, message }` in plain words and writes nothing; success is `{ kind: "undone", entryId, movedBack, message }`.
  `POST /api/reconcile/actions` (body `{ itemId, action, requestId }`, Admin only, 403 before the body is read): `itemId` is
  `<kind>:<entry id>`. Still coming restarts the roll cap (`roll_state.origin` = today); Skip this one / Drop this? archive the
  entry; Ended archives it and sets the recurring item's `end_date` to the day before its occurrence (the entry's `scheduled_date`, else the schedule's occurrence on the day it started rolling; an item that ended on its first occurrence is archived instead). Answers `done` / `refused`
  (200). Both are idempotent on `requestId` (the audit line keeps the id and the answer; a repeat gets the first answer, another
  person reusing the id, the same id for another button, or the Add it's own id is 409 in words), guarded on the entry's `updated_at` (a stale press writes nothing) and write their audit
  lines in the same batch under the same condition. `GET /api/reconcile`'s `needsAdmin` now has `didntPost` and `notAtBank`
  beside `amountDiffers` and `dropAsks`; each item is core's item (`id`, `kind`, `actions`, ...) plus `entry` (an `EntryView`,
  masked). The lists read only what the newest LIVE run left (roll state, confirmed entries), so a household that is only on
  dry-run sees none. `EntryView` carries `createdBy` (who added it; null for bank / schedule entries), `createdAt`, `updatedAt`, and `postedOn` (`entries.posted_on`, migration 0005: the day the bank posted the entry, null until then; a date only, so it is sent even for a Private note). Reconcile's write plan sets it and the live pull writes it (`pull/persist.ts`); the Ledger's `entryFacts.postedOn` will read it.
- **Reconcile demo rows (local only, opt-in):** the Addams seed has a live run and one amount that differs but nothing waiting on the Admin. `npm run db:seed:demo:local -w @home-budget/worker`
  (after `db:reset:local`) adds made-up rows from `src/dev/demo-reconcile.ts`: three Didn't post (one is Thing's manicure, so Ended has a schedule), one Drop this?, one Not at bank, none with an
  envelope or a creator (they stay out of Partner's envelopes and Recently added). Each statement is guarded by a "row isn't there yet" check (the guard triggers refuse an insert over an existing key, so
  `OR IGNORE` doesn't work), so applying it twice changes nothing. It is never part of `seedSql()`; `npm run smoke:local` applies it.
- **`X-Server-Now`** is on every signed-in answer: the moment the request used (the override when one was sent).
- **Settings the snapshots read** (all optional unless noted; effective-dated like every setting): `admin_phone` (text; the
  Worker turns it into `adminSmsLink`, the ready-made start of the text link `sms:<number>?&body=`, and the bare number is
  never a field of any answer. `GET /api/settings` is the Admin's own Settings page and does list the row. A value that
  isn't a phone number gives no link and a warning for the Admin); `tag_aliases` (JSON `{ "<tag>": ["<other spelling>"] }`;
  `withTagAliases` adds the spellings to the tag vocabulary beside their tag, an unreadable list means none plus a warning,
  a spelling that clashes or a tag nothing uses is skipped with a warning; no editor yet); the Escrow (the Admin's dashboard line warns "The mortgage amount isn't filled in" while it is missing). The
  Admin's warnings (`DashboardSnapshot.settingsProblems`, from `settings.settingsProblems` and the alias check) never reach a Member.
  Known limit: the Admin's "already a tag" warning can reveal that a typed spelling equals someone's private tag (accepted:
  only the Admin edits Settings, and the warning names no envelope). A Member's vocabulary never gets it: the spellings are applied
  before hidden envelopes drop out.
- **Dashboard layout** (`people.dashboard_layout`, migration 0015, MR-120; `dashboard_order`, migration 0007, is the older single order: still read, it seeds an uncustomized screen, and the PUT sets it to NULL (saving either screen retires it, so Back to the usual layout can clear it)): a person's own layouts of the dashboard, nullable JSON `{ "wide": [...], "phone": [...] }`, each a list of core's `StoredEntry` (card id, width, hidden, tiles, chart days), no CHECK: it is read through core's `cleanDashboardLayout`, so an unknown or odd value reads as the app's own layout. `PUT /api/dashboard/layout` (any signed-in person, body `{ mode, entries | null }`) replaces ONE screen's list for the caller's own row only (the id is the viewer's, never the body's), with SQLite's `json_set` / `json_remove` in one statement so two devices saving the two screens can't overwrite each other; `null` removes the screen's list, and an empty object stores NULL. It leaves no audit line (no money, nobody else's data). `dashboardLayoutOf` in `snapshots.ts` puts only the viewer's layouts in the dashboard snapshot. **Deploy order:** `api/load.ts` reads every `people` column, so apply migration 0013 to a D1 BEFORE the Worker that has this column goes live (old code ignoring the column is safe the other way round).
- **Avatars:** `people.avatar` (migration 0003) holds one of core's `AVATAR_KEYS` or nothing; no CHECK, so the list changes
  in code alone. Never an image.
- **Wire schemas** live in `packages/core/src/wire.ts` (`@home-budget/core/wire`); the Worker validates request bodies with
  them and the app parses answers with them.
- **Running it with the app** (API source, seeded local D1, stub login): `npm run db:reset:local -w @home-budget/worker`,
  `npm run app:build:local` (repo root), `npm run dev:worker`, open `http://localhost:8787/dashboard?login=gomez`
  (`?login=morticia` for Partner's view, `/spend`; `&now=2026-12-03T15:00:00Z` pins the clock to the seed's Thursday;
  the seed has no Venmo payment, so Needs a note is empty until you add one).

## Aliases page (`api/aliases-data.ts`, `api/alias-writes.ts`, `api/routes/admin.ts`; `docs/aliases-page.md`, MR-118)

- **Routes (Admin only, 403 before the body is read):** `GET /api/aliases/snapshot` → core's `AliasesSnapshot` (parsed through `aliasesSnapshotSchema` on the way out),
  `POST /api/aliases` (body `AliasSaveBody`; `id` = change that row) → `saved` | `refused` | `gone`, `POST /api/aliases/:id/remove` (body `{ requestId }`) → `removed` | `gone`. The old `GET /api/aliases` list stays.
- **One loader** (`loadAliasesSnapshot`) feeds the read and the write's re-check. Envelopes offered: open, not private, `budget` kind (a private name never leaves). People: those with a role (a child has none). Words: `householdSettings().bankLineWords`.
  **Recent lines:** the raw bank text is never stored, so they are the notes of non-archived `source = bank` entries dated within `RECENT_LINE_DAYS` (90) of today, tags stripped (`stripNoteTags`), newest first, at most `RECENT_LINE_LIMIT` (200); an entry whose parts or note touch another person's private envelope, or that another person ticked Private (`privacy.entryHidden`), is dropped (`privacyFor`), not masked.
- **Writes** run core's `aliasFormCheck` on the Worker's own rows (a refusal is a 200 answer, nothing written; an edit of a row that isn't active is `gone`), then persist in one `db.batch` with one audit line (table `aliases`; `before` / `after` hold the fields, `after` also the request id, what was asked and the answer).
  A new row's id is `alias-req-<requestId>` (the guard trigger refuses a second insert, the route answers from the first); a change or removal writes its audit line only while no line has the request id, and its UPDATE only when that line exists. A repeat gets the first answer; another person, another row or other changes under the same id is a 409. A removal sets `archived_at`; nothing is deleted. A refusal or `gone` is not kept, so the same id can be pressed again.
- **Also apply to earlier entries (MR-123, `docs/aliases-page.md`):** `POST /api/aliases/apply-preview` (Admin only, 403 first, writes nothing) answers core's `aliasApplyPlan` as `AliasApplyPreviewResult` (`preview` with `asOf`, `count`, a sample in words | `refused` | `gone`). `POST /api/aliases` with `apply: { asOf, count }` re-reads (`readApply` in `aliases-data.ts`: candidates from bank entries dated up to today, never another person's Private entries; "hand-set" comes from the audit log, `loadPersonEditedIds`), takes the plan's newest `count` entries (the ones the question showed; `count` is at most `ALIAS_APPLY_CAP`, 200) and only then drops those with `updated_at > asOf` (skipped, counted), ignoring entries created after `asOf`, then writes **one `db.batch`** (`applyStatements` in `alias-writes.ts`): the alias, per entry a guarded UPDATE (`updated_at` = the value read, not archived, not locked), the part changes and an audit line (`$.viaAlias`, `$.requestId`), each conditional on the alias's audit line, so a lost guard skips the entry and nothing else. The numbers of an answer (`appliedFor`) are counted from those audit lines, so a replay says the same. The request string includes `asOf` and `count` only when `apply` is present. Keep statements to 100 bound values or fewer.
- **Merge aliases (MR-175):** `POST /api/aliases/merge-preview` (Admin only, writes nothing) answers core's `aliasMergeCheck` + `aliasMergeApplyPlan` as the apply preview, `refused` or `gone`; `POST /api/aliases/merge` writes ONE `db.batch` (`api/alias-merge-writes.ts`): an audit line on the kept row guarded by "every picked row still active and the request id unseen", the kept row, each other row (archived or renamed) with its own audit line guarded on the kept row's line, then the entries (`applyStatements`). A row archived meanwhile is `gone` with nothing written; a repeat answers the first answer; other changes under the id are 409. Tests: `test/api/aliases-merge.test.ts`.
- **One alias per place (MR-200):** `aliasFormCheck` on the Worker's own rows refuses a new or renamed alias whose name another live one has (no unique index: two simultaneous saves can both pass, and old twins load and show Needs fixing). `GET /api/aliases/names` (both roles, `access: "any"`, `loadAliasNames` / `aliasNamesFor` in `aliases-data.ts`) feeds the Ledger's type-ahead (MR-201): the names of live aliases, no alias on an envelope the viewer's privacy hides, and `match` only for the Admin.
- Tests: `test/api/aliases.test.ts`, `test/api/aliases-apply.test.ts`, and the API source's cases at the end of `test/api/data-source-contract.test.ts`.

## Tags page (`api/tags-data.ts`, `api/tag-writes.ts`, `api/routes/tags.ts`; `docs/tags.md`, MR-190 to MR-193)

- **Table `tags`** (migration `0031_tags.sql`): `id`, `name` (unique, lowercase slug), `label`, `note`, `created_at`, `archived_at`. Triggers: no delete, no replace, `id` fixed, **`name` fixed** (a note writes it), and `tags_name_key` (two names that differ only by hyphens are one word, the way the note reader compares them). Nothing is seeded by the migration; the local demo seed adds four fictional tags. It is in `UPLOAD_TABLES` (`scripts/import/src/upload-format.ts`): every row goes up, an archived one too.
- **Routes:** `GET /api/tags` (any signed-in person: `{ tags }` not archived, by label, for a picker; each row is `PickerTag`: id, name, label and archived, never the admin's `note`), `GET /api/tags/snapshot` (Admin: `TagsSnapshot` with every row, the words that already mean something and the unknown words the viewer's readable notes use; another person's private transactions are left out, and a private envelope's tag the viewer can't see is a `hidden` word that is never named), `POST /api/tags` (Admin; `TagSaveBody`, `id` + `basis` = change that row) and `POST /api/tags/:id/archive` (Admin; `{ requestId, basis, archived }`). Same answers as Cards: `saved` | `refused` | `stale` | `gone`, and `archived`.
- **Writes** run core's `tagSaveCheck` / `tagArchiveCheck` on the Worker's own rows (words built by `tagWordsOf`, hidden ones included), then persist in one `db.batch` with one audit line, guarded by the request id (`requestUnseen`) and the row's state; a second press with the same id replays the first answer. A name is only written on create.
- Tests: `test/api/tags.test.ts`, the DB triggers in `test/db/`, and the API source's cases in `test/api/data-source-contract.test.ts`.

## Cards page (`api/cards-data.ts`, `api/card-writes.ts`, `api/routes/admin.ts`; `docs/cards-page.md`, MR-126)

- **Routes (Admin only, 403 before the body is read):** `GET /api/cards/snapshot` → core's `CardsSnapshot` (parsed through `cardsSnapshotSchema` on the way out; people are those with a role, plus the aliases, movements, bank words and virtual-card owner the look-up reads a line with),
  `POST /api/cards` (body `CardSaveBody`; `id` + `basis` = change that row) → `saved` (`created` | `edited` | `same`) | `refused` | `stale` | `gone`, `POST /api/cards/:id/end` (body `{ requestId, basis, on }`, `on: null` clears the last day) → `ended` | `refused` | `stale` | `gone`, `POST /api/cards/:id/remove` (body `{ requestId, basis }`) → `removed` | `stale` | `gone`. The old `GET /api/cards` list stays. A pasted bank line never reaches the Worker: the look-up runs in the page on the snapshot.
- **Writes** run core's `cardSaveCheck` / `cardEndCheck` / `cardRemoveCheck` on the Worker's own rows, then persist in one `db.batch` with one audit line (table `cards`; `before` / `after` hold the fields, `after` also the request id, what was asked and the answer). The audit line is written only while the row is still exactly as core checked it (`rowIs`) and no line has the request id, and the UPDATE only when that line exists, so a stale page writes nothing. A new row's id is `card-req-<requestId>`; its insert and its audit line are conditional INSERT ... SELECT statements (no line has the request id). The new row, an edit and an end day also carry `noClash` (`card-writes.ts`): no other active row for the card shares a day, in the same statements, so two tabs cannot leave overlapping rows; the loser writes nothing and the route answers `stale`. It is a check in the statements, not a database rule (that would need a migration). A repeat gets the first answer; another person, another row or other changes under the same id is a 409. A removal sets `archived_at`; the `cards` table refuses deletes and replaces. A refusal, `stale` or `gone` is not kept, so the same id can be pressed again.
- Tests: `test/api/cards.test.ts`, and the API source's cases at the end of `test/api/data-source-contract.test.ts`.

## Recurring items page (`api/recurring-data.ts`, `api/recurring-writes.ts`, `api/routes/admin.ts`; `docs/recurring-page.md`, MR-124)

- **Routes (Admin only, 403 before the body is read):** `GET /api/recurring/snapshot` → core's `RecurringSnapshot` (`today` + the active rows, each with `entriesAhead` and, for the mortgage set-aside, `setAside`; parsed through `recurringSnapshotSchema` on the way out),
  `POST /api/recurring` (body `RecurringSaveBody`; `id` + `basis` = change that row) → `saved` (`created` | `edited` | `changed` + `endedOn` | `same`) | `refused` | `stale` | `gone`,
  `POST /api/recurring/:id/end` (`{ requestId, basis, on }`, `on` a day or `null` for no last day) → `ended` | `refused` | `stale` | `gone`, `POST /api/recurring/:id/remove` (`{ requestId, basis }`) → `removed` | `stale` | `gone`. The route table is `access.ts`'s `API_ROUTES`.
- **One loader** (`loadRecurringSnapshot`) feeds the read and the write's re-check. `entriesAhead` is one grouped count of non-archived entries dated today or later per recurring id (not a query per row).
- **Core decides, this file persists** (`recurringSaveCheck`, `recurringEndCheck`, `recurringRemoveCheck` on the Worker's own rows; a refusal, `stale` or `gone` is a 200 answer with nothing written). A rule change (new amount, schedule, shift or paycheck flag on a running item) is one 4-statement `db.batch`: audit line on the old row, `UPDATE end_date` (the day before), `INSERT ... SELECT` of the new row, audit line for the new row (`{ replaces }`). A name, kind or end-only change edits in place.
- **Stale guard twice:** core compares `basis` (`recurringBasis(fields)`) with the row it read; then every write repeats the comparison in SQL (`rowIs`), so a change landing between the check and the write writes nothing and the route answers `stale`.
- **Idempotent:** the audit line (table `recurring`) keeps `requestId`, what was asked and the answer; a repeat gets the first answer (`replayRecurring`), another person or other changes under the same id is a 409. A new row's id is `recurring-req-<requestId>` (the no-replace guard trigger fails a second insert, and the whole batch with it). A refusal, `stale` or `gone` is not kept, so the same id can be pressed again. A removal sets `archived_at`; nothing is deleted.
- Tests: `test/api/recurring.test.ts`, and the API source's cases at the end of `test/api/data-source-contract.test.ts`.

## Settings editor (`api/settings-data.ts`, `api/setting-writes.ts`, `api/routes/admin.ts`; `docs/settings-page.md`, MR-121)

- **Routes (Admin only, 403 before the body is read):** `GET /api/settings/snapshot` → core's `SettingsSnapshot` (through `settingsSnapshotSchema`), `PUT /api/settings/:key` (body `SettingSaveBody`) → `saved` | `refused` | `stale` | `confirm` | `unknown`, plus `POST /api/settings/:key/off` (turn an OPTIONAL key off from a day: a blank row), `PUT /api/settings/:key/:day` (edit the value of a row waiting for a day AFTER today; may also answer `gone`) and `POST /api/settings/:key/:day/remove` (take it back → `removed` | `stale` | `gone` | `unknown`); logic in `api/setting-actions.ts`. The old `GET /api/settings` list keeps its shape but masks the admin's phone through core's `maskedSettingValue` ("A number ending in NN"; a blank row stays blank).
- **One loader** (`loadSettingsSnapshot`) feeds the read and the write's re-check. It leaves out `SIMPLEFIN_KEY` (the sealed row), reads only catalog keys, and masks the admin's phone through core's `settingRecordOf`. People offered: those with a role.
- **Writes** run core's `settingFormCheck` on the Worker's own rows. Going live answers `{ kind: "confirm" }` unless the body has `confirmed: true`. Persisting is a plain INSERT (never replace or upsert): a guarded audit line first (table `settings`, record `<key>@<day>`, carrying the request id, the request and the answer; the phone's line says only that it changed and its fingerprint leaves the value out), then the row inserted only while that line exists. Both are guarded on the key's rows, so a lost race writes nothing and answers `stale`. The version stamp is `<rows>@<newest day>#<fingerprint of every day=value>` (core's `settingVersion`), so an EDIT also moves it.
- **Edit and remove** (`persistSettingEdit` / `persistSettingRemove`): one batch of an audit line (`update` / `archive`, guarded on `keyUnchanged` = the key's rows read as `day=value` lines still equal what the check saw, the row still waiting, the request id unseen) and then an UPDATE of `value` / a DELETE guarded on the same and on that line. **Migration 0009** relaxes `settings_no_delete` (same name): a DELETE passes only when the newest `audit_log` line is an `archive` line for that row (`<key>@<day>`) and the row isn't `simplefin_access`; every other settings DELETE still aborts. The archive line's `before` is the whole row (a phone: only `set: true`). The Worker never deletes a settings row any other way. Only a row strictly after the household's today is touched.
- **Blank = off:** the readers of OPTIONAL keys treat a blank row in force as none (`optionalSettingOn`, `jobScheduleFrom` for the hours). A repeat gets the first answer; another person or other changes under the same id is a 409.
- Tests: `test/api/settings.test.ts`, `test/api/settings-actions.test.ts` (turn off, edit, remove, the guards and the trigger), and the API source's cases in `test/api/data-source-contract.test.ts`.

## Account details (`api/account-data.ts`, `api/account-writes.ts`, `api/routes/account.ts`; `docs/data-model.md` "A person's own details")

- **Routes (both roles, `access: "any"` rows in `access.ts`):** `GET /api/account` → core's `AccountProfile` (`name`, `avatar`, `phoneEnd`, `cards`), `PUT /api/account` (body `AccountChangeBody`: a `name`, an `avatar` choice or a `phone`, or null to remove it) and `POST /api/account/cards` (`{ last4, requestId }`) and `POST /api/account/cards/remove` (`{ id }`) → `saved` | `refused` (field + sentence) | `gone`. The person is always the session's, never a body field. A failed check is a 200 answer and writes nothing.
- **Privacy:** `people.phone` is read only by `loadAccount` and leaves it as `phoneEnd`. Audit lines are content-free (`ACCOUNT_AUDIT_NOTES`) and an unchanged save writes nothing (the writes are "set to this", so a replay is harmless).
- **Cards:** only the person's own cards that are not archived or ended are listed; adding refuses a last four on ANY non-archived card (ended ones included), because `cardRowProblems` blocks two overlapping rows with one last four. The card id comes from the request id, so a repeat adds nothing. Remove archives and writes its audit line once.
- **Migration 0010 adds `people.phone`: apply it to the real D1 BEFORE the Worker deploys** (the new code selects the column). A second migration branch renumbers it.
- Tests: `test/api/account.test.ts`, `test/api/roles.test.ts` (the write routes), and the API source's cases in `test/api/data-source-contract.test.ts`.

## Envelopes page (`api/envelopes-data.ts`, `api/envelope-writes.ts`, `api/fund-writes.ts`, `api/routes/envelope-editor.ts`; `docs/envelopes-page.md`, MR-130 to MR-136)

- **Routes (the read is both roles, `access: "any"`; every write is `access: "admin"`, action `envelopes`, so a Member gets 403 "Only an Admin can change the envelopes." before the body is read, MR-132):** `GET /api/envelope-editor` → core's `EnvelopesSnapshot` (through `envelopesSnapshotSchema`), `POST /api/envelope-editor` (body `EnvelopeSaveBody`; `id` + `version` = change that envelope) → `saved` | `refused` | `gone` | `stale` | `blocked`, `POST /api/envelope-editor/:id/close` and `/reopen` (body `{ requestId, version }`) → `closed` / `reopened` | `gone` | `stale` | `blocked`. Named apart from the old `/api/envelopes` reads on purpose. A check that fails is a 200 answer and writes nothing.
- **Core decides, the Worker persists.** `loadEnvelopesSnapshot` builds the snapshot (`envelopesSnapshotOf`, with `envelopesPrivacy` as core's `EnvelopePrivacy` and the viewer's role: for a Member another person's private envelope has no name, tag, kind or dates and an opaque `private-N` id; for the Admin nothing is hidden). Writes (the Admin's) run `envelopeFormCheck` / `reopenCheck` on the Worker's own rows with every tag it knows (`takenTags`). An opaque id gives `gone`.
- **Version and idempotency.** `version` is the count of the envelope's audit lines (`atVersion`); a write from an older version is `stale`. Every write is one conditional `INSERT ... SELECT` audit line (`after` holds `{ requestId, request, answer }`) plus an UPDATE that runs only when that line exists, so a repeat writes once, the same id for another request or by the other person is a 409, and two tabs can't both win. A new id is `env-req-<requestId>`. Close sets `closed_on` only (never archives); reopen clears it. Nothing is deleted (`envelopes_no_delete`); the tag is unique across every row, closed ones included (`envelopes_no_replace`).
- **Auto-close** (`closeUsedUp` + `persistAutoClose`): after a save, close or reopen, each open custom envelope with nothing left (core's `shouldAutoClose`) is closed with a `system` audit line (a fund never is). Also run after a charge is added from the pages (`POST /api/entries`); not after the Ledger's add or the bank pull (known limit).
- **Fund money (MR-135):** `POST /api/envelope-editor/:id/fund-money` (body `FundMoneyBody`, Admin only) writes ONE entry (typed, `status: charged`, `owner: household`, id `fund-<requestId>`) with a part for the fund and an audit line: a payback (money back from savings) is money in; a check back is money out with `entries.fund_return = 1` (migration 0008, money out only). Entries only ever add, so there is no `version`. The note is `<words> #<tag>`, so a private fund's note is masked for the other person as any tagged entry. The fund's figures (start, spent, given back, paid back) are core's `envelopeSummary` (`fund`), the same on the page, the forecast and the cards; a reimbursement pull (a money movement, no part) never reaches it. A check back is refused over what is left of the fund, a day before the fund's first day is refused; a budget, a weekly envelope or an archived one is `blocked`.
- **Fund correction (MR-138):** `POST /api/envelope-editor/:id/fund-correction` (body `FundCorrectionBody`: request id, what Left should be, day, note; Admin only, before the body is read) and `.../fund-correction/:cid/undo` (body: request id). A correction is a row of `fund_corrections` (migration 0021: id `fcor-<requestId>`, `cents` = the signed difference taken off Left, never 0; `undone_at`/`undone_by` set by Undo; no delete, no replace, id fixed) plus ONE audit line (`create`, or `undo`), in one `db.batch` (`fund-writes.ts`); it is never an entry, so no balance, lock or forecast moves. The Worker computes the difference from its own `envelopeSummary` (`left`), so Left ends as typed; core's `fundCorrectionCheck` words the refusals. Undo writes its audit line only while the correction is still counted and the UPDATE only when that line landed (a second press writes nothing; the same request id replays its first answer). `loadHousehold` reads the rows that are not undone and `envelopeFromRows` puts them on the fund as `corrections`. Tests: `test/api/fund-correction.test.ts`.
- **A fund can't be private (MR-132, core's `envelopeFormCheck`):** a save with `kind: fund` and `private: true` is refused on the Private field. Funds already stored as private stay private until their maker edits them.
- **Archived (MR-136) is computed, never stored:** core's `isArchived(envelope, today)` (closed, and the Tue-Mon week of `closed_on` is over). No job and no `archived_at` write; `envelopesResponse`, the snapshot and the pickers skip it, `/api/envelopes` still lists it for a day before it was archived, and every write on it answers `blocked` with `ENVELOPE_ARCHIVED_WORDS`. Its entries and name stay.
- **Close for the week (MR-184, MR-185; migration 0030):** table `envelope_closures` (one row per envelope and week start: `closed_by`, `closed_at`, `reopened_at`; primary key `(envelope_id, week_start)`; triggers refuse delete, replace, a changed key and a non-weekly envelope, so a reopen only fills `reopened_at` and a re-close clears it). `POST /api/envelopes/:id/close-week` and `.../reopen-week` (`api/routes/envelope-week.ts`, `requireAdmin("closeWeek")`, so a Member is 403 first; body `WeekChangeBody` (`requestId`, `version`, `weekStart`: the week the page showed; a different current week answers `stale` with `WEEK_ROLLED_WORDS`), answer `EnvelopeChangeResult`) run core's `weekChangeCheck` on the Worker's own rows, then `persistWeekChange` (`api/envelope-week-writes.ts`) in one `db.batch` with the same conditional audit line, `version` and request-id replay as the other envelope writes (audit actions `close-week` / `reopen-week`, table `envelopes`). Only the week holding today can be closed. `GET /api/envelopes` carries `closedThisWeek` on an `EnvelopeView` closed for the period holding today. `db/map.ts` `envelopeFromRows` turns the open rows into `Envelope.closedWeeks`, so every consumer (cards, forecast, Bob, Discord, the page) reads one fact. The table is app-made working data: `scripts/import/src/upload-format.ts` lists it in `NOT_UPLOADED`. **Deploy order:** `api/load.ts` selects the new table, so apply migration 0030 to a D1 BEFORE the Worker that reads it goes live. Tests: `test/api/envelope-week.test.ts`, `test/db/constraints.test.ts`.
- **A weekly envelope's amount (MR-183; `api/routes/weekly-amount.ts`, `api/weekly-amount-writes.ts`, `test/api/weekly-amount.test.ts`):** `PUT /api/envelopes/:id/weekly-amounts` (body `WeeklyAmountBody` `{ requestId, version, cents, start: "this-week" | "next-week" }`, strict; `access: "admin"`, action `weeklyAmounts`, so a Member gets 403 before the body is read) → `saved` (`from`: the first day it is in force) | `refused` (core's `weeklyAmountCheck` words per field) | `gone` | `stale` | `blocked` (not a weekly built-in, or archived). The amount stays in ONE place, `envelope_weekly_amounts`: a change on a first day that has a row updates that row's `cents` (its key never changes, so the key guards stay), any other day inserts a row; nothing is deleted. One conditional audit line on the envelope (`update`, `before` / `after` = `{ weeklyAmountCents, from }`, plus `requestId`, `request`, `answer`) is written only while the history still holds `version`, and the row write only when that line exists, like `envelope-writes.ts` (whose guards it reuses); a repeat of the request id replays the answer, the same id for another request or by the other person is a 409. The snapshot's weekly row carries `later` (the next change that has not started, `laterAmount` in `envelopes-data.ts`).
- Tests: `test/api/envelope-editor.test.ts`, `test/api/fund-money.test.ts`, `masking.test.ts` (the path is in its scan), `roles.test.ts`, and the API source's cases at the end of `test/api/data-source-contract.test.ts`.

## Owed to family (`api/model.ts` `familyLoanMovesOf`, `owedToFamilyCents`; core `family-loan.ts`, MR-137)

- The Settings amount (`family_loan_owed`) is the start; entries core reads as a family loan in / payback (`familyLoanMove`: saved `movementKind`, else the note against the Money movements rows) add and take off after the amount's day, up to today (Planned and later days wait). `GET /api/balances` and the dashboard snapshot (`familyLoanMoves`, only when there are some) use the same number. Test: `test/api/family-loan.test.ts`.

## Money movements page (`api/movements-data.ts`, `api/movement-writes.ts`, `api/routes/admin.ts`; `docs/money-movements-page.md`, MR-122)

- **Routes (Admin only, 403 before the body is read):** `GET /api/money-movements/snapshot` → core's `MovementsSnapshot` (parsed through `movementsSnapshotSchema` on the way out), `POST /api/money-movements` (body `MovementSaveBody`; `id` = change that row) → `saved` | `refused` | `gone`, `POST /api/money-movements/:id/remove` (body `{ requestId }`) → `removed` | `gone`. The old `GET /api/money-movements` list stays.
- **One loader** (`loadMovementsSnapshot`) feeds the read and the write's re-check: the active rows with ids, every non-archived person (an allowance may be for a child), and the aliases, bank words and recent lines from the Aliases loader (only to warn and to show catches).
- **Writes** run core's `movementFormCheck` on the Worker's own rows (a refusal is a 200 answer, nothing written; a row that isn't active is `gone`), then persist in one `db.batch` with one audit line (table `money_movements`; `before` / `after` hold the fields, `after` also the request id, what was asked and the answer). A new row's id is `movement-req-<requestId>`; a change or removal writes its audit line only while no line has the request id, and its UPDATE only when that line exists. A repeat gets the first answer; another person or other changes under the same id is a 409. A removal sets `archived_at`; nothing is deleted.
- **Reconcile reads this table (MR-134):** the Worker loads the non-archived rows at the start of every pull, so a save, edit or remove changes the next pull and nothing before it (an entry keeps the kind saved on it). The page only edits the table; its catches read a note the way reconcile does: `loadMovementsSnapshot` asks `loadAliasesSnapshot(..., withNotes)` so a line that has `#tags` also carries its whole note (`MovementLine.note`), which a money movement reads as words (a Match `cousin` or `#cousin` fits `#cousin`, never `#cousins`) while an alias reads the text without the tags. The Aliases page never gets the note.
- Tests: `test/api/money-movements.test.ts`, and the API source's cases at the end of `test/api/data-source-contract.test.ts`.

## The Lynx Ledger (`api/routes/ledger.ts`, `api/ledger-writes.ts`, `docs/ledger-page.md`, ADR 0020)

- **Routes (Member and Admin, `access.ts`):** `GET /api/snapshot/ledger` (core's `LedgerSnapshot`: the dashboard's snapshot plus one `entryFacts` row per stored entry), `POST /api/ledger/transactions` (add),
  `PATCH /api/ledger/transactions/:id` (edit), `PATCH .../:id/private` (the Private box, the note on a locked entry that needed one, and, for the Admin, the envelope and note of any locked line: MR-141. `saveChange` gives such a save the audit words `LEDGER_AUDIT_NOTES.fix` with the envelope's tag before and after and whether the note changed, never the words: `lockedFix` in `routes/ledger.ts`), `POST .../:id/remove`, `POST .../:id/undo-add`,
  `POST /api/ledger/undo/:id` (Undo of an edit, a Private change or a remove). **Unlock and lock again one line (MR-140, Admin only):** `POST /api/entries/:id/unlock` and `.../relock` (body `{ requestId }`; `requireAdmin("unlock")` first, so a Member is 403 before anything is read; the day-unlock stub `POST /api/days/:date/unlock` is untouched). `changeLock()` runs core's `ledgerUnlockCheck` / `ledgerRelockCheck` on the Admin's snapshot, and `persistLock` (`ledger-writes.ts`) writes only `confirmed` and `unlocked` in one batch guarded on the entry's `updated_at` (a changed entry is a 409), with one `audit_log` line in fixed words (`unlock` or `relock`, actor, entry, before and after in the log's own columns, no amount) and the `ledger_work` request id for a retry. No Undo row is kept. `entries.unlocked` is migration 0018 (hand-written ALTER, so the table's guard triggers stay; apply it to a D1 BEFORE the Worker that reads the column goes live); every pull update clears it (`pull/persist.ts`), and reconcile's write plan keeps an unlocked entry's day (`confirmByReconcile` locks it again where it sits). Each runs core's check on the viewer's own masked snapshot (`ledgerSnapshotOf`), answers a failed check as 200 data (`ok: false`),
  and persists only a passed plan in one `db.batch`, every statement after the first conditional on the entry's `updated_at` (a lost race writes nothing; a 409 `conflict`). Owner and `created_by` are the session person, never the body.
- **Private** (`entries.private_by`, migration 0006): `Privacy.entryNote(entryId, note)` turns another person's Private note into core's `PRIVATE_DESCRIPTION` in EVERY read that shows entries (snapshots, `/api/entries`, forecast lines, reconcile), not only the ledger's.
  A new view that carries an entry's note goes through `privacy.entryNote`, never `privacy.note` alone. Edits keep an unchanged hidden-envelope part's real id (the page only sees `private-N`).
- **Remove is a real delete:** migration 0006 relaxes `entries_no_delete` to let a Planned or Charged, bank-unconfirmed entry go; its parts and roll state are deleted with it. The audit line (`audit_log.after` = `{"what": "<fixed words>"}`) never holds an amount or a description (`LEDGER_AUDIT_NOTES`).
- **Reordering a day** (`POST /api/ledger/days/:date/order`, `entries.sort_order`, migration 0017, MR-155, ADR 0025): Member and Admin; display only, one order for the household. The body is `{ requestId, expected, order? }` (the day's line ids as the page drew them, and the new order; no `order` = back to the usual order); core's `ledgerReorderCheck` runs on the viewer's own snapshot (a day that changed since is `kind: "stale"`, a held line moved is `refused`, nothing to do is `same`: all 200 data). `persistReorder` writes one batch: the request row first, under a guard that every line still holds the place core read (`json_each` over `[id, was]` pairs, one bound parameter) and is not archived, then one `UPDATE entries SET sort_order` per line, each only once the request row exists (a lost race leaves nothing, and answers stale), then one audit line (`reorder`, table `ledger_day`, record = the day, `{ what, lines }`: the count, never a name or an amount). It never touches `updated_at` and writes no per-entry audit line, so an edit's Undo stays good after a reorder. A line saved with another day (`persistChange`) or rolled to another day by a pull (`pull/persist.ts`) gets `sort_order` NULL; a pull that changes a line in place, or adds one, leaves the order alone (a new line has no place, so core draws it after the placed ones). Migration 0012 follows 0011's hand-written style (`ALTER TABLE ... ADD` with a named CHECK; no table rebuild, which would drop the guard triggers). **Deploy order: apply migration 0017 to the real D1 BEFORE the Worker deploys** (`api/load.ts` selects `entries.sort_order`, so the new code breaks every read without the column; old code ignores it). **Migration chain:** its snapshot chains to the one before it on `main`; `entries.unlocked` is 0018, above it, and its snapshot chains to this one's and holds `sort_order` too. Whichever of several open migrations merges later must re-point its snapshot's `prevId` at the previous journal entry's snapshot id AND fold the earlier ones' new columns into its own snapshot; `scripts/migrations-chain.test.ts` checks both.
- **`ledger_work`** (working data like `entry_parts`: no guard triggers, in `TABLES` and the backup): `request:<id>` keeps the answer a request id got (a retry returns it; another person's repeat or another kind of change is 409), `undo:<undoId>` keeps the entry as it was.
  Both are wiped 30 minutes on (`KEEP_MINUTES`, by the next ledger write). Undo works only for the person who made the change, and only while the entry's audit-line count is what it was right after the change (anything else that wrote to it makes it stale).
- **Find and fix (MR-180, Admin only: `requireAdmin("bulkFix")`, a Member's call is 403, no migration)** (`api/ledger-bulk.ts`, `routes/ledger.ts`; core's `ledger-search.ts` / `ledger-search-wire.ts`): `GET /api/ledger/search?q&tag&from&to&envelope&direction&offset&limit` reads **every** line the viewer may see (the snapshot builders take `{ whole: true }`, so the `SNAPSHOT_BACK_DAYS` window doesn't apply; another person's Private line or private envelope is left out through `privacyFor` / `hiddenFrom`, never masked) and answers core's `ledgerSearch` (newest first, 50 a page, 200 at most, `updatedAt` per row as the version). `POST /api/ledger/bulk-fix` `{ requestId, envelopeId, lines: [{ id, updatedAt }] }` (64 KB `bigBody`, at most 100 lines) plans with core's `bulkFixCheck` (each line through MR-141's `ledgerPrivateCheck`), then writes **per line** through `persistChange` guarded by the line's `updated_at` (one audit line, one Undo row and one request row `${requestId}.${position}` per changed line, so a retry or a resumed press writes once: a resumed press asks about every position before its version check, so a line it already wrote (whose `updated_at` has moved on) is `fixed` with its Undo, never `stale`); a line that changed since is `stale` and skipped; the batch's own answer is stored under the press's request id. `POST /api/ledger/bulk-fix/undo` `{ requestId, batchId }` undoes every line of the batch through the single-line Undo (30 minutes, same person, untouched line); a line whose own undo request row (`${requestId}.${position}`) exists answers from it, so an Undo sent again counts what it already put back. Tests: `test/api/bulk-fix.test.ts` (admin, member 403, private not leaked, stale skip, idempotent, resumed, cap, audit, undo) and the shared contract.
- **Tests:** `test/api/ledger.test.ts` (redaction across every read, the writes, the real delete, the Undo copy's life) and the shared data-source contract (`ledger: true` in `data-source-contract.test.ts`). Each source the contract opens sees a moment a second later than the last, so what a test adds is the newest.

## SimpleFIN connection (`src/simplefin/`, `api/routes/admin.ts`; Settings page in the app; the pull that uses it is below)

- **Routes (Admin only, `access.ts`):** `GET /api/simplefin` → `{ connected, key: ready|missing|invalid, unreadable, lastTestAt, needsRelogin }` (never the value),
  `POST /api/simplefin/token` (body `{ token }`, a setup token) → `{ kind: "connected" }` or `{ kind: "refused", reason, message }` (200: a refusal is an answer;
  the reasons and their plain words are `SIMPLEFIN_REFUSAL_WORDS` in core's `simplefin-wire.ts`, shared with the app's mock), `DELETE /api/simplefin` → `{ kind: "disconnected" }`
  (wipes the value, works without the key, a repeat is fine). `POST /api/simplefin/test` is still a 501 stub. `GET /api/simplefin`'s `lastTestAt` is the last good pull. Wire schemas: `@home-budget/core/wire`.
- **Where it lives:** one column, `settings.sealed_value` (migration 0004), on one row, `simplefin_access` (day `2000-01-01`, empty `value`, made by the migration). No new table.
  Only `simplefin/store.ts` touches the column; every other read of Settings selects `settingColumns` (all but the sealed one) and the Settings list leaves that row out. A test
  (`test/simplefin/source-rules.test.ts`) fails on a bare read, on any other file naming the column, on `.SETTINGS_KEY` outside `admin.ts` and on any `console` in `simplefin/`.
  The migration's row is not seed data: `expectSeeded` ignores it.
- **Encryption** (`sealed.ts`): AES-256-GCM, a fresh random 12-byte nonce per write, the row's name bound in as additional data; stored as `v1.<nonce>.<ciphertext+tag>` (base64). The key is the
  Worker secret `SETTINGS_KEY` (32 random bytes, base64; a binding, never a var, never in the generated config; `docs/deploy.md`). Missing → `key-missing`, not 32 bytes of base64 or all zeros →
  `key-invalid`. **The key is checked before the token is sent anywhere** (a token works once). A value the current key can't open is `unreadable` in the status; key rotation = connect again with a
  new token (the save re-seals it). No re-encryption job exists.
- **Claim** (`claim.ts`, `setup-token.ts`): the setup token is Base64 of a claim URL (URL-safe alphabet, spaces and missing padding tolerated). The address must be `https`, no credentials, no port, a public-looking
  host (never an IP in any spelling, `localhost` or a private suffix). One `POST` with `redirect: "manual"` (a 3xx is a refusal), a 10 s limit, the answer read to 2 KB, and the access URL in it checked again and split
  by `splitAccessUrl` into an address and a Basic `Authorization` header (**every request to the bridge sends the header and the bare address, never credentials in the URL**; the pulls will use it). A 403 is "already used".
  Failures are reasons, never text from the token, the address, the answer or an error. Nothing in `simplefin/` logs; the audit line (`connect` / `disconnect`, `settings`, `simplefin_access@2000-01-01`) says only that.
- **Protocol (SimpleFIN's published `protocol.md`, read from its GitHub source):** confirmed: the token is Base64 of a URL; the claim is a POST to it; the answer is the access URL (`https://user:pass@host/simplefin`);
  403 = used or unknown (could mean the data is compromised, so tell the person to disable the token); only `https`; `GET <access url>/accounts` with HTTP Basic auth; verify certificates (the platform does).
  **Unconfirmed:** that the POST needs no body or `Content-Length: 0` (the docs' example is `curl -X POST`), whether credentials in the access URL are percent-encoded (the code decodes them either way),
  how a real bridge behaves on a 4xx other than 403, and URL-safe or unpadded Base64 tokens (accepted anyway). Nothing here has talked to a real SimpleFIN server; the tests use a fake `fetch`.
- **Tests:** `test/simplefin/` (sealed, setup-token, claim, source-rules; `keys.ts` has made-up keys), `test/api/simplefin.test.ts` (routes, with `vi.spyOn(globalThis, "fetch")`), `test/api/simplefin-source.test.ts` (the app's
  API source against the Worker), and the SimpleFIN block at the end of `test/api/masking.test.ts` (every GET route and write answer, three viewers, with and without the key, for the value, its ciphertext, the token and the keys).

## Hourly jobs (`src/jobs/`, `docs/hourly-jobs.md`)

- One hourly Cron Trigger (UTC) calls the default export's `scheduled`; `runDueJobs(db, now)` reads `time_zone`,
  `reconcile_mode` and the optional `job_pull_hours` / `job_health_hour` / `backup_hour` Settings, asks core's `dueJobs`,
  and runs what is due. The bodies (`bodies.ts`): the backup (below), the bank pull (next section) and the health check (`jobs/health.ts`) are real. `runDueJobs(db, now, run, real)` runs stubs unless `real` names the job.
- The record is the audit log (no new table): a `system` line per run, `table_name` `scheduled_job`, `record_id`
  `<job>@<slot>`; the newest per job (up to the current local slot, so future slots are ignored) is "last run". A slot is
  claimed with a conditional insert before it runs. A throwing body leaves `failed@<job>@<slot>` and the tick goes on. The
  real backup (`RETRY_AFTER_FAILURE` in `bodies.ts`) is the exception: it runs first and claims on success, so a failure
  leaves the slot free for the next hourly tick in the catch-up window (failures are `failed@backup@<slot>@<time>`). A bad
  Setting falls back per key (mode to `off`) with a `config-error@<key>@<date>` line; only a bad time zone throws.
- `POST /api/dev/run-jobs` (Admin) runs one tick at the `X-Now` moment; 404 first (any role, signed in or not: `devRoutesOff` runs before the login on purpose, so the deployed check can see it; it reveals only that the prefix is special, everything else is still a 401) unless `NOW_OVERRIDE=allowed`;
  400 when the moment is more than 6 hours from the real time.
- The Cron Trigger (`0 * * * *`) is in the generated config for both modes and not in `wrangler.jsonc` (the drift test
  compares only the fixed parts); `wrangler dev --test-scheduled` fires it by hand.
- `export default Object.assign(app, { scheduled })`: tests still call `app.request`; keep `AppType` on the plain app.
- `scheduled` runs `liveBodies(env, db)` (the real backup, pull and health check) and, once the tick is done, throws one error naming any failed jobs
  and their codes, so Workers Issues sees a failed invocation. `POST /api/dev/run-jobs` stays all stubs (never the bucket).
- **Missed-run check** (`jobs/overdue.ts`, core `pullOverdue`, MR-170, `docs/hourly-jobs.md`): `scheduled` asks `pendingOverdueAlert` after the jobs and joins its line to the tick's ONE message (`notify/overdue.ts`: `overdueNotice`, `joinNotices`); `markOverdueAlerted` writes `pull-overdue@<slot>` only after `sendNotice` answered `sent`. It never throws into the tick. Nothing is overdue with mode `off`, SimpleFIN not connected (`loadSealed`) or no good pull ever; a slot with a `failed@pull@<slot>` line is left out. `GET /api/health?check=pull` is the same `checkPullOverdue` on the real clock: 200 `ok` / 503 `pull-overdue` (plain `/api/health` stays DB-free; another `check` value is 400). Tests: `test/jobs/overdue*.test.ts`, `test/api/health-pull.test.ts`, `test/notify/overdue.test.ts`.

## The bank pull (`src/pull/, `src/simplefin/client.ts`, `access.ts`; core `pull.ts`; `docs/hourly-jobs.md`, `docs/deploy.md` "Turn on the bank pull")

- **Files:** `simplefin/access.ts` (`loadAccess`: the sealed access URL opened with `SETTINGS_KEY`, for one pull) · `simplefin/client.ts` (`fetchBank`: `GET <url>/accounts?start-date&end-date&pending=1&version=2`
  in 60-day windows, the Basic header and the bare address, `redirect: manual`, 20 s, 4 MiB; `readBankAnswer` turns the JSON into accounts and lines, skipping and counting what
  isn't usable; amounts are strings parsed to cents with no floats; a line's posted day is its epoch in the household zone, the bank's "transacted" date is never read; a line with no
  posted day is pending; the bank's errors are kept as short codes only, `con.auth` = needs a new login) · `pull/accounts.ts` (`matchAccounts`: row to bank account by id, else by the name
  "Checking" or the last 4 in the name, one candidate only) · `pull/run.ts` (`runPull(db, mode, now, { settingsKey, send? })`) · `pull/persist.ts` (`savePull`, one `db.batch`) ·
  `jobs/bodies.ts` wires it in as the `pull` body (`SETTINGS_KEY` is read there and in `admin.ts` only: `source-rules.test.ts`).
- **The rules are core's** (`pullReconcile`): names, matching, write plan with placement on the posted day, roll forward. The Worker only loads rows, calls it and saves the answer.
  Entries it adds get owner from the alias / cards / virtual-card rules; an entry it pairs with that nobody owned gets the same owner on its update (`entryOwners` in: `madeByPerson` is a creator or any person audit line (`loadPersonEditedIds`); `PullUpdate.owner` out, one `owner` column and the audit line's old and new owner, MR-186); the alias's envelope as a part for money out, a `merchant` and a movement kind; `source: bank`, no creator.
- **Live vs dry-run** (`reconcile_mode`, effective-dated rows; the import leaves `dry-run`; going live is a new row, `docs/deploy.md`): dry-run saves the run, the pull log and the job-health row's last good pull only.
  Live also writes entries (one UPDATE per changed entry, guarded on the `updated_at` the pull read, so a person's edit in between wins and that change is skipped), audit lines
  (`system`, with the run id; conditional on the change having landed), roll state, each account's balance (`accounts.balance_cents`, which the forecast and the day lock read) and
  `last_good_live_run_at`. The balance check isn't run (`balance_diff_cents` stays null).
- **Failures** are saved first (a run with outcome `error` / `needs-relogin`, a failed log line per account, `job_health.last_error` / `needs_relogin`), then thrown as `PullError` with a fixed code
  (`key-missing`, `key-invalid`, `unreadable`, `needs-relogin`, `revoked`, `payment-required`, `unreachable`, `redirected`, `bridge-error`, `bad-answer`, `bank-error` (an error the bank reports for checking or for no account in particular: nothing is reconciled and `last_good_live_run_at` doesn't move), `no-checking`, `reconcile-failed` (working the bank's answer out failed) and `save-failed` (the batch was refused): both after the bank answered, a failed run is saved, nothing else changed); the dispatcher records `failed@pull@<slot>`
  and `scheduled` throws so Workers Issues sees it. "Not connected yet" is not a failure. No message or code holds free bank text, the address or credentials (a bank error is kept as a short allow-listed code); nothing logs. A pull claims its slot first and is not retried.
- **Ids:** the run is `run-<moment>`, a log line `pull-<moment>-<account row id>`, an added entry `bank-<moment>-<n>`; two pulls can't share a moment (the slot claim).
- **Tests:** `test/pull/run.test.ts` (whole pull against the seeded D1 with a fake `fetch`: dry-run, live, repeat, roll state, every failure, the dispatcher, the mode switch), `test/pull/accounts.test.ts`,
  `test/simplefin/client.test.ts` (amounts, answers, windows, merge, status codes, size limit).

## Job health (`src/jobs/health.ts`, `docs/hourly-jobs.md`)

- Daily `job-health` body: reads `job_health`, checking's last good bank day, the mode and the audit log's `backup@…` (only action `run` counts, a stub's `would-run` is not a backup) and `failed@backup@…` lines.
  `healthProblems` is pure (`HealthFacts` in, codes out); `runHealthCheck` loads the facts and throws a `HealthError` (code = the most serious problem) naming every problem in our own plain words. `bodies.ts` logs the sentences
  (no ids, values or bank text) and rethrows, so it is a failed run and a failed invocation: that is the alert. It uses `api/job-health.ts`'s `jobStatus` for live freshness.
- Tests that tick at later moments than the seed's December call `keepHealthFresh()` (`test/jobs/fresh-health.ts`), else the check rightly fails them.

## Nightly backup (`src/backup/`, `docs/ops-runbook.md`, ADR 0019)

- **Files:** `crypto.ts` (AES-GCM; the object is `HBB2` + day + nonce + ciphertext, header = the authenticated data; imports
  only `compress.ts` and `errors.ts`, because `scripts/backup-decrypt*` runs it in Node) · `compress.ts` (gzip, and gunzip with a
  size cap) · `errors.ts` (`BackupError` + its plain messages) · `names.ts` (keys, the keep counts, `selectDeletions`: only its own names) · `format.ts` (the SQL text, no imports but
  `compress.ts` / `errors.ts`) · `tables.ts` (`DUMP_TABLES` from the schema's `TABLES`) · `dump.ts` (`readTables`: one `batch()`) · `run.ts` (the job:
  key check first, then head/dump/encrypt/put/weekly/retention). `jobs/bodies.ts` wires it in.
- **Bindings:** `BACKUPS` (R2, in `wrangler.jsonc` and the generated config) and the **secret** `BACKUP_KEY` (32 random bytes
  in base64): never in a config file; locally in a git-ignored `.dev.vars`. A missing or bad key (or no bucket) throws
  before the database is read: no plaintext is ever written.
- **Never log a key or a row.** The job's only console line is a `BackupError`'s fixed message; the dispatcher keeps only the
  error class and `code`.
- **A new table** goes in `schema.ts`'s `TABLES` (parents first) AND `scripts/backup-counts.sql`; `test/backup/dump.test.ts` and
  `scripts/backup-docs.test.ts` fail until both are done. Never `INSERT OR REPLACE` into a restore (the guard triggers), except `settings`, which a migration seeds (`SEEDED_TABLES` in `backup/format.ts`).
- **Tests:** `test/backup/*` and `test/jobs/backup-job.test.ts` run in workerd with a simulated R2 (`env.BACKUPS`; it keeps no
  storage class, so that is asserted on the `put` call) and a second empty D1 (`env.SCRATCH`) for the restore round trip.
  `scripts/backup-decrypt.test.ts` is the Node side. Try it locally: `docs/ops-runbook.md` ("The same drill on your own computer").
