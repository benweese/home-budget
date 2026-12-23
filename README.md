# home-budget

**Docs:** https://code.benweese.com/home-budget/ (decisions, accessibility, supported devices)

[![Latest release](https://img.shields.io/github/v/release/benweese/home-budget)](https://github.com/benweese/home-budget/releases)
[![e2e tests status](https://github.com/benweese/home-budget/actions/workflows/e2e.yml/badge.svg?branch=main)](https://github.com/benweese/home-budget/actions/workflows/e2e.yml)
[![Deploy status](https://github.com/benweese/home-budget/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/benweese/home-budget/actions/workflows/deploy.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/benweese/home-budget/badge)](https://scorecard.dev/viewer/?uri=github.com/benweese/home-budget)

A simple family cash-flow app: forecast what's safe to spend, weekly envelopes, bank sync. Cloudflare Workers + D1, accessible by default.

**Status: early — not ready to use.** There is no live data yet. What exists:

- **Money rules** (`packages/core`): the Sheet's rules in TypeScript, each with an id and a worked example in
  [docs/money-rules.md](docs/money-rules.md), checked by golden fixtures. They cover weeks and the bank calendar,
  schedules, entries and locks, owners, envelopes, the mortgage pot, the spend check, reconcile, canonical
  merchants, the rolling 90-day forecast, and the view models for Partner's page and the admin's dashboard.
- **Partner's page** (`/spend`, "Can I spend this?"): runs on the fictional Addams household behind a small
  data-source interface. Nothing is saved; writes stay in memory.
- **Not yet:** history import and real bank data. The dashboard page, the Worker's D1 schema and the read API
  come in separate pull requests.

End-to-end and accessibility tests live in [home-budget-e2e](https://github.com/benweese/home-budget-e2e);
the `e2e` workflow runs them against every pull request's own code (Chromium always; iPhone and iPad WebKit when the app changes).

## Develop

Requires Node 24 (see `.nvmrc`).

```sh
npm install
npm test               # Vitest: Worker code runs in workerd, build-time packages in Node
npm run test:coverage  # Istanbul coverage (text + lcov)
npm run lint           # ESLint with typescript-eslint's type-checked rules, in four processes (docs/dev/lint.md)
npm run typecheck      # tsc --noEmit in every workspace
npm run format:check   # Prettier
```

Run the app locally (two terminals): `npm run dev:web` (rebuilds the front end on save) and `npm run dev:worker`
(serves it at http://localhost:8787). Checks: `npm run app:build && npm run app:a11y` (about twenty minutes; `A11Y_SHARD=2/3 npm run app:a11y` runs just the second third, which is how CI splits it, and `APP_A11Y_PORT` moves it off port 8799 if something else holds that).
Smoke check in a real browser against the LOCAL Worker (API source, fresh local D1, stub login; never remote):
`npm run app:build:local && npm run smoke:local` (port `SMOKE_PORT`, default 8791; screenshots and a silent recording of Add it, then Undo, go to
`SMOKE_OUT`). It also adds the local Reconcile demo rows (`npm run db:seed:demo:local -w @home-budget/worker`) and presses Skip this one, Still coming and Drop this? on the
Reconcile page. `startLocalWorker({ demo })` in `scripts/smoke-local.mjs` is the same server for other scripts.

The pages run on mock data (the Addams household). Open `/spend` and put a state on the address:
`?mock=stale|empty|error|loading|over|lock|unknown|tight|bad|locked|unlocked`, `?as=member|admin` (Morticia or Gomez)
and `?now=<ISO instant>` to move the clock, e.g. `/spend?mock=stale&as=admin`. The switches only work on the mock.
The worker serves `GET /api/health` only so far; the D1 schema, local database commands and read routes are
coming in separate pull requests, and this section gets their commands then.

Workspaces: `packages/core` (pure money rules), `packages/mocks` (the fictional Addams household),
`packages/ui-tokens`, `apps/worker`, `apps/web`, `docs` (the VitePress docs site: `npm run docs:build`, then
`npm run docs:a11y` for the axe check;
`npm run dev -w @home-budget/docs` to preview). After changing `apps/worker/wrangler.jsonc`, run `npm run cf-typegen -w @home-budget/worker`.
Deploying the demo, and the public demo (the built files only, safe to open to anyone): [docs/deploy.md](docs/deploy.md).

Secret scanning on commit: `npm install` / `npm ci` points Git at `.githooks/`, whose pre-commit hook runs gitleaks
(pinned 8.30.1, the same version as CI's image; [releases](https://github.com/gitleaks/gitleaks/releases)) on the staged changes, then the privacy plugin's hook if
installed. A finding blocks the commit; never use `--no-verify`. gitleaks also runs in CI. `core.hooksPath` applies to every branch: on a branch made before
`.githooks/` existed, no pre-commit hook runs at all (not even the privacy scan), so rebase or merge main first.

## Claude Code

The repo uses the [benweese plugins](https://github.com/benweese/claude-plugins): docs, workflow,
accessibility, privacy and guardrails (`.claude/settings.json`). Install them once from a terminal
(`claude plugin install <name>@benweese`), then start a new session.

- **Commit blockers:** `.claude/privacy.json` blocks personal data and `.claude/guardrails.json` blocks
  secrets before Claude commits. The hooks read `.claude/privacy.json` from the folder the Claude session
  started in. This repo's copy names no denylist, so a session started here runs the built-in checks only; to
  add a denylist, start the session from a folder whose `privacy.json` names one
  ([privacy plugin docs](https://github.com/benweese/claude-plugins/blob/main/plugins/privacy/README.md)).
  For commits made outside Claude, run `install-privacy-git-hook` once, and again after each privacy plugin
  update.
- **`.claude/board.json` is local only** (gitignored): it's the maintainer's task-board config.
- Accessibility rules: [docs/accessibility.md](docs/accessibility.md).

## License

[MIT](LICENSE)
