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
  generated keys and no network. The Worker also treats everything under `/api/dev/` (the local-only tools) as a plain
  404 for everyone, signed in or not, wherever the clock override is off. That is before the login on purpose, so the
  deployed check can see it; it reveals only that the `dev` prefix is special (every other unknown path is a 401 before
  login), no data, and everything else still fails closed with a 401.
- **Check from outside:** `npm run security:check -- https://<site>` (see [Deploying](../deploy)) makes a few requests
  with no login and fails if any of them gets household data back, if the Worker's headers are wrong, if `X-Now` is
  accepted, or if a cross-origin header is open. Behind Access it can only see Access's answer: it proves "no data
  without a login" and reports the Worker's own headers, its 404 and its `X-Now` refusal as not seen. It never sends a
  credential.
- **Gap:** the Access application's policy and MFA live in Cloudflare and are set by hand; the config generator never
  writes `AUTH_MODE` or `NOW_OVERRIDE` and its tests prove it, but nothing checks a deploy config written by hand
  (deploy only with the generated one, see Deploying); the Worker is also reachable on its own URL if that is left
  switched on, and on a custom domain if `CUSTOM_DOMAIN` is used (Access must cover each address before it is
  deployed, see Deploying): there the API (`/api/*`) answers 401 without a valid Access token, but the static app files are
  public (they hold no household data); a stolen valid token works until it expires; no per-person revocation beyond
  archiving the person; no stale-key fallback (fail-closed): if Cloudflare's key endpoint is down after the 10 minute
  key cache expires, every sign-in is 401 until it returns.

## Leaked deploy token

- **Risk:** a leaked Cloudflare token lets someone deploy their own Worker or read and change the database.
- **Current control:** gitleaks in the pre-commit hook and in CI, GitHub secret scanning with push protection,
  `wrangler.jsonc` holds no account IDs or secrets, nothing with secrets runs on fork PRs (ADR 0009).
- **Gap:** deploy tokens scoped to Workers + D1 only, a separate token per Cloudflare account, deploys only from
  `main`, yearly rotation, a billing alert.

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
- **Current control, errors:** anything a route throws, a database error included, is a 500 `internal` with one fixed
  sentence: no message, SQL, stack or row value. Only the error's kind is logged (`Unhandled Error`). A test makes the
  database fail at three different points, with SQL, a note and a token in the failure's own text, and checks neither
  the answer nor the log holds any of it (`security-headers.test.ts`).
- **Current control, logs:** audited: the only `console` call in the Worker is that one line. No request body, token,
  note, amount or query is logged, and a test fails if another `console` call appears. Tests also run successful,
  refused, forged-token and failing requests with sentinel notes and amounts and check nothing is written.
  **Unconfirmed:** what Cloudflare's own Workers observability records about a request (the generated config turns it
  on). Its invocation logs are Cloudflare's, not this code's, and may include the request's address and query string
  (dates, never amounts, in this API's queries). Look at one in the dashboard before relying on this, and keep money
  and names out of query strings.
- **Current control, headers:** every `/api/*` answer, errors and 404s included, carries `Cache-Control: no-store`,
  `Strict-Transport-Security` (two years, `includeSubDomains`), `frame-ancestors 'none'` and `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy: no-referrer` and a closed `Permissions-Policy`; no CORS header is ever sent. The
  static files carry the same HSTS and framing rules. **Unconfirmed:** whether a bare `/api` (no slash) reaches the
  Worker in production (`run_worker_first` is `["/api/*"]`), and whether a zone's edge HSTS setting would replace the
  Worker's value.
- **Gap:** encrypted backups with a tested restore (the backup job is still a stub).

## Data dump

- **Risk:** a bulk copy of household money data leaves the app: a script that reads every route with a stolen token, a
  database export or backup that ends up somewhere it shouldn't, or real data pasted into a place that is public (a
  pull request, an issue, a log).
- **Current control:** there is no export, download or "dump everything" route: every read is one page of data for the
  signed-in person's role, with other people's private envelopes masked and the trust balance Admin-only; the entries
  list covers at most 366 days at a time; answers are `no-store`, so a browser or proxy keeps no copy. A signed-in
  token is needed for every read, so a dump needs a live login (see the sections above for what stops a forged one).
  The repository is public and holds only the fictional Addams household: gitleaks and GitHub push protection watch
  for secrets, and the repo's own rules ban real amounts, names and account numbers everywhere, including logs and
  test data. The import tool's own files (the household's real history) stay on the owner's computer.
- **Gap:** a stolen valid token can still read everything its person may read until it expires, and nothing limits how
  fast it reads (no rate limits yet). A database export (`wrangler d1 export`) or a Cloudflare dashboard download is
  made by someone with the Cloudflare account, and the repo can't see where that file goes: keep one only on the
  owner's computer, never in a chat, ticket, pull request or shared drive, and delete it when done. The encrypted
  nightly backup, where it is stored and a tested restore are not built (the job is a stub). **Unconfirmed:** that
  Cloudflare's own audit logs would show an export; check this in the dashboard when production is set up.

## Parent-domain cookie tossing

- **Risk:** a compromised parent domain sets cookies for the app's subdomain and fixes or hijacks a session.
- **Current control:** none yet (no deployed app).
- **Gap:** the app on its own domain, not under a shared parent domain; `__Host-` cookies only, and the app
  ignores every other cookie.

## Demo account abuse

- **Risk:** someone hammers the public demo, uses up its quota or tries to reach production through it.
- **Current control:** the demo's database holds only the fictional Addams household and the demo config is generated
  separately from production (its own Worker name, no shared bindings), so a visitor who gets in learns nothing real.
  The demo sits behind Access like everything else, so an anonymous visitor reaches only Access's login and the
  Worker's `/api/health` is never seen unless Access is off. The deployed-site check ([Deploying](../deploy)) shows
  that an unauthenticated visitor gets no data from the demo, and no dev routes or clock override. Nothing is deployed
  yet, so none of this has been run against a real demo: **unconfirmed** until someone runs the check on one.
- **Gap:** the demo on a separate Cloudflare account with its own deploy token and no production bindings or secrets
  (a convention in the deploy guide, not something the repo enforces), rate limits on its API (none: Access is the
  only gate, and its own limits are Cloudflare's), a nightly reset, a quota alert. If the demo is ever opened to
  the public without Access, every one of these becomes a requirement, and the check's "never data without a login"
  rule has to be replaced with a rule for what a public visitor may see.
