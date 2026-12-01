# packages/core/src/import

The pure part of the one-time history import (`docs/import.md`, ADR 0017). No files, no database, no clock: a read
`Workbook` comes in (the script's xlsx reader makes it) and plain values come out. Public repo: fictional data only.

- `workbook.ts` the cell/sheet/workbook shapes and address, date-serial and cents helpers. `grid.ts` reads a month tab
  (a day-per-column grid; summary rows found by formula, else the old fixed rows; fills and underline become marks).
  `tables.ts` reads the list tabs by header name. Every non-blank row ends loaded, rejected with a reason or left out
  with a reason; nothing disappears (the check adds the counts up).
- `plan.ts` `buildImportPlan` turns it all into the rows the app stores, using the app's own rules (merchants,
  owners, note tags, schedules). Never throws on bad data: a problem is a rejected row or a notice. Rows point at each
  other by position (`seq`, envelope ids `new:<tag>`); the script gives each run its own ids.
- `check.ts` the one-time check (counts, database read-back, day-by-day balances in cents). `review.ts` the review
  list. `compare.ts` the dry-run reconcile over the imported entries and the bank lines, against the Sheet's marks.
  `report.ts` their plain-words text. `bank-lines.ts` the bank lines CSV.
- Marks: dark fill = cleared, underline = added by reconcile, yellow = amount changed to the bank's (`statusOf`).
- Tests: small hand-built sheets in `packages/core/test/import`; the whole path on the fictional download in
  `packages/mocks/test/sheet-download.test.ts` (the download is built by `packages/mocks/src/sheet-download.ts`).
  Learn the layout from the download's structure, never copy a real sheet's names, amounts or words into a test.
