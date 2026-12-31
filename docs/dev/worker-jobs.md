# Worker notes: bank connection, jobs, pull and backup

Moved out of `apps/worker/CLAUDE.md` so the file that loads on every session stays short. Covers the SimpleFIN connection, the hourly jobs, the bank pull, job health and the nightly backup. The rules are unchanged; the folder's `CLAUDE.md` keeps the short list of rules that prevent real mistakes and links here.

## SimpleFIN connection (`src/simplefin/`, `api/routes/admin.ts`; Settings page in the app; the pull that uses it is below)

- **Routes (Admin only, `access.ts`):** `GET /api/simplefin` → `{ connected, key: ready|missing|invalid, unreadable, lastTestAt, needsRelogin }` (never the value),
  `POST /api/simplefin/token` (body `{ token }`, a setup token) → `{ kind: "connected" }` or `{ kind: "refused", reason, message }` (200: a refusal is an answer;
  the reasons and their plain words are `SIMPLEFIN_REFUSAL_WORDS` in core's `simplefin-wire.ts`, shared with the app's mock), `DELETE /api/simplefin` → `{ kind: "disconnected" }`
  (wipes the value, works without the key, a repeat is fine). `POST /api/simplefin/test` is a 501 stub (`stub: true` in `API_ROUTES`). `GET /api/simplefin`'s `lastTestAt` is the last good pull. Wire schemas: `@home-budget/core/wire`.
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
  how a real bridge behaves on a 4xx other than 403, and URL-safe or unpadded Base64 tokens (accepted anyway). The tests use a fake `fetch`, never a real SimpleFIN server.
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
- The Cron Trigger (`0 * * * *`) is in the generated demo and production configs (`public-demo` writes an empty `crons` list) and not in `wrangler.jsonc` (the drift test
  compares only the fixed parts); `wrangler dev --test-scheduled` fires it by hand.
- `export default Object.assign(app, { scheduled })`: tests still call `app.request`; keep `AppType` on the plain app.
- `scheduled` runs `liveBodies(env, db)` (the real backup, pull and health check) and, once the tick is done, throws one error naming any failed jobs
  and their codes, so Workers Issues sees a failed invocation. `POST /api/dev/run-jobs` stays all stubs (never the bucket).
- **The day's balances** (`jobs/balances.ts`, MR-642, `docs/hourly-jobs.md`): `scheduled` calls `recordBalances` after the jobs; it writes `balance_history` from 22:00 household time (at once while empty) and never throws into the tick. No Setting, no audit line.
- **Missed-run check** (`jobs/overdue.ts`, core `pullOverdue`, MR-170, `docs/hourly-jobs.md`): `scheduled` asks `pendingOverdueAlert` after the jobs and joins its line to the tick's ONE message (`notify/overdue.ts`: `overdueNotice`, `joinNotices`); `markOverdueAlerted` writes `pull-overdue@<slot>` only after `sendNotice` answered `sent`. It never throws into the tick. Nothing is overdue with mode `off`, SimpleFIN not connected (`loadSealed`) or no good pull ever; a slot with a `failed@pull@<slot>` line is left out. `GET /api/health?check=pull` is the same `checkPullOverdue` on the real clock: 200 `ok` / 503 `pull-overdue` (plain `/api/health` stays DB-free; another `check` value is 400). Tests: `test/jobs/overdue*.test.ts`, `test/api/health-pull.test.ts`, `test/notify/overdue.test.ts`.

## The bank pull (`src/pull/, `src/simplefin/client.ts`, `access.ts`; core `pull.ts`; `docs/hourly-jobs.md`, `docs/deploy.md` "Turn on the bank pull")

- **Files:** `simplefin/access.ts` (`loadAccess`: the sealed access URL opened with `SETTINGS_KEY`, for one pull) · `simplefin/client.ts` (`fetchBank`: `GET <url>/accounts?start-date&end-date&pending=1&version=2`
  in 44-day windows (the bridge is reported to warn past 45), the Basic header and the bare address, `redirect: manual`, 20 s, 4 MiB; `readBankAnswer` turns the JSON into accounts and lines, skipping and counting what
  isn't usable; amounts are strings parsed to cents with no floats; a line's posted day is its epoch in the household zone, the bank's "transacted" date is never read; a line with no
  posted day is pending; the bank's errors are kept as a short code plus the account and connection ids they name, `con.auth` = needs a new login; `errorTouches` says which accounts an error is about: never another connection's; then its own account id, else everyone it may be; a connection's name is the only bank text that leaves, cleaned by `connectionName`) · `pull/accounts.ts` (`matchAccounts`: row to bank account by id, else by the name
  "Checking" or the last 4 in the name, one candidate only; several "Checking" are told apart by the last 4; while the answer has any error only checking is re-found by name, and only with its last 4 in it) · `pull/run.ts` (`runPull(db, mode, now, { settingsKey, send? })`) · `pull/status.ts` (`saveBankAccountStatus`: core's `nextBankAccounts` over the answer, both modes) · `pull/persist.ts` (`savePull`, one `db.batch`) ·
  `jobs/bodies.ts` wires it in as the `pull` body (`SETTINGS_KEY` is read there and in `admin.ts` only: `source-rules.test.ts`).
- **The rules are core's** (`pullReconcile`): names, matching, write plan with placement on the posted day, roll forward. The Worker only loads rows, calls it and saves the answer.
  Entries it adds, and entries it pairs with, get the owner of the card used (registered or virtual); with no card, an added one takes the alias's owner and a paired one is filled in only if nobody owned it (`entryOwners` in: `madeByPerson` is a creator or any person audit line (`loadPersonEditedIds`); `PullUpdate.owner` out, one `owner` column and the audit line's old and new owner, MR-186); the alias's envelope as a part for money out, a `merchant` and a movement kind; `source: bank`, no creator.
- **Live vs dry-run** (`reconcile_mode`, effective-dated rows; the seed sets `dry-run`; no row means `off`; going live is a new row, `docs/deploy.md`): dry-run saves the run, the pull log and the job-health row's last good pull only.
  Live also writes entries (one UPDATE per changed entry, guarded on the `updated_at` the pull read, so a person's edit in between wins and that change is skipped), audit lines
  (`system`, with the run id; conditional on the change having landed), roll state, each account's balance (`accounts.balance_cents`, which the forecast and the day lock read) and
  `last_good_live_run_at`. The balance check isn't run (`balance_diff_cents` stays null).
- **What a run wrote is kept for Undo (MR-370, migration 0042).** In the same batch, each entry a live run adds or changes gets a `reconcile_changes` row
  (kind, the bank line's opaque id for an add, the changed columns and roll state as they were for a change; a change row is written only if the entry's `updated_at` is the run's, so a lost race leaves none).
  Every entry a run writes carries the run's moment as `updated_at`: that equality is how Undo knows nothing has touched it since. The pull reads the bank lines of reverted adds and hands them to
  `pullReconcile` as `skippedBankLines`: those lines are still matched, only their adds are dropped (and taken out of `counts.missing` / `pending`) (MR-371);
- **Bank lines by id (MR-499):** `run.ts` loads `bank_links` and passes them to `pullReconcile` as `bankLinks`; `persist.ts` writes each new pending pairing and each pending add (delete then insert, only while the entry is there: no upserts). Live runs only. "Undo the last reconcile" deletes the rows its run wrote for the lines it takes back.
  the run's `updated` is rewritten in the batch to the changes that landed, so a run whose changes all lost a race isn't an undo target; `before_json` also holds `rollAfter` (the roll state the run left), which the undo checks before putting the old one back; `api/reconcile-undo.ts` is the undo itself ([Worker API](./worker-api)).
- **Failures** are saved first (a run with outcome `error` / `needs-relogin`, a failed log line per account, `job_health.last_error` / `needs_relogin`), then thrown as `PullError` with a fixed code
  (`key-missing`, `key-invalid`, `unreadable`, `needs-relogin`, `revoked`, `payment-required`, `unreachable`, `redirected`, `bridge-error`, `bad-answer`, `bank-error` (an error the bank reports for checking, its connection, or nothing it names: nothing is reconciled and `last_good_live_run_at` doesn't move), `no-checking`, `reconcile-failed` (working the bank's answer out failed) and `save-failed` (the batch was refused): both after the bank answered, a failed run is saved, nothing else changed); the dispatcher records `failed@pull@<slot>`
  and `scheduled` throws so Workers Issues sees it. "Not connected yet" is not a failure. No message or code holds free bank text, the address or credentials (a bank error is kept as a short allow-listed code; the one exception is a connection's cleaned name in a login sentence); nothing logs. Trouble on another connection doesn't stop the pull: its accounts are logged as failed, a login it needs is named in the run's note, `job_health.last_error` and the pull's line (a warning on Discord), `needs_relogin` stays off, and no balance is saved from a connection that needs a login. A pull claims its slot first and is not retried.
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
  `scripts/backup-docs.test.ts` fail until both are done. Never `INSERT OR REPLACE` into a restore (the guard triggers), except `settings`, which a migration seeds (`SEEDED_TABLES` in `backup/format.ts`). The four built-in `christmas_buyers` rows are seeded too: their guards refuse a replace, so a restore updates them (`SEEDED_IDS`).
- **Tests:** `test/backup/*` and `test/jobs/backup-job.test.ts` run in workerd with a simulated R2 (`env.BACKUPS`; it keeps no
  storage class, so that is asserted on the `put` call) and a second empty D1 (`env.SCRATCH`) for the restore round trip.
  `scripts/backup-decrypt.test.ts` is the Node side. Try it locally: `docs/ops-runbook.md` ("The same drill on your own computer").
