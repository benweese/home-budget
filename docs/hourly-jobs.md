# Hourly jobs

One Cron Trigger fires every hour (UTC). It runs a small dispatcher that looks at the household's local time and
starts whichever jobs are due. That is one of the five free-plan triggers, and clock changes are handled in one place,
with tests.

::: warning Built locally, not switched on
The dispatcher and its record are built and tested. The job bodies are stubs that only write down what they would
do: no bank calls, no backup, no network. The Cron Trigger itself is production setup and is not in any config yet
(the local `wrangler.jsonc` stays local only). When it is switched on it is one hourly cron, `0 * * * *`.
:::

## The jobs

| Job          | When (household local time)                                | What it will do               |
| ------------ | ---------------------------------------------------------- | ----------------------------- |
| `pull`       | 1 to 4 hours a day, from Settings (default 03, 09, 15, 21) | Pull the bank, then reconcile |
| `job-health` | once a day (default 06)                                    | Check the job-health line     |
| `backup`     | once a day (default 04)                                    | Write the nightly backup      |

The defaults put the backup after the first pull (so it holds the newest data) and the health check after both.

## Settings

All three are optional: a key with no value in force uses its default. Like every Setting they are effective-dated.

| Key               | Value                                    | Default          |
| ----------------- | ---------------------------------------- | ---------------- |
| `job_pull_hours`  | JSON list of 1 to 4 different hours 0–23 | `[3, 9, 15, 21]` |
| `job_health_hour` | one hour, 0–23                           | `6`              |
| `backup_hour`     | one hour, 0–23                           | `4`              |

The household time zone is `time_zone`. `reconcile_mode` gates the pulls: `off` runs none, `dry-run` runs them and
records them as dry runs, `live` runs them. The health check and the backup run in every mode. A bad value stops the
tick with a plain message (it is not silently ignored), and the next hour tries again.

## How "due" is decided

A **slot** is one scheduled hour on one local day, written `2026-03-08T09` (the scheduled hour, not the hour it ran
in). Each job's slot to run is its most recent slot at or before the household's local date and hour (before its first
hour of the day, yesterday's last). It runs when it is later than the job's last run and no more than six local
hours old. Older missed slots are never replayed: a pull is repeatable, so the newest slot is all a catch-up needs.

- **Spring forward:** a job scheduled in the hour that doesn't exist (02:00 on the change day) runs once, at 03:00.
  If 03:00 is also a slot, that one runs and the 02:00 one is dropped, so a day never holds more runs than its slots.
- **Fall back:** the repeated hour has the same date and hour both times, so it is the same slot: it runs once.
- **A missed hour:** the next tick finds the slot still due and runs it, marked as caught up (inside the six hours).
- **Two ticks in one hour:** the second finds the slot already run.
- **Half-hour zones:** the tick's local hour decides, so a tick at :30 local works the same way.
- **At most four pulls a day:** the schedule is refused with more than four pull hours or a repeated hour.

## Where it lives

- `packages/core/src/job-dispatch.ts`: `dueJobs`, the schedule checks and the Settings readers. Pure, with golden
  tests across New York, Los Angeles, Sydney, Kolkata and Lord Howe clock changes.
- `apps/worker/src/jobs/`: `scheduled` (the Cron entry point, on the Worker's default export), `runDueJobs` (reads
  Settings, runs what is due, records it) and `bodies.ts` (the stubs).
- **The record is the audit log**, no new table: one system line per run, table `scheduled_job`, record id
  `<job>@<slot>`, details in the line. The newest line per job is what it last ran for. A slot is claimed with a
  conditional insert before its body runs, so two triggers at once run it once.

## Trying it locally

With the local server running, an Admin can run one tick at any moment. The Worker's notes show how to print a ready `curl` with `npm run dev:token -- gomez --curl /api/dev/run-jobs`; send it as a
POST with an `X-Now` header such as `2026-03-08T14:00:00Z`.

`POST /api/dev/run-jobs` does what the Cron Trigger does at the `X-Now` moment and answers with what ran. It exists
only where `NOW_OVERRIDE=allowed` (the local config and the tests); anywhere else it is a 404, even for an Admin.

## Known limits

- The bodies are stubs; a failed real run's retry rules are settled when the real bodies land.
- The catch-up window counts wall-clock hours, so across a clock change it can be an hour off in either direction.
- The Settings page doesn't list the three new keys until it reads them; until then they are set as plain Settings rows.
