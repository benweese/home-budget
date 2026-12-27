# home-budget

Public (audit passed 2026-11-27; secret scanning + push protection on; code scanning on via CodeQL). A family
cash-flow app on Cloudflare Workers + D1 (TypeScript monorepo). Read README.md first.

## Rules

- **Public code, no personal data:** no real amounts, names, account or card numbers, emails, addresses or
  the app's production domain anywhere (code, tests, mocks, docs, commits). The public docs
  site address (code.benweese.com/home-budget/) is fine. Mocks use the fictional Addams household (`packages/mocks`).
- **No real names, ever.** The app's name "Budget Bob" (`apps/web/src/app-name.ts`) and its mascot Bob the
  bobcat are the brand, not a person's name: fine in the UI, tests and docs.
- **No references to private trackers** in commits, PRs or code (no issue numbers from elsewhere).
  Branches: `<type>/<short-slug>`. Issues are off here; plan issues live in the private tracker, never referenced here.
- Money is stored and computed as **integer cents**, never floats.
- TypeScript strict (+ `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`). If a library's types fight
  `exactOptionalPropertyTypes`, relax it with an ADR note, never with casts.
- `apps/worker/wrangler.jsonc` is local only: no account IDs, no secrets, no production config.
- Accessibility: WCAG 2.2 AA + docs/accessibility.md. Native HTML first; role/label locators.

## Workflow

- Before every PR: `npm test`, `npm run lint`, `npm run typecheck`, `npm run format:check`.
- PR titles are Conventional Commits (CONTRIBUTING.md; a required check); CI green before merge; squash merge
  only. A deploy works out the version and release notes from them (docs/deploy.md): never tag or release by hand.
- Keep PR stacks at most three deep. Squash merge rewrites each PR into a new commit, so the PR stacked on top of
  it conflicts once the one below merges. Prefer independent PRs from `main`; where a PR needs another, stack it
  and merge the lower one first, then merge `main` into the next before it is merged.
  CI runs only on pull requests whose base is `main` (and pushes to `main`), so a stacked PR has no checks until the lower
  one merges and GitHub retargets it: then push the merge of `main` into it, which starts them (a retarget alone doesn't).
- Unit tests: Vitest. Worker code runs in workerd (`@cloudflare/vitest-plugin`); build-time packages in
  Node. Coverage is Istanbul (V8 isn't supported by the Workers integration). E2E lives in home-budget-e2e; a PR here and one there with the same branch name run together in CI (else e2e `main`).
- Claude plugins (benweese marketplace): docs, workflow, accessibility, privacy, guardrails — see README.
  `.claude/board.json` is local only (gitignored); never commit it.
- A privacy or secret block on commit is a real finding: fix the line, never bypass it.
- Zones: `docs/ZONES.md` says what an agent may do where (green loops, yellow tests first, red draft + question for the owner);
  CI labels each PR `zone:<colour>`. Find yours with `node scripts/zone.mjs`.

## Layout

- `packages/core` — pure money rules · `packages/mocks` — the Addams household · `packages/ui-tokens` — tokens +
  base styles · `apps/worker` — Worker + API · `apps/web` — Preact front end · `apps/landing` — the script-free landing page · `docs` — docs site · `scripts/` —
  shared accessibility + CSP checks, `security-check` (the deployed-site check), and `scripts/import` (the one-time history import: `docs/import.md`). Each has its own CLAUDE.md where useful.
