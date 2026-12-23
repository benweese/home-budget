# Christmas

A gift list for each Christmas season (a year), with a budget for each buyer, the days left and how many gifts are bought. Both people read
and edit an open year; the admin closes it. In the menu the page is **Christmas** (`/christmas`), after Savings plans.

## In plain words

- A **gift** has a **recipient** (a name you type), an **item**, a **planned price**, a **buyer** (Santa, Family, Fund or Secret Santa), a
  **bought** box with its day, an optional **real price**, an optional **note** and, for a Fund gift, the **fund** it is paid from.
- A **budget** is one amount for each buyer, set on the page. **Spent** is the cost of the gifts you have bought (the real price if you typed
  one, else the planned price). Going over a budget is only a heads-up: nothing is stopped.
- The page says **how many days till Christmas** (only for the Christmas that is next) and **how many gifts are bought** of all.
- **Closing a year** keeps the gifts you bought, archives the rest and makes the year read-only. Only the admin closes a year, and there is
  no reopening. Removing a gift archives it; nothing is ever deleted.

## Rules

[MR-491 to MR-495](./money-rules#christmas) have the rules and worked examples: a gift and its cost (MR-491), budget against what was
bought (MR-492), the days and gifts bought (MR-493), closing a year (MR-494) and who changes what (MR-495).

## Where it lives

- `packages/core`: `christmas.ts` (the form and write checks, `daysUntilChristmas`, `christmasPage`) and `christmas-wire.ts` (the shapes that
  cross the wire).
- `apps/worker`: tables `christmas_gifts`, `christmas_budgets` and `christmas_seasons` (migration `0060_christmas.sql`, with triggers that
  refuse a delete or a replace and keep a closed year read-only), routes `GET /api/christmas`, `POST /api/christmas/gifts`,
  `POST /api/christmas/gifts/:id/remove`, `PUT /api/christmas/budgets` and `POST /api/christmas/close` (admin).
- `apps/web`: the data source's `christmas`, `saveChristmasGift`, `removeChristmasGift`, `setChristmasBudget` and `closeChristmasYear`
  (mock: `?christmas=list|empty|over|closed`).

## Known limits

- Version 1 is the list, the budgets and the close. The app's [Receipts page](./receipts) keeps and reads receipts and its spending
  breakdown makes a PDF of a fund or a tag to send, but neither is tied to a gift yet. Not built for Christmas: attaching a receipt to a
  gift, taking receipts by email, importing the older trackers, and flags for a fund charge with no receipt.
- The "#xmas" tag's total is not shown next to the budgets: the page counts the gifts you mark bought, not the Ledger's lines.
- A Fund gift only names its fund; the page does not move or check that fund's money.
- A year's budget can be changed (also to $0.00) but not cleared, and a closed year cannot be reopened.
- The Worker's demo data has no Christmas rows: a fresh database starts with an empty list.
