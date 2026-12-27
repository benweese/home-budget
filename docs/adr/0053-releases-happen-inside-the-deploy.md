# 0053. Releases happen inside the deploy, with no release PR

- **Status:** Accepted
- **Date:** 2026-12-27
- **Replaces:** the release-please part of [0008](./0008-squash-conventional-commits-release-please)

## Context

release-please kept a release PR (version bump and `CHANGELOG.md`) up to date after every merge, and each update ran the
whole CI again. A deploy could not start until that had finished, so most of the wait was spent testing a version number.

## Decision

- **No release PR.** The deploy workflow works out the version and notes from the squash titles since the last release
  (`scripts/release.mjs`): a breaking change bumps the major, `feat` the minor, and `fix`, `perf`, `revert` or `docs`
  the patch. Other types alone make no release.
- **main's own checks are the gate.** Every push to main runs everything a pull request can, Safari's engine and the
  accessibility shards included, and the deploy waits for `ci`, `app`, `docs`, `e2e` and `gitleaks` to pass on the
  commit it ships. This also covers merges whose pull request was behind main.
- **The release comes last.** A job of its own tags the deployed commit and publishes the GitHub Release, only after the
  deploy worked. It installs nothing, so the job that does never holds a write token.
- **The version is stamped on the runner** into `package.json`. The number in the repository is a placeholder, and
  `CHANGELOG.md` stops growing: release notes live on the GitHub Releases page.

## Consequences

- One button, no second test run, and no `RELEASE_PLEASE_TOKEN` to renew.
- A failed deploy leaves no release, so it is simply started again.
- A merge to main costs more runner time (free on a public repository).
- A new required check on main must also be added to `REQUIRED_CHECKS` in `scripts/release-lib.ts` to hold a deploy.
