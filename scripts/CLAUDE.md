# scripts

Shared checks that run against a served site (not part of the unit tests). Read the header comment of the file you change.

- `a11y-check.mjs`: the shared accessibility run (axe at desktop + iPhone widths, 44px targets, CSP, largest text, forced
  colours). Used by `docs/scripts/axe.mjs` and `app-a11y.mjs`. Same assertions for every page state; only HOW it runs is
  tuned: `site.concurrency` page states at once (output stays in list order) and `site.shard` (`{ index, count }`: the
  n-th page or interaction, by position, modulo `count`; each is in exactly one shard with all its checks). Shard 1 also
  runs the once-only checks (base styles; in `app-a11y.mjs` also the SPA fallback, API reachable and installable).
- `app-a11y.mjs` (`npm run app:a11y`): starts `wrangler dev` and checks every page and interaction of the app. Needs
  `npm run app:build` first. Knobs: `APP_A11Y_PORT` (default 8799; one per worktree), `APP_A11Y_SHARD=<n>/<count>`,
  `APP_A11Y_CONCURRENCY` (default 3), `A11Y_TIMING=1` (time per kind of check, the slowest axe scans with their DOM node
  counts). `--gallery` (`npm run app:a11y:gallery`) checks only the whole `/gallery` page: nightly in CI
  (`.github/workflows/app-a11y-gallery.yml`), because the pull request run checks the gallery as its parts
  (`apps/web/src/gallery-parts.ts`, read here so a new part is scanned automatically).
- CI (`.github/workflows/ci.yml`): the `app a11y (n/4)` matrix runs the shards, `landing` the landing page, and `app` is
  the aggregate that needs both. `app` is the required check: keep its name. Add a shard (matrix entry and the `/4`)
  when one passes about 8 minutes; check with `A11Y_TIMING=1`.
- A new page or state: add it to `pages`/`interactions` in `app-a11y.mjs` as before; the split follows.
- `security-check*`, `public-demo-check*`: the deployed-site checks (unit tests beside them); `smoke-local.mjs`: the
  local-API smoke run; `import/`: the one-time history import (`docs/import.md`).
