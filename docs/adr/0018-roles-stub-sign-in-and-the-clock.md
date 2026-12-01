# 0018. Two roles, a route access table, a fail-closed stub sign-in and a gated clock

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The app has two kinds of login with different rights (the Admin and the Member), and real sign-in through Cloudflare Access
does not exist yet. Pages and routes were built before it, so the rules for who may do what had to live somewhere that
real sign-in could be added later without touching every route. Tests and demos also need to pin "today".

## Decision

- **Two roles, stored in the database.** `people.role` is `admin` or `member`; no role means no login. Cloudflare Access
  will say who someone is (a `sub` matched to `people.access_subject`); the database says what they may do. A role is
  never read from the token.
- **One table of routes.** `access.ts` lists every `/api` route as public, any signed-in person, or Admin (with the named
  Admin action). A test fails when a route is missing from it, when a row has no route, or when a Member can reach an Admin
  row. A new route cannot ship unclassified.
- **The Worker redacts, the page does not hide.** What a role may not see (the trust balance, reconcile detail, Settings
  warnings, another person's private envelope, how another person's entry has changed) is removed before an answer leaves
  the Worker. A Member's request for an Admin route is refused (403) before its input is read.
- **A stub sign-in that fails closed.** Until real verification exists, a token's `sub` is decoded without checking its
  signature, and only when the variable `AUTH_MODE` is exactly `stub`. Anything else, or no variable, refuses every sign-in
  (401). The variable is set only in the local config and the test setup. Replacing `authenticate` is the core of the change
  when Access verification arrives; the same change removes `AUTH_MODE` and `NOW_OVERRIDE` from any config that still has
  them, and drops the `X-Now` header from the real build.
- **One clock, with a gated override.** Only `api/clock.ts` asks for the time. The `X-Now` header sets it only when the
  variable `NOW_OVERRIDE` is exactly `allowed`; with any other value the header is refused (400), never ignored. Both
  variables are local-only and the demo and production configs must leave them out.

## Consequences

- The role checks and the masking are the same whether sign-in is the stub or real, so they are tested now, not later.
- Moving the role into the token (or a second source) would touch every masking path: treat the database as the only
  source of roles.
- Adding a route means adding a row to the access table in the same change.
- A deployment that forgets the two variables is locked and on the real clock, which is the safe way to be wrong.
- The stub is unsafe by design: it must never reach the demo or production configs. A review of any config change has
  to check for the two variables.
