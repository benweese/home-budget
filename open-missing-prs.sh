#!/usr/bin/env bash
# Opens the two draft PRs that could not be opened overnight (the auto-mode classifier refused PR creation).
# Run it from a checkout of branch handoff/overnight, after reading handoff.html section 2:  bash open-missing-prs.sh
# Needs the gh CLI signed in. Both PRs are opened as drafts, assigned to benweese, with benweese asked to review.
set -euo pipefail
cd "$(dirname "$0")"
REPO=benweese/home-budget

open_pr() { # title head base body-file
  local n
  n=$(gh api "repos/$REPO/pulls" -f title="$1" -f head="$2" -f base="$3" -F body=@"$4" -F draft=true --jq .number)
  echo "opened https://github.com/$REPO/pull/$n ($2 into $3)"
  gh api "repos/$REPO/issues/$n/assignees" -f 'assignees[]=benweese' --silent || echo "  could not assign"
  gh api "repos/$REPO/pulls/$n/requested_reviewers" -f 'reviewers[]=benweese' --silent || echo "  could not request a review (fine if you are the author)"
}

open_pr 'docs: Phase 13 exit check and docs update' \
  docs/phase-13-exit feat/dashboard-view-model handoff-assets/pr-bodies/docs-phase13-exit.md
open_pr 'feat(web): data source backed by the local API, with the page write routes' \
  feat/api-data-source feat/dashboard-page handoff-assets/pr-bodies/api-data-source.md
