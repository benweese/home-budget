# Threat model

The written risk assessment for the app. It's a skeleton: each threat has one line for the risk, what controls it
today and what's still missing. Later work fills in the detail and adds threats as features ship.

"Today" means what this repo already enforces. Nothing is deployed yet, so most runtime controls are still gaps.

## Account takeover

- **Risk:** someone signs in as a household user and reads or changes household money data.
- **Current control:** server-side role checks on every route (a table of who may call what, with a test that fails on
  an unlisted route) and a local stub sign-in that fails closed (ADR 0018, [data model](../data-model)). Nothing is
  deployed, so there is no runtime sign-in yet.
- **Gap:** sign-in through Cloudflare Access with MFA and the Access token checked on every request (the stub decodes
  a token without verifying it), rate limits on sign-in and money endpoints, recovery codes for each user.

## Local switches in a deployed config

- **Risk:** a deploy that carries `AUTH_MODE=stub` or `NOW_OVERRIDE=allowed` would accept forged logins (the stub trusts an
  unsigned token) or a caller-chosen clock.
- **Current control:** both switches exist only in the local config and the test setup, and fail closed when missing (ADR 0018).
  Demo and production configs are meant to be generated in CI.
- **Gap:** a CI check that the generated demo and production configs contain neither variable, and a test of the built
  Worker that refuses a stub token.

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
- **Gap:** error responses that never carry data, encrypted backups with a tested restore.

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
