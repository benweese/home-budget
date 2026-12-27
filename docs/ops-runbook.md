# Operations runbook

What to do to keep the deployed app safe, in plain steps for the person who runs it. Today this covers the nightly
backup. Nothing here goes in a pull request, a commit or an issue with real values in it: `<bucket>`, `<day>` and the
like below are placeholders.

::: warning The restore drill has not been run on a real account
The backup code is built and tested, and the local version of the drill (below) was run once on the fictional
household. The real drill, against a real Cloudflare account, **has not been run**. Until someone runs it and it
passes, treat the backups as unproven. Lines marked **(unconfirmed)** are checked against the documentation or the
command's help, not run on an account.
:::

## The nightly backup, in short

| Question                | Answer                                                                                                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is saved           | Every row of every data table, as one plain SQL text file, compressed (gzip) and then encrypted.                                                                                                                                                                 |
| When                    | Once a day, at `backup_hour` (a Setting, default 04:00 household time), by the hourly job runner ([Hourly jobs](./hourly-jobs)). A failed try is repeated at each hourly tick for up to 6 hours after `backup_hour`.                                             |
| Where                   | An R2 bucket: `home-budget-demo-backups` (demo) or `home-budget-backups` (production). It is bound to the Worker as `BACKUPS`.                                                                                                                                   |
| Names                   | `backups/daily/<day>.hbb`, and a second copy `backups/weekly/<day>.hbb` of the first backup of each Monday-to-Sunday week. `<day>` is `YYYY-MM-DD`.                                                                                                              |
| Kept                    | The newest 14 daily copies and the newest 8 weekly copies (about eight weeks). Counted by copies, so a stretch of missed nights never empties the bucket.                                                                                                        |
| Deleted                 | Only objects whose names match the two patterns above, beyond those counts, and only after the new backup was written. Anything else in the bucket is never touched.                                                                                             |
| Encrypted with          | AES-256-GCM, a fresh random nonce for every object, using the secret `BACKUP_KEY` (32 random bytes in base64). A wrong key or a changed byte makes it fail to open. The backup's day is part of what is checked, so a file can't be passed off as another day's. |
| Storage class           | Standard (no minimum storage period, nothing extra to read it back).                                                                                                                                                                                             |
| Already there for today | Skipped: running it twice in a day changes nothing.                                                                                                                                                                                                              |
| If the key is missing   | The job fails with a plain message and writes nothing. It never writes an unencrypted copy.                                                                                                                                                                      |
| Size limit              | A dump over 24 MiB (as text, before compression) is refused (the Worker holds it in memory). See [how big it gets](#how-big-it-gets).                                                                                                                            |

The file holds the **data tables only**. The tables themselves come from the migrations, so a restore is "make an empty
database with the migrations, then load the file".

### How the dump is made

A Worker can't run a command line tool, and D1's own export (`wrangler d1 export`, or the REST export the Cloudflare
Workflows backup example uses) needs a separate account API token and hands back a plaintext file. `D1Database.dump()`
is marked deprecated in the Workers types and only works for the old alpha databases. So the job reads the tables through
its own `DB` binding: the list of tables and one `SELECT *` per table in a **single `batch()`**. D1 documents a batch
as one SQL transaction, so every table is read from the same moment. A table in the database that the backup's list
doesn't name stops the backup with a message instead of being silently left out.

The text is then compressed (gzip) and encrypted, in that order (encrypted bytes can't be compressed). Compression
shows a little about the data to someone who holds the object (its size); the object's size already did.

Nothing in the logs holds a key or a row: the job logs one plain sentence on a problem, and the audit log keeps only the
error's class and a short code. A good night's line in the audit log gives counts and sizes only: tables, rows, bytes
of dump and bytes stored.

### How big it gets

- **Unmeasured:** a real household's size. Nobody has run this against real data. Read it off the first real night's line
  in the audit log (`bytes of dump`, `bytes stored`) and write it here.
- **It only grows.** `audit_log` and `pull_log` are append-only and are never trimmed, so the dump grows every day. At
  24 MiB the job fails with `too_large` (see below) until the job streams the dump; that is a code change.

### D1 Time Travel is a second layer, not a replacement

D1 keeps its own point-in-time history for 30 days on the Workers Paid plan (7 on Free). It is in the same account as the
database, so it doesn't protect against losing the account. The encrypted copies are the ones you can take out of
Cloudflare (see [the monthly copy](#the-monthly-off-site-copy)).

## Setting it up (once)

The commands are in [Deploying](./deploy): create the bucket (step 3), set the key (step 5), then deploy (step 9). In
short:

1. Create the bucket, Standard storage: `npx wrangler r2 bucket create <bucket> --storage-class Standard`.
2. Make the key: `openssl rand -base64 32`. It prints 44 characters ending in `=`. **Put it in your password
   manager now**, before the next step (see [key custody](#key-custody)).
3. Give it to the Worker **before the first deploy**: `npx wrangler secret put BACKUP_KEY -c wrangler.generated.jsonc`
   (for the real app, `-c wrangler.prod.generated.jsonc`: see [the Worker's secrets](./deploy#the-worker-s-secrets)),
   and paste it when asked. Whether `wrangler secret put` works for a Worker that hasn't been deployed yet is
   **unconfirmed** (the documentation search found nothing either way). If it refuses, deploy first and run the same
   command straight away.
4. Deploy. The generated config carries the hourly Cron Trigger, so the first deploy starts it.
5. Check on the next night (or the day after, at `backup_hour`): the bucket holds `backups/daily/<day>.hbb`.

::: warning A first tick without the key fails
The backup is due once a day, from `backup_hour` (04:00 household time) until 6 hours after. A tick in that window
without a key fails and writes nothing. It does **not** use the day up: the next hourly ticks try again, so setting the
key within those hours still gives that night's backup. Past the window the night is lost (the next night is
unaffected). A failed night looks like this: a failed invocation in the Worker's **Issues** with the text `Scheduled job
failed: backup (BackupError: key_missing)`, a `failed@backup@...` line in the audit log (see
[When a backup fails](#when-a-backup-fails)), and no new file in the bucket.
:::

## Key custody

- **Lose the key and every backup is unreadable.** There is no recovery and no copy of the key anywhere in the app,
  the repository or Cloudflare (a Worker secret can be replaced but not read back).
- Where the key is kept is the owner's call. It must not be in the repository, an issue, a pull request, a chat or the
  same place as the off-site copies. Keep it in at least two places that fail independently (for example a password
  manager and a printed copy in a safe place), so the key and a backup can be brought together on the day you need
  them.
- **Changing the key:** a new `BACKUP_KEY` applies to the next backup only. Older objects stay under the key that
  wrote them, so **keep every old key until the last object written under it has aged out** (up to eight weeks, the
  weekly copies). The decrypt script takes one key per run.
- A leaked key doesn't expose past data unless someone also gets the objects (they are in your Cloudflare account),
  but treat it as exposed: make a new key, set it, and keep the old one until its backups age out.

## The restore drill

Do this once after the first deploy, then after any change to the backup code, and about twice a year. It proves
three things: you can find a backup, you hold a key that opens it, and what comes out is a complete household.

It only ever **reads** the backup and writes to a **scratch database that you create for the drill**. Never run the
load step against the live database.

You need: the repository on your computer with `npm ci` done, Node 24, a bash or zsh shell, `npx wrangler login`
done, and the key from your custody place.

Make a folder outside the repository for the files (they hold your household's data): `mkdir -p ~/restore-drill`.

1. **Find a backup.** In the Cloudflare dashboard, open R2 object storage, the backup bucket, and its objects
   (**unconfirmed**: the exact tabs). ✅ You should see `backups/daily/` with up to 14 files and `backups/weekly/` with up
   to 8, the newest daily dated today or yesterday. Pick one `<day>`.

2. **Download it** (from the `apps/worker` folder; use your own bucket name):

   ```sh
   npx wrangler r2 object get <bucket>/backups/daily/<day>.hbb --remote --file ~/restore-drill/<day>.hbb
   ```

   ✅ You should see `Download complete.` and a file of some kilobytes. (**unconfirmed** on a real account; the
   command and its `--remote` and `--file` options are from `wrangler r2 object get --help`.)

3. **Decrypt it on your computer.** The key is read from an environment variable, never from the command line. The first
   line waits for you to paste the key and press Enter (nothing is shown):

   ```sh
   read -rs BACKUP_KEY && export BACKUP_KEY
   npm run backup:decrypt -w @home-budget/worker -- ~/restore-drill/<day>.hbb ~/restore-drill/restore.sql
   unset BACKUP_KEY
   ```

   ✅ You should see `Decrypted ... (readable by you only)`, the backup day, "Migrations in force then", and a list of
   every table with its row count, ending in a total. **Check the printed day**: the line reads `Backup day <day> ... It
matches the date in the file name (expected day <day>)`, with the day you picked in step 1. **Write the row list
   down**: step 7 compares against it. ❌ If you see "the key is wrong, or the file is damaged", you used the wrong key or
   the file was changed: nothing was written. ❌ "The file name says X but this genuine backup is for Y" means the file was
   renamed or is another day's: nothing was written; go back to step 2. ❌ "The rows in the file don't match its header" means
   the file is incomplete: nothing was written. If the file name has no date, the script says nothing checked the day:
   compare the printed day with the one you meant.

4. **Make a scratch database** and write its config (use your own team name; the audience tag isn't needed for this):

   ```sh
   npx wrangler d1 create home-budget-restore-drill
   D1_DATABASE_ID=<the id it printed> TEAM_DOMAIN=https://<team>.cloudflareaccess.com POLICY_AUD=pending \
     npm run config:generate -w @home-budget/worker -- --mode demo --out restore-drill.generated.jsonc
   ```

   ✅ The first prints a database id; the second says `Wrote restore-drill.generated.jsonc`. If it offers to add the
   binding to a config file, answer no.

5. **Create the empty tables** in the scratch database (it asks you to confirm), from `apps/worker`:

   ```sh
   npx wrangler d1 migrations apply DB --remote -c restore-drill.generated.jsonc
   ```

   ✅ You should see the migrations listed with a tick, as many as "Migrations in force then" in step 3 (**unconfirmed**:
   if the app has gained a migration since that backup, there is one more, and that is fine).

6. **Load the backup:**

   ```sh
   npx wrangler d1 execute DB --remote -c restore-drill.generated.jsonc --file ~/restore-drill/restore.sql
   ```

   ✅ It finishes without an error. (**unconfirmed**: how a real D1 database takes a file this size, and the file's
   `--` comment lines and its first `PRAGMA defer_foreign_keys` line. If it refuses the PRAGMA line, delete that one line
   from `restore.sql`: the rows are written parents first, so it isn't needed. If it stops partway, delete the scratch
   database (step 8) and start again at step 4: a half-loaded database is not a result.)

7. **Compare the row counts.** The file `apps/worker/scripts/backup-counts.sql` has one count per table:

   ```sh
   npx wrangler d1 execute DB --remote -c restore-drill.generated.jsonc --file scripts/backup-counts.sql
   ```

   ✅ Every table's `row_count` equals the number you wrote down in step 3 (**unconfirmed**: that a real D1
   prints every statement's result for a file; if it doesn't, run each count with `--command "SELECT count(*) FROM <table>"`).
   ❌ Any difference means the drill failed: don't delete anything yet and tell the person who maintains the backup.

8. **Clean up.** The scratch database and the decrypted file hold your household's data:

   ```sh
   npx wrangler d1 delete home-budget-restore-drill
   rm ~/restore-drill/restore.sql ~/restore-drill/<day>.hbb
   cd apps/worker
   rm restore-drill.generated.jsonc
   ```

   The last two lines run in the `apps/worker` folder (from the repository root, that is `cd apps/worker`): that is where
   step 4 wrote the config file, which holds the scratch database's id. It is gitignored, but delete it anyway.
   ✅ The database is gone from `npx wrangler d1 list`, and no file named `restore.sql` or
   `restore-drill.generated.jsonc` is left anywhere.

9. **Write down** the date, which backup you used and that it passed. A drill that nobody wrote down didn't happen.

### The same drill on your own computer (checked)

Steps 2 to 7 also work against the local simulation, with no Cloudflare account. This is how the drill was checked, on the
fictional household (every table matched). From `apps/worker`, with `BACKUP_KEY` in a git-ignored `.dev.vars` file:

1. Reset the local database (it has the fictional household):

   ```sh
   npm run db:reset:local -w @home-budget/worker
   ```

2. Start the local server in a second terminal, leave it running, and ask it to run the hourly job for 2026-12-03 at
   14:00 UTC (the backup is due then):

   ```sh
   npx wrangler dev --test-scheduled
   curl "http://localhost:8787/cdn-cgi/handler/scheduled?time=1796306400000"
   ```

3. Download the backup it wrote, then decrypt it as in step 3 above:

   ```sh
   npx wrangler r2 object get home-budget-backups-local/backups/daily/2026-12-03.hbb --local --file ~/restore-drill/2026-12-03.hbb
   ```

4. Load it into a second, empty local database: the same `migrations apply` and `execute --file` commands as steps 5 and 6,
   with `--local` in place of `--remote`, `--persist-to <a new folder>` on both, and no `-c` option. Then run step 7's
   count file the same way.

## The monthly off-site copy

Everything above lives in one Cloudflare account. If the account were lost, locked or taken over, the database and its
backups would go together. So once a month, on the 1st:

1. Download the newest daily backup as in drill step 2 (the file stays encrypted: don't decrypt it).
2. Store it somewhere that isn't Cloudflare (an external disk, or another cloud storage account), **not in the same
   place as the key**. Keep at least the last three months.
3. While you are there, look at the bucket: ✅ the newest daily file is dated today or yesterday. A bucket that stopped
   filling because the trigger stopped is a failure no alert reports (an alert needs something to fail).

## Alerts

Both are set by hand in the Cloudflare dashboard, once, by the account owner.

- **Billing alert at $1.** Manage Account, Billing, Billable Usage, **Set Budget Alert**, enter `1`, Create (or
  Notifications, Add, Budget Alert). It emails when the projected spend for the month reaches the amount; it is checked
  daily, fires once per billing cycle, counts usage-based products only (not the Workers Paid plan fee) and does not stop
  anything. Cloudflare may already have created a default alert at a higher amount: that doesn't replace this one. This
  path is from the Cloudflare changelog and billing documentation.
- **Worker errors.** The generated config turns on Workers **Issues** (`observability.issues.enabled`), which records a
  failed invocation, an uncaught exception, a 5xx answer or an error-level log. A failed backup does all of those: the job
  logs one plain sentence and the hourly trigger then fails. In the dashboard: Workers & Pages, the Worker, Issues,
  **Automations**, Add automation, an occurrence threshold of `1`, a destination, turn on Enabled, Create. ✅ The first
  failure of each kind then notifies you. Which destinations Cloudflare offers (the documentation names a webhook, a
  chat service, an incident tool or a coding agent) and whether plain email is one is **unconfirmed**; pick one that
  reaches you. Issues is in open beta and free during it.

## Discord alerts (optional)

The Worker can post short notices to a Discord channel of yours, through a **channel webhook** (a web address that only
posts into that one channel; ADR 0024). Cloudflare's own Issues alert above stays as the backup: it needs nothing from
Discord. Nothing is sent until you set the secret, and the app, the demo and the tests never send anything.

**What you will see** (in the channel, from "Budget Bob", with a mark in front: ✅ fine, ℹ️ news, ⚠️ a setting fell back,
🚨 failed):

- After an hourly tick that really ran something, ONE message with a line per job: the bank pull (counts: matched, added,
  changed, pending; nothing at all while SimpleFIN isn't connected yet), the daily job-health check ("fine", or what is late
  or failed), and the nightly backup (how many tables and rows, and how many bytes). A late job says "(caught up)". A tick
  with nothing due says nothing. With the default hours that is about six messages a day (03, 04, 06, 09, 15, 21), at most
  one per tick; a backup that keeps failing is retried each hour for a few hours and says so each time.
- A bank pull that never ran: "The bank pull is overdue: the 09:00 pull on 2026-03-08 hasn't worked." (more than 90 minutes late, once for each
  missed pull, with "N pulls in a row" when several went by; it rides in the tick's message when one is sent anyway). If the hourly
  trigger itself has stopped, nothing in the Worker can say so: point an uptime monitor at `GET /api/health?check=pull` (it answers 503
  while a pull is overdue; the route is behind Cloudflare Access like the rest, so the monitor needs an Access service token). See `docs/hourly-jobs.md`.
- **A morning brief**, once a day from 07:00 household time (see [The morning brief](./discord-bot#the-morning-brief)): the
  balance, anything due in the next three days, and the envelopes and funds that need a look. Unlike the lines above it holds
  **real amounts** (your call, for a private server) and has no mark in front. It uses this same webhook: nothing more to set up,
  and removing the secret turns it off too.
- **A low-balance alert**, when the forecast ends a day under your cushion within 5 days (see
  [The low-balance alert](./discord-bot#the-low-balance-alert)): the day, the lowest balance and the bills behind it (a private bill by amount only), once for each dip.
  Like the brief it holds real amounts and uses this same webhook.
- A Setting whose value the app can't read (the key only, never the value), once a day.
- A tick that broke before it could run anything: "The hourly tick itself failed (Error), so no job ran this hour."
- A crashed request: "A request crashed: GET /api/entries/:id/note (Error)" (the route pattern, never the real address), at most once every ten minutes per server instance.

**What is never sent (in the notices above; the morning brief and the low-balance alert are the messages that carry amounts):** an amount, a name, a note, bank text, an id, a token, a key or the webhook itself. Only job names,
codes and counts (a backup line has table, row and byte counts), and the app's own plain sentences ("The last backup is over 25 hours old."). The message also cannot
mention anyone (`@everyone` is just text). This is on purpose: Discord is a third party, and the plan keeps personal data out
of logs and chats. There is no household chat through it: the plan has no messaging feature (Signal or iMessage), and
the "Text" button stays a link that opens your own Messages app.

**Set it up (once, about five minutes).** Discord's menu names are from its help pages and may differ a little on your screen.

1. In Discord, make a channel just for this (for example `#budget-bob`), and keep it private to you (and whoever should see it).
2. Edit the channel (the gear next to its name), **Integrations**, **Webhooks**, **New Webhook**. Name it "Budget Bob" and
   check the channel it posts to, then **Copy Webhook URL**. It looks like `https://discord.com/api/webhooks/<number>/<long token>`.
   Anyone who has it can post to the channel: treat it like a password, keep it out of the repository, chats and tickets.
3. Check it from your computer, in the repository. The first line reads it without showing it; the test posts one message:

   ```sh
   read -rs DISCORD_WEBHOOK_URL && export DISCORD_WEBHOOK_URL
   npm run discord:test -w @home-budget/worker
   ```

   ✅ It prints "Sent." and the channel shows "Test message from Budget Bob". Then `unset DISCORD_WEBHOOK_URL`.

4. Give it to the Worker, in `apps/worker`. The command asks you to paste the value and shows nothing as you do. **The
   real app's config is `wrangler.prod.generated.jsonc`; `wrangler.generated.jsonc` is the demo's.** Put the secret on the
   real app (the demo is public files only and has no code to post anything, so it needs none):

   ```sh
   npx wrangler secret put DISCORD_WEBHOOK_URL -c wrangler.prod.generated.jsonc
   ```

5. Check. `npx wrangler secret list -c wrangler.prod.generated.jsonc` names `DISCORD_WEBHOOK_URL`. ✅ At the next hourly tick that
   runs a job (the job-health check at 06:00 household time is the first fixed one), the channel gets its message.

**If it stops.** A deleted webhook, a wrong token or a Discord outage makes the post fail quietly: the job itself is not
affected, and nothing retries. If the channel goes silent while the dashboard's job-health line is fine, make a new webhook
and repeat steps 3 to 4. To turn it off: `npx wrangler secret delete DISCORD_WEBHOOK_URL -c wrangler.prod.generated.jsonc`, and
delete the webhook in Discord. The secret is not in the nightly backup and is not needed to restore one.

**Running it locally.** Put a throwaway webhook of your own in `apps/worker/.dev.vars` (git-ignored) as
`DISCORD_WEBHOOK_URL=<value>` only if you want to see a local `wrangler dev` tick post. The tests use made-up addresses and
a fake network.

**Ask Bob from Discord.** The same server can run slash commands (`/bob`, `/help`) through a bot; setup, the Cloudflare Access
bypass it needs and troubleshooting are in [The Discord bot](./discord-bot) (ADR 0026). It is separate from these alerts.

## When a backup fails

A failed night shows up as an Issue (above) and as a line in the audit log.

1. To read the last few failures, from `apps/worker`. This is a **read-only** `SELECT` against the **live** database
   (`--remote` means the real one): it changes nothing, so keep it exactly as written and don't swap in another statement:

   ```sh
   npx wrangler d1 execute DB --remote -c wrangler.prod.generated.jsonc \
     --command "SELECT record_id, at, after FROM audit_log WHERE table_name = 'scheduled_job' AND record_id LIKE 'failed@%' ORDER BY id DESC LIMIT 5"
   ```

2. The `after` column holds the job and one code. The fix for each:

| Code                 | What it means                                                     | What to do                                                                                              |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `key_missing`        | The `BACKUP_KEY` secret isn't set on this Worker.                 | Set it (setup step 3). If it was lost, make a new one: old backups stay readable only with the old key. |
| `key_invalid`        | The secret isn't 32 random bytes in base64 (or is a placeholder). | Make a new one with `openssl rand -base64 32` and set it again.                                         |
| `bucket_missing`     | No bucket is connected to the Worker.                             | The bucket wasn't created before the deploy, or the config is old: create it and deploy again.          |
| `table_list_changed` | A new table exists that the backup's list doesn't name.           | A code change is needed (`TABLES` in `src/db/schema.ts`). Until it ships, the nightly backup stops.     |
| `too_large`          | The dump is over 24 MiB.                                          | A code change is needed (stream the dump). Take a manual copy in the meantime (`wrangler d1 export`).   |
| `unsupported_value`  | A value of a kind the file format can't write (never seen).       | A code change is needed.                                                                                |
| another error name   | R2 or D1 refused something (a permission, a quota, an outage).    | Check the Cloudflare status page and the Worker's logs; the next night tries again.                     |

**A failed backup is tried again at each hourly tick**, until 6 hours after `backup_hour`: the hourly runner leaves the
day unclaimed until the backup has succeeded, so fixing the cause inside that window still saves the night (the backup
is safe to run twice: it checks for today's object first and never overwrites one). Every failed try is its own failed
invocation (so up to seven Issues for one bad night) and its own `failed@backup@<slot>@<time>` line. Past the window the
night is lost; the next night's backup runs as usual. If you can't wait, take a manual export:
`npx wrangler d1 export <database> --remote --output=<file>` — that file is **plaintext**: keep it as carefully as the
household's data and delete it after.

## What is checked, and what isn't

- **Checked by tests:** the encryption (round trip, wrong key, every single byte changed, a short or cut-off file, a
  fresh nonce each time); the compression (a gzip bomb is refused at the size cap) and the day being part of what is
  authenticated (an edited day fails; a renamed or swapped file is named by the script); a failed backup being tried
  again the next hour and the day claimed only once it worked (the other jobs claim first, as before); the names and the retention rules (14 and 8, only its own names, never a stray file, never a
  future-dated one); the whole job against a simulated bucket (one object per day, idempotent, weekly copy, nothing
  written with a missing or bad key, nothing deleted after a failed write, no key or row in the logs); the dump loading
  into a second empty database with identical rows; the decrypt script's refusals; this page's bucket names and the
  counts file against the code.
- **Checked locally, once:** the drill above against the local simulation.
- **Not checked:** anything against a real Cloudflare account (R2 write and conditional write, the real D1 file load, the
  Issues automation, the billing alert) or a real Discord channel (the webhook post is tested against a fake network), and a
  real household's size.

## Known gaps

- **Nothing tells you if the backup silently doesn't run because the hourly trigger stopped.** The Issues alert needs
  something to fail. The daily [job-health check](./hourly-jobs#the-job-health-check) raises a late or missing backup, but
  it runs on the same trigger: if that is removed or the Worker is deleted, nothing is sent. What notices is an uptime
  monitor on `GET /api/health?check=pull` (once a pull is overdue) and **the monthly check** (look at the bucket for a file
  dated today or yesterday, above).
- The restore drill has not been run on a real account; the billing and Issues alerts are set by hand and checked by
  nothing here; the monthly off-site copy is manual.
- `audit_log` and `pull_log` grow without limit, and so does the dump (see [how big it gets](#how-big-it-gets)).
