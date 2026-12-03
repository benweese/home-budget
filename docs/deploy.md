# Deploying

How to put the demo on Cloudflare. A person runs these commands on their own computer; nothing deploys from CI yet,
and nothing here should be pasted into a pull request, a commit or an issue with real values in it.

::: warning The generated file is never committed
`apps/worker/wrangler.generated.jsonc` holds one deployment's own ids. It is gitignored (`*.generated.jsonc`), and
the generator refuses to overwrite a file it didn't write, so it can never replace `wrangler.jsonc`.
:::

## Two kinds of config

- **`apps/worker/wrangler.jsonc`** is for local development and the tests only: a stub login (`AUTH_MODE=stub`), the
  `X-Now` clock override (`NOW_OVERRIDE=allowed`) and a placeholder database. It stays free of account ids and
  secrets, and it is never used to deploy.
- **`apps/worker/wrangler.generated.jsonc`** is for a deployment. `npm run config:generate` writes it from three
  settings. It sets two variables, `TEAM_DOMAIN` and `POLICY_AUD`, and never `AUTH_MODE` or `NOW_OVERRIDE`, so every
  login is verified against Cloudflare Access and the dev routes and the clock override stay off. Tests keep that true.
  It also binds the nightly backup's R2 bucket as `BACKUPS`, turns on Workers Issues (error alerts) and sets one hourly
  Cron Trigger (`0 * * * *`, UTC) in both modes. The demo gets it too: it is the one place the backup and the restore drill
  run on a real bucket and database before production. It holds no
  secret: the backup's encryption key, `BACKUP_KEY`, is a Worker secret you set with `wrangler secret put` (step 5).

| Setting          | What it is                                                      | The generator refuses when                                                       |
| ---------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `D1_DATABASE_ID` | The database's id, from `wrangler d1 create`                    | missing or empty; not a lowercase UUID                                           |
| `TEAM_DOMAIN`    | `https://<team>.cloudflareaccess.com`                           | missing or empty; any other shape (path, trailing slash, port, capitals, `http`) |
| `POLICY_AUD`     | The Access application's audience tag (64 lowercase hex digits) | missing or empty; not 64 hex digits; `pending` anywhere but demo mode            |
| `--mode`         | `demo` or `production`                                          | missing or anything else                                                         |
| the output file  | `wrangler.generated.jsonc` next to `wrangler.jsonc`             | it exists and its first line isn't the marker the generator writes               |

A refusal prints a plain message, exits with an error and writes nothing; so does a file problem (the output is a
folder or a symbolic link, its folder is missing or read-only). The file is written readable by its owner only.
`--out <name>.generated.jsonc` exists for the tests: wrangler reads `main`, the assets and the migrations relative to
the config file, so a deploy config belongs in `apps/worker`, where the default puts it.

| Mode         | Worker name        | `workers.dev` address   | Preview URLs | Backup bucket (`BACKUPS`)  |
| ------------ | ------------------ | ----------------------- | ------------ | -------------------------- |
| `demo`       | `home-budget-demo` | on (Access protects it) | off          | `home-budget-demo-backups` |
| `production` | `home-budget`      | off                     | off          | `home-budget-backups`      |

The two names differ, so deploying one can never overwrite the other (and each mode has its own backup bucket). Both
modes turn Workers observability on (with Issues) and leave source maps out of the Worker upload.

Production mode has `workers_dev` off and no routes, so a production Worker is unreachable until a production
runbook (its routes and Access application) exists. Use `demo` for now.

## Before you start

- A Cloudflare account with Zero Trust turned on. The first time you open Zero Trust the dashboard asks for a team
  name: that is `<team>` below (your team domain is `https://<team>.cloudflareaccess.com`). Step 4 needs it, and it
  must exist before step 10.
- Node 24 (`node -v`) and the repository's packages: `npm ci` at the repository root.
- A bash or zsh shell. `NAME=value command` sets a variable for one command there. (PowerShell and cmd.exe don't
  read that form: use WSL or Git Bash.)

## Deploy the demo

The demo database holds only the fictional Addams household. Use `<team>`, `<database_id>` and `<aud tag>` below as
the placeholders they are: type your own values on your own computer.

1. Sign in to Cloudflare in the browser:

   ```sh
   npx wrangler login
   ```

2. Create the demo database, from the repository root. Note the `database_id` it prints. If it offers to add the
   binding to a config file, answer no: the generated config is the only one a deployment uses.

   ```sh
   npx wrangler d1 create home-budget-demo
   ```

3. Create the bucket the nightly backup writes to (R2 may need switching on for the account first, in the dashboard's
   R2 object storage page; **unconfirmed**). Use the name for the mode you deploy, from the table above, and Standard storage. The
   deploy in step 9 fails if the bucket isn't there:

   ```sh
   npx wrangler r2 bucket create home-budget-demo-backups --storage-class Standard
   ```

   If it offers to add the binding to a config file, answer no.

4. Generate the config. The audience tag doesn't exist yet, so use `pending` (allowed in demo mode only; until it
   is replaced, the Worker rejects every login):

   ```sh
   D1_DATABASE_ID=<database_id> TEAM_DOMAIN=https://<team>.cloudflareaccess.com POLICY_AUD=pending \
     npm run config:generate -w @home-budget/worker -- --mode demo
   ```

5. Set the backup's encryption key, **before the first deploy**. Make 32 random bytes in base64, **put the result in
   your password manager before you go on** (lose it and every backup is unreadable; see the
   [runbook](./ops-runbook#key-custody)), then give it to the Worker and paste it when asked. Don't type it into the
   command line, a file in the repository or a chat:

   ```sh
   openssl rand -base64 32
   npx wrangler secret put BACKUP_KEY -c wrangler.generated.jsonc
   ```

   Why before the deploy: the generated config carries the hourly Cron Trigger, so the first deploy starts it, and a tick
   in the backup's window (04:00 to 10:00 household time) without a key fails. Whether `wrangler secret put` works for a
   Worker that doesn't exist yet is **unconfirmed** (a documentation search found nothing either way). If it refuses or
   asks to create the Worker, you have two choices: let it, or skip this step, deploy (step 9) and run the same
   `secret put` straight away. A miss costs at most one night, and only if the key is set more than 6 hours after
   the backup hour: a failed tick leaves the day free, and the next hourly ticks try again. A failed night shows up as
   a failed invocation in the Worker's Issues (`Scheduled job failed: backup (BackupError: key_missing)`), a
   `failed@backup@...` line in the audit log and no new file in the bucket. Until the key is set the backup writes
   nothing: it never writes an unencrypted copy. The [runbook](./ops-runbook#setting-it-up-once) has the rest (the
   restore drill, alerts, the monthly off-site copy).

6. Build the app for the API, from the repository root. The default build runs on in-memory mock data and talks to
   no server, so it would look fine and prove nothing. Then go to the Worker folder for the rest:

   ```sh
   VITE_DATA_SOURCE=api npm run app:build
   cd apps/worker
   ```

   The build also writes source maps (`dist/*.map`). They are served as public static files like the rest of
   `dist`; the source is public anyway. "Source maps left out" in the modes section covers only the Worker's own
   upload.

7. Create the tables (it asks you to confirm):

   ```sh
   npx wrangler d1 migrations apply DB --remote -c wrangler.generated.jsonc
   ```

8. Load the fictional household:

   ```sh
   node scripts/write-seed-sql.mjs && npx wrangler d1 execute DB --remote --file=.wrangler/seed.sql -c wrangler.generated.jsonc
   ```

9. Deploy:

   ```sh
   npx wrangler deploy -c wrangler.generated.jsonc
   ```

   Until step 11 is done nobody can sign in: the Worker answers 401 everywhere except `/api/health`.
   Until step 10 the app's static files (no household data) are public on the Worker's own address; the API
   already answers 401 without a valid Access token.

10. Protect the Worker behind Access, in the Cloudflare dashboard: Workers & Pages, open the Worker, the Access tab,
    Protect this Worker behind Access. Set who may sign in in the policy it creates.

11. Copy the application's audience tag: Zero Trust, Access controls, Applications, the new application, Edit,
    Additional settings. Generate again with the real tag and deploy again (you are still in `apps/worker`;
    `npm run -w` works from any folder):

    ```sh
    D1_DATABASE_ID=<database_id> TEAM_DOMAIN=https://<team>.cloudflareaccess.com POLICY_AUD=<aud tag> \
      npm run config:generate -w @home-budget/worker -- --mode demo
    npx wrangler deploy -c wrangler.generated.jsonc
    ```

12. Link each person to their Access login. The Worker matches the token's `sub` claim to the person's
    `access_subject`; a login that matches nobody is a 403. First sign in to the Worker's address once, so Access
    sets its cookie. Then read your own `sub` from the `CF_Authorization` cookie (browser dev tools, Application or
    Storage, Cookies).

    **That cookie is a live credential:** anyone holding it can act as you until it expires. Keep it off the command
    line (shell history and process lists show those), out of chats, tickets and online decoders. The first
    command waits for you to paste the cookie value and press Enter (nothing is shown); then the token is decoded on
    your computer and forgotten:

    ```sh
    read -rs T
    echo
    T="$T" node -e "console.log(JSON.parse(Buffer.from(process.env.T.split('.')[1], 'base64url')).sub)"
    unset T
    ```

    Then, still in `apps/worker`, once per person (`<id>` is the person's id in the `people` table):

    ```sh
    npx wrangler d1 execute DB --remote -c wrangler.generated.jsonc \
      --command "UPDATE people SET access_subject = '<sub>' WHERE id = '<id>'"
    ```

    The seed pre-fills placeholder subjects (`dev-<id>`) that Access never issues; this step replaces them.

13. Check it works. Open the Worker's address in a private window. ✅ Access asks you to sign in first, then the
    dashboard shows the household. ✅ In the browser's network tab the page's requests go to `/api/...` (a mock
    build makes none). ✅ A signed-in person who isn't linked yet gets a 403 from `/api/me`, not a dashboard.

Deploying again later: step 4 (only if a setting changed), the build in step 6, then step 9. The bucket (step 3) and
the key (step 5) are one-time.

## What is checked, and what isn't

- **Checked by tests:** every refusal above; neither `AUTH_MODE` nor `NOW_OVERRIDE` can appear in a generated file;
  the fixed parts (assets, migrations folder, compatibility date and flags, the `DB` and `BACKUPS` bindings) match
  `wrangler.jsonc`; the Cron Trigger is in both modes' generated files and not in `wrangler.jsonc`; no secret is in a
  generated file;
  and a Worker with only the generated variables answers `/api/dev/*` with 404 and refuses an `X-Now` header.
- **Not checked:** the Access policy itself (who may sign in, MFA) lives in Cloudflare, and the commands above were
  checked against `wrangler --help`, not run against an account in this repository's tests. The backup bucket and key
  steps (3 and 5) are the same: the bucket and secret commands come from `wrangler --help`, that a secret can be set
  before a Worker's first deploy is unconfirmed, that the hourly trigger fires on a real account has not been seen, and
  the restore drill that proves a backup can be read back has not been run on a real account
  ([runbook](./ops-runbook)).
