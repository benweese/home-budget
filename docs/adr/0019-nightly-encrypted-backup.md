# 0019. Nightly backup: read through the binding, encrypt in the Worker, keep by count

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The household's money history lives in one D1 database. A bad migration, a bug, a deleted database or a lost account
would take it. The app needs a copy it can restore from, written without anyone remembering to do it, that doesn't leave
a readable copy of the household's data lying in storage.

## Decision

- **A job body behind the hourly dispatcher.** The backup is the `backup` job, once a day at `backup_hour`, idempotent per
  household day (an object for the day already there means done).
- **The dump is read through the `DB` binding**, in one `batch()` (a single SQL transaction, so one consistent moment): the
  table listing and a `SELECT *` per table, written as plain SQL `INSERT` lines. A Worker can't shell out; D1's export
  needs a separate account API token (a second, stronger secret) and returns a plaintext file; `D1Database.dump()` is
  deprecated and only for alpha databases. A table that isn't in the schema's `TABLES` list stops the job rather than
  being left out, and a test fails first when a migration adds one.
- **Encrypted in the Worker before anything is stored:** AES-256-GCM, a fresh random 96-bit nonce per object, the format
  tag authenticated. The key is a second Worker secret (`BACKUP_KEY`, 32 random bytes in base64). A missing or bad key
  fails the job before the database is read, so no plaintext is ever written. The same `crypto.ts` is used by the
  restore script, so the two can't drift.
- **R2, Standard storage, one bucket per mode** (named in the generated config), objects
  `backups/daily/<day>.hbb` plus a weekly copy of the first backup of each Monday-to-Sunday week.
- **Retention counts copies, not age:** the newest 14 daily and 8 weekly copies. The job deletes only keys that match its
  own two patterns exactly, only after a successful write, and never a copy dated after today. A missed stretch can't
  empty the bucket.
- **A failure is loud:** one plain sentence in the logs (no key, no row), a `failed@backup@<slot>` audit line with the
  error's class and code, and the `scheduled` handler throws after the tick so Workers Issues can alert.
- **The restore is a runbook drill** (`docs/ops-runbook`): download, decrypt on the owner's computer with a script that
  reads the key from the environment only, load into a scratch database after the migrations, compare row counts.

## Consequences

- The restore needs two things only the owner holds: the key (lose it and the backups are unreadable, by design) and a
  scratch database. Key custody is the owner's job and nothing checks it.
- The whole dump is held in memory (and its encrypted copy), so a dump over 24 MiB is refused until the job streams it.
  A household budget is far below that.
- Backups live in the same Cloudflare account as the database. Time Travel is in that account too. The monthly off-site
  copy of an encrypted object is a manual step.
- Adding a table means adding it to `TABLES` and to `scripts/backup-counts.sql`; tests fail until both are done.
- The job's behaviour against real R2 and D1 (the conditional write, a large file load) and the restore drill on a real
  account are not covered by the local tests.
