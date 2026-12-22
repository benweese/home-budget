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

[MR-488 to MR-492](./money-rules#christmas) have the rules and worked examples: a gift and its cost (MR-488), budget against what was
bought (MR-489), the days and gifts bought (MR-490), closing a year (MR-491) and who changes what (MR-492).

## The page

Christmas is in the sidebar after Savings plans, for the admin and the member alike. From the top:

- **The days and the count**: how many days till Christmas and how many gifts are bought, in words, never only a bar or a colour.
- **Budget and spending**: one card for each buyer (Santa, Family, Fund, Secret Santa) and one for all together. Each says what is bought, the
  budget and what is left, or how far over, in words. A buyer over budget is a quiet heads-up, not an error. **Set a budget** is a small form
  under the cards.
- **Gifts**, grouped by who they are for. **Add a gift** opens the form in the page (no pop-up). A gift has **Mark bought**, **Change** and
  **Remove**; Remove asks first and puts focus on **Keep it**.
- **Removed or archived** lists what no longer counts, to read.
- **Close this year** (admin only) asks first, then makes the year read-only. A closed year shows who closed it and when, and no buttons.
- Every mistake is named on its own field, with a summary that takes focus. A saved change or a refusal is said in a status box that takes
  focus. If the list can't be read again after a save, a note says it may be out of date and offers **Read it again**.

## Where it lives

- `packages/core`: `christmas.ts` (the form and write checks, `daysUntilChristmas`, `christmasPage`) and `christmas-wire.ts` (the shapes that
  cross the wire).
- `apps/worker`: tables `christmas_gifts`, `christmas_budgets` and `christmas_seasons` (migration `0054_christmas.sql`, with triggers that
  refuse a delete or a replace and keep a closed year read-only), routes `GET /api/christmas`, `POST /api/christmas/gifts`,
  `POST /api/christmas/gifts/:id/remove`, `PUT /api/christmas/budgets` and `POST /api/christmas/close` (admin).
- `apps/web`: `pages/christmas/` (the controller, the pure view and the words), the gallery's Christmas states, and the data source's `christmas`, `saveChristmasGift`, `removeChristmasGift`, `setChristmasBudget` and `closeChristmasYear`
  (mock: `?christmas=list|empty|over|closed`).

## Known limits

- Version 1 is the list, the budgets and the close. Not built yet: receipts (scanned or emailed, with extraction), the fund summary PDF,
  the document backup, importing the older trackers, and flags for a fund charge with no receipt.
- The "#xmas" tag's total is not shown next to the budgets: the page counts the gifts you mark bought, not the Ledger's lines.
- A Fund gift only names its fund; the page does not move or check that fund's money.
- A year's budget can be changed (also to $0.00) but not cleared, and a closed year cannot be reopened.
- The Worker's demo data has no Christmas rows: a fresh database starts with an empty list.
