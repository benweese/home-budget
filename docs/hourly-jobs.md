# Hourly jobs

One Cron Trigger fires every hour (UTC). It runs a small dispatcher that looks at the household's local time and
starts whichever jobs are due. That is one of the five free-plan triggers, and clock changes are handled in one place,
with tests.

The trigger is one cron, `0 * * * *` (UTC), in the generated config for both the demo and production, so a deploy starts
it. The local `wrangler.jsonc` has none (`wrangler dev --test-scheduled` fires it by hand). All three jobs below do real
work when the trigger runs them.

## The jobs

| Job          | When (household local time)                                | What it does              |
| ------------ | ---------------------------------------------------------- | ------------------------- |
| `pull`       | 1 to 4 hours a day, from Settings (default 03, 09, 15, 21) | Pull the bank, reconcile  |
| `job-health` | once a day (default 06)                                    | Check the job-health line |
| `backup`     | once a day (default 04)                                    | Write the nightly backup  |

The defaults put the backup after the first pull (so it holds the newest data) and the health check after both. The admin changes the hours (and the reconcile mode) in the [Settings editor](./settings-page); a change is a new row from today or a later day, so a day already run keeps the hours it ran with.

## The bank pull

`apps/worker/src/pull/` (the run and its saving) and `src/simplefin/client.ts` (the SimpleFIN calls); the rules are core's
`pullReconcile` (`packages/core/src/pull.ts`), which only composes the matcher, the write plan and the roll forward.

1. Open the saved connection (`SETTINGS_KEY`) and ask SimpleFIN for every account from the window's first day through today,
   pending lines included (`GET <access url>/accounts`, protocol v2, 44-day windows). The window starts at the last good
   live run's day, or 14 days back, whichever is earlier, so a missed day or an outage is backfilled.
2. Find each Accounts row's bank account (by its bank id, else the name "Checking" or the last 4 in the name). While the bank is
   reporting any problem, only checking is found by name again, and only by a name that also holds its last 4. Only trouble with checking or its login stops
   the pull: see [when another bank login has trouble](#when-another-bank-login-has-trouble).
3. Leave out the bank lines an undo took back (the admin pressed "Undo the last reconcile" on the run that added them), so they are not
   added again. Then run the household's reconcile on the checking lines: names through the aliases, four matching passes, placement on the
   bank's **posted** day (the bank's "transacted" date is ignored), then the roll forward (an unposted entry moves on behind the
   bank to the next business day up to the roll cap; a Pending entry whose line vanished goes back to Charged and later asks
   "Drop this?").
4. Save, in one batch. **Live:** the entries it adds (Posted and confirmed with the day the bank posted them, or Pending on
   today), the changes to entries it matched (status, the bank's amount, confirmation, day), the roll state, each account's balance
   and the job-health row, an audit line (`system`, under the run's id) for each entry. **Dry-run:** the run, a pull-log line per
   account and the job-health row (last good pull) only.
5. Any failure is saved as a run (OK / Error / Needs login) and thrown, so the job is recorded as failed and Cloudflare's
   error list shows it. Not being connected yet is not a failure: the pull says so and does nothing.
6. After a live pull is saved, the bank's balance is written to each [retirement account](./retirement), [debt](./debts) and
   [529](./college) it matches (`pull/linked.ts`). If that step fails, the pull still counts and its line says the balances weren't updated.

### When another bank login has trouble

One SimpleFIN connection can hold several banks (checking, credit cards, retirement, college savings). A problem the bank
reports on one that isn't checking's doesn't stop the pull: checking is reconciled as usual, that login's checking, savings and trust accounts are marked
failed in the pull log, and no balance is saved from a login that needs signing in to. When it needs a login, the Bank page
says which one under the last run ("Note: Example Card needs a new login in SimpleFIN Bridge. Checking was pulled as usual.")
and the pull's Discord line is a warning. The name is the connection's name from SimpleFIN. A problem that names neither an account
nor a login still stops the pull, because it can't be ruled out as checking's.

### What a pull keeps about every account

Every pull SimpleFIN answers, live or dry run, saves how each account is doing (`bank_accounts`, MR-600): the account's and the
bank's name, the last 4 digits, the last balance and its date, and whether it needs a new login or has stopped updating. It is
saved before checking is judged, so it is there when checking's own trouble stops the pull. It is status only: nothing is added up
from it. If it can't be saved, the pull goes on and its line says "Account status wasn't updated." While an account needs a login
or is stuck, the admin has a "Fix this account" [flag](./flags) (MR-601), which goes by itself once the account updates.
Disconnecting SimpleFIN forgets every account.

### Pull now

The Bank page has a **Pull now** button (admin only; `POST /api/reconcile/pull`, `apps/worker/src/pull/now.ts`). It runs
the same pull as the schedule at the moment of the press, in the mode Settings say: a dry-run pull records the run and each account's
status, and writes no money (the button and the answer both say "dry run"), a live one writes. With the mode off, the button says why it can't
work and the route refuses. The page is read again afterwards, so the new run shows.

- **One at a time.** A press first claims a line in the audit log (`manual_pull`) with a conditional insert, only when no manual
  pull and no scheduled pull (`pull@<slot>`) claimed a line in the last two minutes. A double click, a second admin, or a press as the
  schedule starts is told "a pull started in the last couple of minutes" and nothing runs. A press when SimpleFIN isn't connected is
  refused in words before it claims anything.
- Every outcome is an answer in words with status 200 (done, refused, failed), never bank text. A pull that fails is saved as a
  failed run, like a scheduled one, and shows in the history.
- Known limit: the schedule doesn't look for a manual pull, only the other way round. A live pull started by hand in the same
  few seconds as a scheduled one starts could add the same bank line twice (an added entry is a plain insert). A press just
  after a scheduled pull started, which is the likelier order, is refused.

The balance check ("bank minus record at the posted-through day") is not run: the app builds the record's balances from the bank's
own balance, so the two can't differ yet. A real check needs an independent opening balance (a known limit).

## Settings

All three are optional: a key with no value in force uses its default, and so does a key the Settings editor has **turned off** (a blank row). Like every Setting they are effective-dated.

| Key               | Value                                    | Default          |
| ----------------- | ---------------------------------------- | ---------------- |
| `job_pull_hours`  | JSON list of 1 to 4 different hours 0–23 | `[3, 9, 15, 21]` |
| `job_health_hour` | one hour, 0–23                           | `6`              |
| `backup_hour`     | one hour, 0–23                           | `4`              |

The household time zone is `time_zone`. `reconcile_mode` gates the pulls: `off` runs none, `dry-run` runs them and
records them as dry runs, `live` runs them. The health check and the backup run in every mode. Switching `off` to `live` (or `dry-run`) within six hours after a pull slot fires one catch-up pull at the next hourly tick.

**A bad value never stops the other jobs.** Each key is read on its own: a bad `reconcile_mode` (missing, or not one
of the three) means `off` (no pulls), and a bad hour or hour list uses that key's default. A `config-error` line in the
audit log names the key (never the value), once a day per key. Only a missing or unknown time zone stops the tick, since
nothing can be scheduled without one.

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
- **A slot recorded in the future** (a dev tick at a far-away moment, or a time zone change) is ignored: only slots up to the
  household's current local slot count as "last run".
- **Half-hour zones:** the tick's local hour decides, so a tick at :30 local works the same way.
- **At most four pulls a day:** the schedule is refused with more than four pull hours or a repeated hour.

## Where it lives

- `packages/core/src/job-dispatch.ts`: `dueJobs`, the schedule checks and the Settings readers. Pure, with golden
  tests across New York, Los Angeles, Sydney, Kolkata and Lord Howe clock changes.
- `apps/worker/src/jobs/`: `scheduled` (the Cron entry point, on the Worker's default export), `runDueJobs` (reads
  Settings, runs what is due, records it) and `bodies.ts` (the stubs, and `liveBodies`: the real backup, pull and health check).
- `apps/worker/src/backup/`: the backup itself (names and retention, encryption, the dump, the job).
- **The record is the audit log**, no new table: one system line per run, table `scheduled_job`, record id
  `<job>@<slot>`, details in the line. The newest line per job is what it last ran for. A slot is claimed with a
  conditional insert before its body runs, so two triggers at once run it once. A body that throws is recorded as a
  `failed@<job>@<slot>` line (append-only; the claim line stays) and the rest of the tick still runs. **The real backup
  is the exception: it is claimed after it succeeds** (see below). A stub's claim
  line has action `would-run` (`dry-run` for a dry-run pull) and `stub: true`; a real body's has action `run` and
  `stub: false`.
- **A failure is also reported.** After the whole tick has run, `scheduled` throws one error naming the failed jobs and
  their codes (never a value), so the invocation counts as failed in Cloudflare's error monitoring and an alert can fire.

## The job-health check

Once a day (default 06:00) the `job-health` job looks at the bank data and the backup. It only reads. All is well: one line
("Job health is fine: …"). Anything wrong: it logs one plain sentence per problem and throws, so the run is a
`failed@job-health@<slot>` line in the audit log, the invocation fails (that is the alert: Workers Issues), and the hourly
trigger's error names it. The audit line and that error carry the most serious problem's code; the log line holds every sentence. The codes, most serious first:

| Code                       | Means                                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `needs-relogin`            | The bank connection needs a new login in SimpleFIN Bridge.                                                                                                                                                                                                             |
| `pull-failed`              | The newest pull failed, none has worked since, and the last good one is over 12 hours old (or none ever has: then it is raised at once). The pull's own failure is already an alert; on the default schedule one missed slot (the next may fix it) isn't raised twice. |
| `pull-stale` / `pull-late` | Live mode: no good live pull in over 36 / 26 hours, or checking's own bank day is too old. Dry-run: no good pull in over 26 hours (`pull-late`).                                                                                                                       |
| `backup-failed`            | The newest failed backup try is newer than the last backup that worked.                                                                                                                                                                                                |
| `backup-late`              | The last backup that worked is over 25 hours old (one hour under the pull's 26: the check runs a couple of hours after the nightly backup, so a night that never ran is about 26 hours old by then).                                                                   |
| `backup-missing`           | No backup has ever worked and the hourly jobs (any job's first line in the log) have run for over 26 hours.                                                                                                                                                            |

Moments are read as moments (a time that can't be read counts as a problem). Mode `off` skips the bank checks, never the backup check. A stub's claim line (`would-run`) is not a backup: only a real
run counts. A bad or missing `reconcile_mode` reads as `off` here (its `config-error` line is where that shows). A household that never connected SimpleFIN raises nothing in dry-run; in live mode a missing good pull is
`pull-stale`. The rules are `src/jobs/health.ts` (`healthProblems`, pure); the freshness rules are the same ones the
dashboard's bank-data line uses (`api/job-health.ts`).

## The missed-run check

The job-health check above only sees what the dispatcher recorded, and a bank pull that **never ran** (a missed trigger, a pull cut
off half way, a setting that left no slot due) records nothing. So the hourly tick also looks at the clock (MR-170): from the pull
hours and the last pull that worked, it lists the pull slots that have come and gone with no good pull since, and calls a pull
**overdue** when one is more than **90 minutes** late (the next hourly tick, which catches a late pull up, plus half an hour).
`packages/core/src/pull-overdue.ts` (`pullOverdue`, pure) decides; `apps/worker/src/jobs/overdue.ts` loads the facts.

- **Where it runs: the hourly tick itself**, after the jobs, in `scheduled`. It needs nothing new (no second trigger, which would be one of the five
  free ones, and would die with the same Worker anyway). It runs even when a job failed. A failure of the check itself never
  changes what the tick did.
- **It tells the channel once per missed slot.** The alert is a line in the tick's one Discord message (so a tick that also ran a job still posts once, at the
  worse level). It is remembered by an audit line `pull-overdue@<slot>` (table `scheduled_job`), written only after Discord took the post,
  so hourly ticks stay quiet about the same slot and a post that failed is tried again at the next tick. The next missed slot is a new
  alert and says how many are in a row.
- **Quiet when nothing is expected:** reconcile mode `off`; SimpleFIN not connected; no pull has ever worked. A slot whose pull ran and
  failed is left out: its own tick already reported the failure.
- **No webhook, no post.** Without the `DISCORD_WEBHOOK_URL` secret (or with one that isn't a Discord webhook) nothing is sent and
  nothing is remembered; the check still runs and the health route below still answers.
- **The net for a dead trigger: `GET /api/health?check=pull`.** If the hourly trigger itself stops (removed, or the Worker is gone),
  nothing inside the Worker runs to notice. The same check is on the existing health route, computed from the clock **when it
  is asked**, so it needs no tick: `200 {"status":"ok"}`, or `503 {"status":"pull-overdue","slot":"<newest missed slot>","missed":<count>}`. Plain
  `/api/health` is unchanged (liveness only, no database). A check it doesn't know is a 400. An outside uptime monitor on that
  address alerts you (the route sits behind Cloudflare Access with the rest of the site, so a monitor needs an Access service
  token; do not open the route to the public to make that easier). Nothing outside the Worker is set up by the repository: pointing
  a monitor at it is yours to do.
- **What it can't see:** a pull that works but is wrong (that is the job-health check), a pull that failed (its own tick says so), and a
  trigger outage short enough that the catch-up pull covers it (the data is fresh again, so nothing is overdue). Switching `off` to
  `dry-run` or `live` when the pull hours are more than six hours apart can raise one alert for a slot the dispatcher won't replay.

## The morning brief

The same hourly tick also posts **one daily message** to the Discord channel (`apps/worker/src/jobs/brief.ts`, text in
`src/discord/brief.ts`; what it says is in [The Discord bot](./discord-bot#the-morning-brief)). It is not a job in the
dispatcher's table (no hour in Settings, no `JobKind`): it is a slot of its own, **stateless like the pull slots**.

- **When:** the first tick at or after 07:00 household time and before 12:00, once per local day. A tick before 07:00 does nothing; from 12:00
  on the day is given up.
- **Remembered by an audit line** `daily-brief@<local date>` (table `scheduled_job`, action `alert`), the way the overdue alert's
  `pull-overdue@<slot>` is: written only after Discord took the post. No line = it goes again at the next tick (so a Discord
  outage, or a bank that hasn't reported checking, retries each hour until noon). No migration (the audit log takes any record id) and
  no Setting: it is on whenever `DISCORD_WEBHOOK_URL` is set, and without it the tick does not even read for it.
- **Runs after** the jobs and the tick's own notice, **even when a job failed** (a bad backup shouldn't cost the household its
  morning message). A failure is still thrown, every time, right after the brief: the brief never throws, so it can't swallow
  it, and it only waits for one Discord post (5 seconds at most). It never changes what the tick did.
- **Known limits:** two ticks at the very same moment could both post it (the line is written after, by design, like the overdue
  alert). If the line can't be written after the post, the write is tried once more; if that fails too (the database is down right
  after Discord answered), the next tick that morning posts the brief a second time. And when the brief can't be made (the bank
  hasn't reported yet, a database that won't answer) nothing says so: it is tried again each hour until noon, then that day has none.
- It does not touch `lastRuns`: `daily-brief@…` is not a job's `<job>@<slot>` line. The health check's "first job line" can be any line in the table, as before.

## Also on the tick

- **The monthly recap** (`jobs/recap.ts`): on the 1st, one Discord message about last month, from 08:00 household time,
  given up at noon. The audit line `monthly-recap@<month>` stops a second one ([Monthly recap](./recap#in-discord)).
- **The mortgage set-aside change-over** (`jobs/mortgage-changeover.ts`, MR-181): once the Escrow split is in force, it
  ends the old set-aside recurring items, with a `system` audit line each. Nothing is deleted.

## The day's balances

So the Net worth card has a past, the tick writes down what checking, savings, each debt and each college fund hold (MR-642).

- It records from 22:00 household time, after the day's last bank pull. A later tick the same day rewrites that day's figure.
- The very first time, it records at once, whatever the hour.
- Something with no balance, a debt paid off and anything removed are not written. Retirement keeps its own history.
- A failure here never stops the other jobs or their message. It logs one line with the kind of error, and the next tick tries
  again. A missed day is just a gap.

## The reminders ping

The same tick, after the monthly recap, posts the free-form reminders that came due (`apps/worker/src/jobs/reminders.ts`, the rule is
[MR-474](./money-rules#free-form-reminders)). Like the brief it is not a job in the dispatcher's table and has **no cron of its own**.

- **On only when** the `DISCORD_WEBHOOK_URL` secret is set; with none, nothing is read or sent.
- **When:** at each tick from 07:00 up to, not including, 21:00 household time. It asks for the open reminders whose day is today or earlier
  and that have not been pinged, and posts **one message** listing them (five at most, the rest counted).
- **Once each:** the reminder's own `notified_at` is the memory. It is written only after Discord took the post (tried twice), so a failed
  post is tried again at the next tick and a reminder never pings twice. Changing a reminder's day clears it.
- **Never throws, never logs, never changes what the tick did.**

## The missed debt payment ping

The same tick, after the reminders, posts a debt's payment that has not shown up (`apps/worker/src/jobs/debt-alerts.ts`, the rules are
[MR-620 and MR-624](./money-rules#debt-accounts)). It has **no cron of its own**.

- **On only when** the `DISCORD_WEBHOOK_URL` secret is set.
- **When:** at each tick from 07:00 up to, not including, 21:00 household time, as **one message** for every missed payment nobody has been
  told about.
- **Once each:** the debt remembers the pay day posted (`debt_bank_watch.alerted_due`), written only after Discord took the post, so a
  failed post is tried again at the next tick.
- **Never throws, never logs, never changes what the tick did.**

## The low-balance alert

The same tick also checks, after the brief, whether the forecast dips under the household's cushion (`apps/worker/src/jobs/low-balance.ts`, words in
`src/discord/low-balance.ts`, the rule is [MR-350](./money-rules); what it says is in [The Discord bot](./discord-bot#the-low-balance-alert)).
Like the brief it is not a job in the dispatcher's table (no hour, no `JobKind`, **no cron of its own**: it rides the one hourly trigger) and
is **stateless**.

- **On only when both are there:** the `DISCORD_WEBHOOK_URL` secret and a usable `cushion` Setting (whole cents, 0 or more) to measure against. With no usable cushion there is no alert (outcome `no-cushion`), and then the tick does not read the forecast for it.
- **When:** at each tick from 07:00 up to, not including, 21:00 household time, so it never wakes anyone. Each tick asks core's `lowBalanceWarning` about **today and the next 5 days**.
- **Once per dip:** a post is remembered by an audit line `low-balance@<dip date>@<n>` (table `scheduled_job`, action `alert`; `after` holds the
  balance it was posted with), written only after Discord took the post, like the brief. The same dip day is posted again only when it now ends at
  least **$50.00** lower than the lowest figure already posted for it (`n` counts the posts), and a dip on another day is a new dip. A failed post
  leaves nothing behind and is tried again at the next tick. No migration.
- **Quiet on old numbers:** when the dashboard would show its out-of-date banner, or has nothing to judge yet, nothing is sent (a stale balance
  would raise a false alarm).
- **After the brief, never throws:** a failed job is still thrown right after it, and the alert only waits for one Discord post (5 seconds at most).
- **Known limits:** two ticks at the very same moment could both post a new dip (the line is written after, by design); if the line can't be
  written after the post it is tried once more, and if that fails too the next tick posts the dip again. **That repeats hourly** (07:00 to 21:00 household time) for as long as the dip is inside the 5 days and the database still refuses the line; the alert keeps no count of its failed writes because the only place it could keep one is the same database. Two failed writes in a row mean the database itself is unwell, which the job-health notice is there to catch. The line is numbered after the highest one for that day, never by counting, so a gap in the numbers cannot stop a later write. A dip that clears and comes back the same day is the same dip: it is silent unless it ends at least $50.00 lower than the lowest figure already posted (MR-350). The audit table is read only by the jobs, never by a page or an API route, so the balance held in `after` is not shown to a member. The look-ahead (5 days) and the $50.00 are
  constants, not Settings. A bad stored cushion says nothing (no `config-error` line): there is no alert.
- **See it without sending it:** `npm run discord:low-balance:preview -w @home-budget/worker -- 450000` (a cushion in cents) prints it for the local database; nothing is sent or written.

## Trying it locally

With the local server running, an Admin can run one tick at any moment. The Worker's notes show how to print a ready `curl` with `npm run dev:token -- gomez --curl /api/dev/run-jobs`; send it as a
POST with an `X-Now` header such as `2026-03-08T14:00:00Z`.

`POST /api/dev/run-jobs` runs one tick of the stubs at the `X-Now` moment and answers with what ran. It never runs the
real backup (it never touches the bucket); the `scheduled` entry point does, as the Cron Trigger would. It exists
only where `NOW_OVERRIDE=allowed` (the local config and the tests); anywhere else it is a 404 for everyone, signed in or not (the check comes before the login on purpose, so a deployed-site check can see it; it shows only that the `dev` prefix is special, and every other path still fails closed with a 401). The
`X-Now` moment must be within six hours of the real time (else 400), so a far-future slot can't be planted.

## Known limits

- **A failed backup is tried again.** It runs first and claims its slot only on success (it is safe to run twice: one
  `head` says "done" and its write never replaces an object), so a failure leaves the slot free and each later hourly
  tick in the catch-up window (6 hours after the slot's hour) tries again. Each failed try leaves its own
  `failed@backup@<slot>@<time>` line and fails its invocation, so one bad night can raise up to seven alerts. Two ticks
  at once may both run it; one claim line lands. Past the window the night is lost.
- **The pull claims its slot first and is not retried** (settled: a bank pull is not repeated blindly). A failed slot waits for the next
  one, up to six hours later.
- **A pull is one batch of statements** (entries, audit lines, log lines). D1 counts those toward a Worker's limit on database queries;
  a first live pull that adds hundreds of entries is the heaviest case. Unconfirmed on the free plan: watch the first one.
- **The health check only alerts while the Worker runs.** If the trigger is removed or the Worker is deleted, nothing runs
  to notice: the check can't see its own absence. The outside nets are Cloudflare's own Workers alerting on the trigger and an
  uptime monitor on `GET /api/health?check=pull` (see "The missed-run check").
- **No email or text.** The alert is a failed invocation (Workers Issues, and `failed@job-health@<slot>` in the audit log),
  plus the tick's Discord message when `DISCORD_WEBHOOK_URL` is set.
- The catch-up window counts wall-clock hours, so across a clock change it can be an hour off in either direction.
