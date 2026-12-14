# Run 2026-12-13 progress

| Task | Status | PR | Branch |
|---|---|---|---|
| e2e CI uses same-named e2e branch | done | #292 | ci/e2e-matching-branch |
| Change/skip one planned date | done | #293 (+e2e #77) | feat/occurrence-edits |
| Changing bills + "update recurring?" + Discord /bill | done | #295 (+e2e #79), stacked on #293 | feat/bill-amount-prompt |
| Plan a borrow (+ Bob/Discord "can I borrow") | done | #302 (+e2e #84) | feat/plan-a-borrow |
| Notes on every transaction | done | #294 (+e2e #78) | feat/transaction-notes |
| Tag chips + tag totals | done | #297 (+e2e #81) | feat/tag-chips-totals |
| Price went up flag | done | #301 (+e2e #83) | feat/price-went-up |
| Overnight-6 drafts | untouched, no refresh | #271 #280 #285 #287 #288 #290 #291 | |

Next: one refresh pass right before Ben merges.

## Update 2026-12-14
Merged: #292, #293, #301, #294, #308, #302, #297, #295 (home-budget); e2e #77, #78, #83, #88.
Still to merge (e2e, ready): #79 (after #295), #81, #84.
Open for others: #309 must renumber its migration 0040 to 0041; overnight-6 drafts #271 #280 #285 #287 #288 #290 #291 untouched (#291 also uses 0038, renumber).
Decisions (Ben): one-time edit holds until the bank charge posts, then the posted charge wins; Member can ask the admin on a price flag; demo has the Gargoyle Gazette and Recently added rows.
