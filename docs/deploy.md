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

| Setting          | What it is                                                      | The generator refuses when                                                       |
| ---------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `D1_DATABASE_ID` | The database's id, from `wrangler d1 create`                    | missing or empty; not a lowercase UUID                                           |
| `TEAM_DOMAIN`    | `https://<team>.cloudflareaccess.com`                           | missing or empty; any other shape (path, trailing slash, port, capitals, `http`) |
| `POLICY_AUD`     | The Access application's audience tag (64 lowercase hex digits) | missing or empty; not 64 hex digits; `pending` anywhere but demo mode            |
| `--mode`         | `demo` or `production`                                          | missing or anything else                                                         |
| the output file  | `wrangler.generated.jsonc` next to `wrangler.jsonc`             | it exists and its first line isn't the marker the generator writes               |

A refusal prints a plain message, exits with an error and writes nothing. The file is written readable by its
owner only.

| Mode         | Worker name        | `workers.dev` address   | Preview URLs |
| ------------ | ------------------ | ----------------------- | ------------ |
| `demo`       | `home-budget-demo` | on (Access protects it) | off          |
| `production` | `home-budget`      | off                     | off          |

The two names differ, so deploying one can never overwrite the other. Both modes turn Workers observability on and
leave source maps out of the upload.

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

3. Generate the config. The audience tag doesn't exist yet, so use `pending` (allowed in demo mode only; until it
   is replaced, the Worker rejects every login):

   ```sh
   D1_DATABASE_ID=<database_id> TEAM_DOMAIN=https://<team>.cloudflareaccess.com POLICY_AUD=pending \
     npm run config:generate -w @home-budget/worker -- --mode demo
   ```

4. Build the app, then go to the Worker folder for the next three commands:

   ```sh
   npm run app:build
   cd apps/worker
   ```

5. Create the tables (it asks you to confirm):

   ```sh
   npx wrangler d1 migrations apply DB --remote -c wrangler.generated.jsonc
   ```

6. Load the fictional household:

   ```sh
   node scripts/write-seed-sql.mjs && npx wrangler d1 execute DB --remote --file=.wrangler/seed.sql -c wrangler.generated.jsonc
   ```

7. Deploy:

   ```sh
   npx wrangler deploy -c wrangler.generated.jsonc
   ```

   Until step 9 is done nobody can sign in: the Worker answers 401 everywhere except `/api/health`.
   Until step 8 the app's static files (no household data) are public on the Worker's own address; the API
   already answers 401 without a valid Access token.

8. Protect the Worker behind Access, in the Cloudflare dashboard: Workers & Pages, open the Worker, the Access tab,
   Protect this Worker behind Access. Set who may sign in in the policy it creates.

9. Copy the application's audience tag: Zero Trust, Access controls, Applications, the new application, Edit,
   Additional settings. Generate again with the real tag and deploy again (from `apps/worker`):

   ```sh
   cd ../..
   D1_DATABASE_ID=<database_id> TEAM_DOMAIN=https://<team>.cloudflareaccess.com POLICY_AUD=<aud tag> \
     npm run config:generate -w @home-budget/worker -- --mode demo
   cd apps/worker && npx wrangler deploy -c wrangler.generated.jsonc
   ```

10. Link each person to their Access login. The Worker matches the token's `sub` claim to the person's
    `access_subject`; a login that matches nobody is a 403. Read your own `sub` from the token Access sent you (the
    `CF_Authorization` cookie), locally, without pasting the token anywhere:

    ```sh
    node -e "console.log(JSON.parse(Buffer.from(process.argv[1].split('.')[1], 'base64url')).sub)" '<token>'
    ```

    Then, from `apps/worker`, once per person (`<id>` is the person's id in the `people` table):

    ```sh
    npx wrangler d1 execute DB --remote -c wrangler.generated.jsonc \
      --command "UPDATE people SET access_subject = '<sub>' WHERE id = '<id>'"
    ```

    The seed pre-fills placeholder subjects (`dev-<id>`) that Access never issues; this step replaces them.

Deploying again later is step 3 (only if a setting changed), step 4's build and step 7.

## What is checked, and what isn't

- **Checked by tests:** every refusal above; neither `AUTH_MODE` nor `NOW_OVERRIDE` can appear in a generated file;
  the fixed parts (assets, migrations folder, compatibility date and flags, the `DB` binding) match `wrangler.jsonc`;
  and a Worker with only the generated variables answers `/api/dev/*` with 404 and refuses an `X-Now` header.
- **Not checked:** the Access policy itself (who may sign in, MFA) lives in Cloudflare, and the commands above were
  checked against `wrangler --help`, not run against an account in this repository's tests.
