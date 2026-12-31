# home-budget

**Docs:** https://code.benweese.com/home-budget/ (how each page works, the money rules, deploying, decisions)

[![Latest release](https://img.shields.io/github/v/release/benweese/home-budget)](https://github.com/benweese/home-budget/releases)
[![e2e tests status](https://github.com/benweese/home-budget/actions/workflows/e2e.yml/badge.svg?branch=main)](https://github.com/benweese/home-budget/actions/workflows/e2e.yml)
[![Deploy status](https://github.com/benweese/home-budget/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/benweese/home-budget/actions/workflows/deploy.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/benweese/home-budget/badge)](https://scorecard.dev/viewer/?uri=github.com/benweese/home-budget)

A family cash-flow app, "Budget Bob": it forecasts what's safe to spend, keeps weekly envelopes and syncs with the bank.
Cloudflare Workers + D1, accessible by default. Built for one household, and in real use.

## What it does

- **Can I spend this?** and a 90-day forecast, with the admin's **Dashboard** (to-do list, net worth) and **the Lynx Ledger** (day by day).
- **Envelopes**, weekly or custom, and funds.
- **Bills and dates:** bill calendar, reminders, planned costs, receipts.
- **Goals:** savings plans, Christmas, debts, retirement, college.
- **Reports:** monthly recap, year in review, spending breakdown, what if, taxes.
- **Bank sync** through SimpleFIN, with reconcile and a Bank page for every connected account, and a nightly encrypted backup.
- **Ask Bob**, a Discord bot and Discord messages, and bills forwarded by email.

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

**On made-up data** (two terminals): `npm run dev:web` (rebuilds the front end on save) and `npm run dev:worker` (serves it
at http://localhost:8787). The pages run on mock data, the fictional Addams household. Open `/spend` and put a state on the
address: `?mock=stale|empty|error|loading|over|lock|unknown|tight|bad|locked|unlocked`, `?as=member|admin` (Morticia or
Gomez) and `?now=<ISO instant>` to move the clock, e.g. `/spend?mock=stale&as=admin`. The switches only work on the mock.

**On the local Worker and database** (stub login, never remote):

```sh
npm run db:reset:local -w @home-budget/worker   # wipe, migrate and seed the local D1
npm run app:build:local
npm run dev:worker                              # open http://localhost:8787/dashboard?login=gomez
```

- `?login=morticia` is Partner's view. `npm run dev:token -- gomez` prints a token for `curl`
  ([data model](docs/data-model.md)).
- **Accessibility:** `npm run app:build && npm run app:a11y` (about twenty minutes; `A11Y_SHARD=2/3 npm run app:a11y` runs
  just the second third, which is how CI splits it, and `APP_A11Y_PORT` moves it off port 8799).
- **Smoke check** in a real browser: `npm run app:build:local && npm run smoke:local` (port `SMOKE_PORT`, default 8791;
  screenshots and a silent recording go to `SMOKE_OUT`). It seeds the local Reconcile demo rows and presses the Reconcile
  buttons; `startLocalWorker({ demo })` in `scripts/smoke-local.mjs` is the same server for other scripts.
- **Docs site:** `npm run docs:build`, then `npm run docs:a11y`; `npm run dev -w @home-budget/docs` to preview.
- After changing `apps/worker/wrangler.jsonc`: `npm run cf-typegen -w @home-budget/worker`.

## Layout

- `packages/core` (pure money rules, each with an id and a worked example in [money rules](docs/money-rules.md)),
  `packages/mocks` (the Addams household), `packages/ui-tokens`.
- `apps/worker` (Worker + API), `apps/web` (Preact front end), `apps/landing` (the landing page, with no script of its own).
- `docs` (the VitePress site), `scripts` (checks).

End-to-end and accessibility tests live in [home-budget-e2e](https://github.com/benweese/home-budget-e2e); the `e2e`
workflow runs them against every pull request's own code (Chromium always; iPhone and iPad WebKit when the app changes).

Deploying the app, the demo and the public demo: [docs/deploy.md](docs/deploy.md).

## Secret scanning

`npm install` / `npm ci` points Git at `.githooks/`, whose pre-commit hook runs gitleaks (pinned 8.30.1, the same version
as CI's image; [releases](https://github.com/gitleaks/gitleaks/releases)) on the staged changes, then the privacy plugin's
hook if installed. A finding blocks the commit; never use `--no-verify`. gitleaks also runs in CI. `core.hooksPath` applies
to every branch: on a branch made before `.githooks/` existed, no pre-commit hook runs at all (not even the privacy scan),
so rebase or merge main first.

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
