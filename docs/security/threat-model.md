# Threat model

The written risk assessment for the app. It's a skeleton: each threat has one line for the risk, what controls it
today and what's still missing. Later work fills in the detail and adds threats as features ship.

"Today" means what this repo already enforces. Nothing is deployed yet, so most runtime controls are still gaps.

## Account takeover

- **Risk:** someone signs in as a household user and reads or changes household money data.
- **Current control:** server-side role checks on every route (a table of who may call what, with a test that fails on
  an unlisted route; ADR 0018, [data model](../data-model)). Every API route but `/api/health` needs a login, the role is
  read from the database on every request (never from the token), and the Worker verifies the Access token (next
  section). Nothing is deployed yet, so there is no runtime sign-in yet.
- **Gap:** sign-in through Cloudflare Access with MFA (set up in Cloudflare, not in this repo), rate limits on sign-in
  and money endpoints, recovery codes for each user.

## Forged or unsigned login token

- **Risk:** someone calls the API directly with a made-up `Cf-Access-Jwt-Assertion` token (unsigned, signed with the
  wrong key, another team's or application's token, expired, or with a swapped algorithm such as `none` or HS256) and
  is treated as a household user.
- **Current control:** the Worker verifies the token on every request outside local development: RS256 signature
  against the keys Access publishes for the team domain (picked by `kid`, never from a URL in the token), issuer
  equal to the team domain, audience containing this application's tag, `exp` and `nbf` with a 60 second tolerance,
  and a `sub` that matches a known, unarchived person. Anything else is the same 401. A deployment without the two
  settings (`TEAM_DOMAIN`, `POLICY_AUD`) refuses every sign-in. The unsigned stub login is only on with
  `AUTH_MODE=stub`, which only the local config and tests set. Unit and route tests cover each check, with
  generated keys and no network.
- **Gap:** the Access application's policy and MFA live in Cloudflare and are set by hand; the config generator never
  writes `AUTH_MODE` or `NOW_OVERRIDE` and its tests prove it, but nothing checks a deploy config written by hand
  (deploy only with the generated one, see Deploying); the Worker is also reachable on its own URL if that is left
  switched on: there the API (`/api/*`) answers 401 without a valid Access token, but the static app files are
  public (they hold no household data); a stolen valid token works until it expires; no per-person revocation beyond
  archiving the person; no stale-key fallback (fail-closed): if Cloudflare's key endpoint is down after the 10 minute
  key cache expires, every sign-in is 401 until it returns.

## Leaked deploy token

- **Risk:** a leaked Cloudflare token lets someone deploy their own Worker or read and change the database.
- **Current control:** gitleaks in the pre-commit hook and in CI, GitHub secret scanning with push protection,
  `wrangler.jsonc` holds no account IDs or secrets, nothing with secrets runs on fork PRs (ADR 0009).
- **Gap:** deploy tokens scoped to Workers + D1 + R2 only, a separate token per Cloudflare account, deploys only from
  `main`, yearly rotation. A billing alert at $1 is in the [runbook](../ops-runbook#alerts); it is set by hand and
  not checked here.

## Bad npm package

- **Risk:** a compromised or malicious dependency runs code in CI, on a laptop or in the Worker.
- **Current control:** lockfile + `npm ci`, Dependabot, actions pinned to SHAs behind an allow list (ADR 0009),
  CodeQL and ESLint security rules.
- **Gap:** a written rule for vetting new dependencies (keep them few), and a check on install scripts.

## Lost phone

- **Risk:** a lost or stolen phone with the installed app gives someone a signed-in session.
- **Current control:** none yet (no deployed app).
- **Gap:** short Access sessions, a way to revoke a device's session, and steps in the runbook for a lost phone.

## Worker bug

- **Risk:** a bug in the Worker leaks data across roles, corrupts money values or exposes errors with data in them.
- **Current control:** strict TypeScript, money in integer cents (ADR 0006), unit tests in workerd, a strict CSP
  and security headers proven in CI (ADR 0011), Claude review on the owner's PRs.
- **Current control, roles:** authorization tests for every route and role (`roles.test.ts`, `masking.test.ts`).
- **Gap:** error responses that never carry data.

## Lost or damaged data

- **Risk:** the database is lost or corrupted (a bad migration, a bug, a deleted database, a lost or taken-over
  Cloudflare account) and the household's history goes with it.
- **Current control:** a nightly backup of every data table, compressed and encrypted (AES-256-GCM, a fresh random nonce
  for every object, the backup's day authenticated so a file can't be passed off as another day's) with a key that is a
  Worker secret, into its own R2 bucket: 14 daily and 8 weekly copies, deleted only by
  the backup's own naming scheme, never written unencrypted (a missing or bad key fails the job with a plain message
  and writes nothing). Tests cover the encryption (wrong key, any changed byte, a changed or swapped day, a
  decompression bomb), retention, idempotence, a failed try being repeated the next hour and a dump that loads into an
  empty database with identical rows. D1's own Time Travel (30 days on the paid plan) is a second
  layer. Steps for the restore drill, the monthly off-site copy and the alerts are in the
  [runbook](../ops-runbook).
- **Gap:** the restore drill has **not been run on a real account**; the hourly Cron Trigger that starts the job is in
  the generated config but has never been seen firing on a real account; the billing alert (at $1) and the
  Worker-errors alert are set by hand in the dashboard and are not checked by anything here; the backups and the
  database are in one account, so the monthly off-site copy is manual; **nothing alerts if the backup silently doesn't
  run** (the job-health check is still a stub), so the monthly look at the bucket is the only detection; a failed
  backup is retried for 6 hours after the backup hour and then the night is lost; a dump over 24 MiB is refused until
  the job streams it, and the append-only `audit_log` and `pull_log` make the dump grow every day (a real household's
  size is unmeasured).

## Backup key lost or leaked

- **Risk:** lose the key and every backup is unreadable; leak it and anyone who also gets a backup object (they are in
  the same Cloudflare account) can read the household's data.
- **Current control:** the key lives only as a Worker secret (never in a config file, the generated config or the
  repository; a test proves the generated config holds no secret and the decrypt script refuses a key on the command
  line). A bad key stops the job loudly instead of weakening the encryption. The runbook says to keep the key in two
  independent places outside the repository and to keep an old key until the backups written under it have aged out.
- **Gap:** where the owner keeps the key is the owner's call and nothing checks it; there is no automatic key
  rotation (a new key applies to new backups only); a Worker secret can't be read back, so a key held only there is
  already lost.

## Parent-domain cookie tossing

- **Risk:** a compromised parent domain sets cookies for the app's subdomain and fixes or hijacks a session.
- **Current control:** none yet (no deployed app).
- **Gap:** the app on its own domain, not under a shared parent domain; `__Host-` cookies only, and the app
  ignores every other cookie.

## Demo account abuse

- **Risk:** someone hammers the public demo, uses up its quota or tries to reach production through it.
- **Current control:** none yet (no demo deployed).
- **Gap:** the demo on a separate Cloudflare account with mock data only, its own deploy token, no production
  bindings or secrets, rate limits on its API, a nightly reset.
