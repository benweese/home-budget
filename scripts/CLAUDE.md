# scripts

Shared checks that run against a served site (not part of the unit tests). Read the header comment of the file you change.

- `a11y-check.mjs`: the shared accessibility run (axe at desktop + iPhone widths, 44px targets, CSP, largest text, forced
  colours). Used by `docs/scripts/axe.mjs` and `app-a11y.mjs`. Same assertions for every page state; only HOW it runs is
  tuned: `site.concurrency` page states at once (output stays in list order) and `A11Y_SHARD=<n>/<m>` (`a11y-shard-lib.ts`:
  every m-th page, forced-colours page and interaction, round-robin; each is in exactly one shard with all its checks).
  Every shard also runs the base-styles check and, in `app-a11y.mjs`, the SPA fallback, API-reachable and installable checks.
- `app-a11y.mjs` (`npm run app:a11y`): starts `wrangler dev` and checks every page and interaction of the app. Needs
  `npm run app:build` first. Knobs: `APP_A11Y_PORT` (default 8799; one per worktree), `A11Y_SHARD=<n>/<m>`,
  `APP_A11Y_CONCURRENCY` (default 3), `A11Y_TIMING=1` (time per kind of check, the slowest axe scans with their DOM node
  counts). `--gallery` (`npm run app:a11y:gallery`) checks only the whole `/gallery` page: nightly in CI
  (`.github/workflows/app-a11y-nightly.yml`), because the pull request run checks the gallery as its parts
  (`apps/web/src/gallery-parts.ts`, read here so a new part is scanned automatically).
- CI (`.github/workflows/ci.yml`): the `changes` job decides whether anything the app is built from changed (apps/web,
  apps/worker, apps/landing, packages, scripts, the lockfile, tsconfig, ci.yml; always true off pull requests, so every push
  to main runs it, and a deploy waits for that run); `app shard n/3` run the shards (the first also checks the landing page) only then, and `app` is the
  aggregate that passes when every shard passed or all were skipped. `app` is the required check: keep its name. The
  nightly `app a11y, nightly full run` (`app-a11y-nightly.yml`) runs everything unsharded plus the whole gallery page on main.
- A new page or state: add it to `pages`/`interactions` in `app-a11y.mjs`; the split follows.
- `security-check*`, `public-demo-check*`: the deployed-site checks (unit tests beside them); `smoke-local.mjs`: the
  local-API smoke run; `import/`: the one-time history import (`docs/import.md`).
- `revert-rate.mjs` (`npm run revert-rate`, logic and definitions in `revert-rate-lib.ts`): the share of `feat` commits on
  main in the last 30 and 90 days that a revert or a `fix` on the same files followed within 14 days. Needs git history
  (it says so on a shallow clone; CI's `static checks` job checks out the full history and prints the table in the job summary,
  reporting only). Tasks agents could not land are logged in `docs/IMPOSSIBLE.md`.
- `release.mjs` (logic in `release-lib.ts`): the deploy workflow's version, release notes and wait for main's checks. A
  required check added to main's ruleset goes in `REQUIRED_CHECKS` too, unless it runs on pull requests only.
- Repo checks that run in `npm test`: `claude-md.test.ts` (every CLAUDE.md: ≤50 lines, no history words, no repeated
  lines, named files and `npm run` scripts exist), `card-counts.test.ts` (no new typed dashboard card counts: a ratchet),
  `tracked-files.test.ts` (no committed node_modules, dist or symlink), `stale-build-lib.ts` (`app-a11y.mjs` refuses a
  build older than the code; `APP_A11Y_ALLOW_STALE=1` skips it).
