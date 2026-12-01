# Sheet compare

A local-only dev tool that answers one question: **does the app show the same numbers as the Google Sheet it replaces, on the
same day?** It never touches the Sheet, never uses the network, and never keeps your data.

```
Sheet (Budget Tools → Export snapshot)  →  one JSON file in Drive  →  download  →  npm run sheet:compare  →  a table
```

## Run it

1. In the Sheet, run the export menu item. It writes `budget-snapshot-<today>.json` into a Drive folder. Do it the **same day** you
   compare, right after a bank pull, so the bank's balance and the cleared marks agree.
2. Download the file to a folder **outside every repo** (for example your Downloads folder), then delete it from Drive.
3. From the repo root:

   ```sh
   npm run sheet:compare -- ~/Downloads/budget-snapshot-2026-12-03.json
   npm run sheet:compare -- ~/Downloads/budget-snapshot-2026-12-03.json --now 2026-12-03T21:00:00Z
   ```

   `--now` is the moment the app is run at (default: when the export was made). It has to fall on the export's own day in the
   household time zone: the Sheet's numbers are for that day only.

4. Read the table, then delete the file.

## Never commit an export

The file is **real data**: amounts, merchants, notes. Rules the tool enforces and the rules you keep:

- The tool refuses a file inside any git worktree, unless it sits under a `.private/` folder at the worktree's root **and** git
  ignores it (`.private/` is in `.gitignore`). Keep exports outside the repo anyway.
- Never paste the file or its table into an issue, a PR, a commit or chat. The table shows real amounts.
- Tests and docs use the fictional Addams household only (`packages/mocks`, `addamsSheetExport()`).

## Reading the table

```
Number                         Sheet       App         Diff (cents)  Result
Checking today                 $5,734.40   $5,734.40   0             PASS
Next payday                    Fri, Dec 4  Fri, Dec 4                PASS
Groceries left                 $127.60     $127.60     0             PASS
```

- **One row per number.** Money rows must match to the cent; dates, the verdict tone, yes/no and counts must match exactly.
- **Diff** is the app minus the Sheet, in cents. Words, dates and counts have no diff.
- **FAIL** rows list what is behind the number: for a balance, the bank's posted balance and the day's entries, recurring items
  nobody stands for, and envelope reserves; for an envelope, the charges counted; for the needs-a-note rows, the payments; for
  the pot, this month's pot entries.
- **N/A** means the number can't be worked out (the export has no bank balance). It is never a pass.
- The exit code is 0 only when **every** row passes. A bad file, another day or a file inside a repo exits 2.
- **Warnings print first**: whatever the export couldn't map (it lists them instead of guessing), plus anything the comparison
  couldn't map (an envelope part with no envelope, a Zelle payment the app doesn't count).

## What is compared

| Row                                               | The Sheet's number                                     | The app's number                                                        |
| ------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| Checking today                                    | today's end-of-day cell (pending and planned items in) | the forecast's end-of-day balance today, from the bank's posted balance |
| Scariest day, and its balance                     | the lowest end-of-day balance from today on            | the lowest forecast balance, cut off at the Sheet's last open month     |
| Verdict, days below zero                          | green / yellow / red from the days below zero          | good / tight / bad from the same count                                  |
| Next payday, its pay, its checks                  | the first payday after today                           | the forecast's first payday after today                                 |
| Each envelope's left amount                       | this week's amount, less spent, plus moves             | the envelope card (negative when over)                                  |
| Needs a note (dashboard, Partner's page)          | the Venmo payments with no note                        | the same list from both pages                                           |
| Mortgage pot, locked, locked until, escrow target | the Sheet's pot, lock window and escrow setting        | the dashboard's mortgage numbers                                        |

The Sheet only knows the months that have a tab, so the app's forecast is **cut off at the Sheet's last day** before the scariest
day, the verdict and the next payday are read, and a lock that ends after it reads as "no end date" on both sides.

How entries line up with recurring items: the Sheet writes recurring items into its grid, the app computes them. An entry whose
note names an item (same direction, on the item's day or up to a week after it, nearest first, longest item name first) stands
for that occurrence, so it counts once. An occurrence no entry stands for is counted by the app on its own, and shows up as a
difference: that is the point of the check.

## Known limits

- Only today can be compared. A past day would need that day's bank balance, which the Sheet doesn't keep.
- A cell with reconcile's "amount changed" fill is read as posted: the Sheet doesn't say whether the bank has posted it.
- Only the weekly envelopes exist in the Sheet, so custom, fund and private envelopes aren't compared.
- Savings and Owed to family aren't compared (typed by hand in the Sheet).
- The app has no Zelle: a Zelle line on the Sheet's needs-a-note list is reported as a warning, not counted.

## For developers

- The export's wire format is `sheetSnapshotSchema` in `packages/core/src/sheet-snapshot.ts` (Zod, strict, version 1): the contract
  with the Sheet's exporter. A field outside it is an error; a breaking change bumps `schemaVersion`.
- The comparison is `compareSheetToApp(export, now)` in `packages/core/src/sheet-compare.ts`: pure, golden-tested on the Addams
  export (`packages/mocks/src/sheet-export.ts`, all rows pass) and with one number or entry changed at a time (the right rows fail).
- `scripts/sheet-compare.mjs` only reads the file, asks git where it is, and prints.
