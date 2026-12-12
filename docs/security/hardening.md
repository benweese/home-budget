# Hardening status

What is built, what is not and why, checked against the code on `main`. It is a status page, not a promise: the
[threat model](./threat-model) holds the risks and their gaps, this page is the list of controls and where each one is
proved. A claim here is either backed by a test or file named next to it, or it says "unconfirmed".

Everything about Cloudflare itself (Access, its cookie, edge rules) is set by hand in the dashboard and is not seen by this
repo. Those lines say so, and "unconfirmed" means nobody has looked at it on the real account.

## Done

### Sign-in and who may do what

- Every `/api` route needs a login except `GET /api/health` and `POST /api/discord/interactions`. The login is the
  `Cf-Access-Jwt-Assertion` header Cloudflare Access adds; the Worker verifies it (RS256, issuer, audience, expiry) and
  reads the role from the database on every request. `src/api/auth.ts`, `access-jwt.ts`, tests in `test/api/auth*.test.ts`
  and `access-jwt.test.ts`.
- A table of who may call what (`API_ROUTES` in `src/api/access.ts`) with a test that fails on an unlisted route, and
  `roles.test.ts` for each route and role.
- The unsigned stub login (`AUTH_MODE=stub`) and the clock override (`NOW_OVERRIDE=allowed`) exist only in the local config
  and tests; the config generator never writes them (`apps/worker/scripts/generate-config.test.ts`, `test/api/deployed-config.test.ts`).

### Cookies

- **The app sets no cookie and reads none.** No route sets `Set-Cookie`, no code reads a `Cookie` header, and the web
  app never touches `document.cookie`. There is no session, no preferences cookie and no CSRF token to steal.
  `test/api/no-cookies.test.ts` calls every route in `API_ROUTES` as each person and as nobody and checks for a `Set-Cookie`;
  it sends a valid login inside a cookie (including Access's own `CF_Authorization` name) and checks it is a 401; and it
  scans `src/` for any cookie code. The web bundle test (`apps/web/test/bundle.test.ts`) fails if the built app holds a cookie
  header.
- **So there is nothing to move to the `__Host-` prefix.** If a cookie is ever added it must be `__Host-` (Secure,
  `Path=/`, no `Domain`, `HttpOnly` unless the page must read it, `SameSite=Lax` or `Strict`), which also stops a parent
  domain tossing one in. The no-cookie test is the one to change on purpose when that happens. For the local
  `http://localhost` server, a `__Host-` cookie needs `Secure`, which Chromium accepts on localhost and WebKit may not: a
  fallback would be allowed only while `AUTH_MODE=stub`, with its own test. Not built, because there is no cookie.
- Cloudflare Access sets its own cookie (`CF_Authorization`) on the browser. That cookie is Cloudflare's: its attributes
  are a setting of the Access application. **Unconfirmed:** its `SameSite` value. Set it to `Lax` or `Strict` in the Access
  application when it is created, and look at it in the browser's storage panel once deployed.

### Writes started by another site

- **Cross-site writes are refused.** A write method (`POST`, `PUT`, `PATCH`, `DELETE`) whose `Sec-Fetch-Site` header says
  `cross-site` or `same-site` is a 403 before anything else runs. A browser sends that header on every request and a page
  can't change it, so another site can't make the browser write with Access's cookie. A request with no such header (a
  script, `curl`, the tests, a browser older than Safari 16.4) passes: it is not a browser carrying someone else's
  cookie, and it still needs the Access header. `src/api/cross-site.ts`, `test/api/cross-site.test.ts`.
- **A write body must be JSON.** Another site can't send `application/json` without a CORS preflight, and the Worker never
  answers one (no CORS header is set). A body sent as `text/plain`, a form or multipart is a 400, not a write
  (`cross-site.test.ts`). The three write routes that read no body (Bob's confirm and cancel, the Reconcile pull and
  removing the SimpleFIN connection) rely on the first check and on Access.

### Headers

Checked in `test/api/security-headers.test.ts` (every answer, errors and 404s included) and from outside by
`npm run security:check -- https://<site>`.

- `/api/*` answers carry `Cache-Control: no-store`, `Strict-Transport-Security: max-age=63072000; includeSubDomains`,
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` with camera, microphone and
  geolocation closed, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and Hono's
  defaults (`Origin-Agent-Cluster`, `X-DNS-Prefetch-Control: off`, `X-Download-Options: noopen`,
  `X-Permitted-Cross-Domain-Policies: none`, `X-XSS-Protection: 0`). No CORS header is ever sent.
- The app's static files (`apps/web/public/_headers`): HSTS with `includeSubDomains`, `X-Frame-Options: DENY`, a CSP that allows
  only this origin (no inline script or style, no frames, no plugins, `base-uri 'none'`, `form-action 'self'`), `nosniff`,
  `Referrer-Policy: no-referrer`, the same closed `Permissions-Policy` and `Cross-Origin-Opener-Policy: same-origin`. The
  CSP is also evaluated in `apps/web/test/csp-eval.test.ts` and the a11y and CSP scripts under `scripts/`.
- The landing page (`apps/landing/public/_headers`) has the same set with a CSP that allows no script at all. Its HSTS has
  no `includeSubDomains` (the app's has it); that is how the file is written today, not a decision recorded anywhere.

### Rate limits

New in this change (`src/api/rate-limit.ts`, `test/api/rate-limit.test.ts`). Per signed-in person, counted from what the app
already stores (no new table, no binding):

| What                                              | Limit                                    | Counted from                                                                                      | Over the limit                                                       |
| ------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Write requests (`POST`, `PUT`, `PATCH`, `DELETE`) | 120 in any minute, and 1,500 in any hour | the person's audit lines, one per distinct moment: a request that changes 300 entries counts once | `429`, `Retry-After`, the error shape `rate_limited` and plain words |
| Bob questions                                     | 15 in any minute                         | the person's `ask` lines in `bob_asks` (with and without the model)                               | the same `429`; nothing is booked and the model is not called        |

- The numbers are generous on purpose: 120 a minute is two a second for a full minute, and 1,500 an hour is 25 a minute
  for an hour; a household's busy evening is a few dozen writes. The normal-use tests in `rate-limit.test.ts` write 100 in
  a minute, 1,200 in an hour and one request with 500 audit lines and are never limited.
- A write refused before it landed (a bad body, a stale page) leaves no audit line and is not counted. Reads are not
  limited. The other person's limit is separate.
- Bob's own caps are unchanged and sit behind this one: the daily neuron cap, the per-person daily limit of typed questions
  and 300 plain "Can I spend" questions a day (`src/bob/usage.ts`).
- The page shows the server's words as they are (they say nothing was lost and how long to wait); with no body at all,
  the web app's own calm words (`apps/web/src/data/api-data-source.ts`).
- The count is read, then the write runs, so requests in flight at the same instant can overshoot a limit slightly. These
  limits are a ceiling on a flood, not an exact meter.

### Secrets

None is a plain variable, in a config file, in a log, in an answer or in the repository (`apps/worker/CLAUDE.md`, the
per-binding notes in `src/api/env.ts`, a generated-config test, gitleaks and push protection). Worker secrets:
`SETTINGS_KEY` (encrypts the SimpleFIN access URL), `BACKUP_KEY` (encrypts the nightly backup), `DISCORD_PUBLIC_KEY` (verifies
the Discord signature; it can't sign), `DISCORD_APP_ID`, `DISCORD_GUILD_ID`, `DISCORD_WEBHOOK_URL` (job notices; whoever has
it can post to that channel) and `CANARY_TOKENS` (tripwire strings Bob refuses to send to the model). The non-secret
variables are `TEAM_DOMAIN`, `POLICY_AUD`, `BOB_DAILY_NEURON_CAP` and, locally only, `AUTH_MODE` and `NOW_OVERRIDE`. A
feature that adds a secret adds it to `Bindings` with the same comment and to this list.

### Input

- Routes validate their query, params and body with Zod schemas (`validate` in `src/api/schemas.ts`), and the body schemas are
  strict; owner and `created_by` come from the session, never the body. A body over 16 KB is a 413 before it is read (64 KB for the one bulk
  fix), a Bob question is at most 500 characters, and days are limited to 2000-01-01 through 2100-12-31.
- Money is integer cents everywhere; SQL goes through Drizzle or bound parameters.
- A pasted SimpleFIN setup token is checked as an address before anything is fetched (https, no credentials, no port, a public-looking
  name, redirects never followed): the threat model's SSRF section.

### Audit logging

- Every write leaves an audit line (`audit_log`, who, what, when, the row before and after) in the same batch as the change.
  Triggers make the table append-only (`migrations/0001_guards.sql`). Lines for sensitive writes are content-free: fixed words,
  ids and counts, never a key, phone number or bank line.
- The only `console` calls in the Worker write an error's kind and two fixed job sentences; a test fails if another appears.

### Errors

- Anything a route throws is a 500 with one fixed sentence; no SQL, stack or row value reaches the answer or the log
  (`test/api/security-headers.test.ts`).

### Supply chain and code scanning

- gitleaks in the pre-commit hook and CI, GitHub secret scanning with push protection, CodeQL, OpenSSF Scorecard, Dependabot,
  actions pinned by SHA behind an allow list (ADR 0009), `npm ci` from a lockfile, and ESLint's security rules (`eslint-plugin-security`) on all code.

## Not done, and why

- **Per-address limits on the routes with no login.** There are two: `GET /api/health` (touches nothing) and Discord's
  interactions route (signature-checked before the body is read, and every question goes through Bob's shared daily cap).
  Anyone else is stopped by Access before reaching the Worker. A per-address count would need a database write for every
  stranger's request, which turns a flood into a database flood. If the demo is ever opened without Access, put a
  Cloudflare rate limiting rule in front (`docs/deploy.md`, Public demo) instead of code here.
- **A limit on reads.** A stolen login can still read what its person may read, as fast as it likes. Reads are one page of
  data each, `no-store`, and there is no export route; a read limit would also count the app's own page loads and could not be
  as generous. Revisit if a real flood shows up.
- **A limit on requests that fail before they write** (bad bodies, refused roles). They cost a login check and a few
  reads, and counting them would need a write per failure.
- **Sign-in rate limits, MFA and session lifetime.** Those are Cloudflare Access's: set in the dashboard, not in this repo.
- **A `__Host-` cookie or a CSRF token.** There is no cookie to prefix and no session to protect with one (see Cookies).
- **A fallback for `Sec-Fetch-Site` on browsers older than Safari 16.4.** Their requests carry no header and pass the
  check; the JSON-only body rule and Access still apply.
- **CSP reporting, Trusted Types, `Cross-Origin-Embedder-Policy`.** Nothing receives reports, the app's own code has no inline
  script, and nothing here needs cross-origin isolation.
- **Revoking one device's session.** Archiving a person is the only per-person revocation (threat model, "Lost phone").
- **Checking a hand-written deploy config.** Only the generated config is proved safe (`docs/deploy.md`).

## Where each is proved

| Control              | File                                                                              |
| -------------------- | --------------------------------------------------------------------------------- |
| Roles on every route | `apps/worker/test/api/roles.test.ts`                                              |
| Token verification   | `apps/worker/test/api/access-jwt.test.ts`, `auth-verify.test.ts`                  |
| No cookies           | `apps/worker/test/api/no-cookies.test.ts`                                         |
| Cross-site writes    | `apps/worker/test/api/cross-site.test.ts`                                         |
| Headers              | `apps/worker/test/api/security-headers.test.ts`, `scripts/security-check.test.ts` |
| Rate limits          | `apps/worker/test/api/rate-limit.test.ts`                                         |
| Errors and logs      | `apps/worker/test/api/security-headers.test.ts`                                   |
