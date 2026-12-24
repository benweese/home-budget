# Christmas

A gift list for each Christmas season (a year), with a budget for each buyer, the days left and how many gifts are bought. Both people read
and edit an open year; the admin closes it. In the menu the page is **Christmas** (`/christmas`), after Savings plans.

## In plain words

- A **wish** (a gift) has a **recipient** (a name you type, or a group like Stockings) and an **item**. The rest is optional: any number of
  **links** (up to ten), **notes**, who is **buying** it (Santa, Family, Fund or Secret Santa), the **store**, a **gift budget**, a **real
  price** once bought, and for a Fund gift the **fund** it is paid from. It is ticked **bought** (with its day), **wrapped** and **sent**.
- **People** can be listed before they have any gifts, and removed while they have none.
- A **budget** is also one amount for each buyer, set on the page. **Spent** is the cost of the gifts you have bought (the real price if you
  typed one, else the gift's budget). Going over is only a heads-up: nothing is stopped.
- **Closing a year** keeps the gifts you bought, archives the rest and makes the year read-only. Only the admin closes a year, and there is
  no reopening. Removing a gift archives it; nothing is ever deleted.

## Rules

[MR-491 to MR-498](./money-rules#christmas) have the rules and worked examples: a gift and its cost (MR-491), budget against what was
bought (MR-492), the days and gifts bought (MR-493), closing a year (MR-494), who changes what (MR-495), links (MR-496), the dashboard
(MR-497) and people (MR-498).

## The page

Christmas is in the sidebar after Savings plans, for the admin and the member alike. It opens on the dashboard; buttons at the top switch
between the sections (no other page is linked), and a year picker shows older years.

- **Dashboard**: days till Christmas, total budget (the gift budgets added up), total spent, left or over, gifts bought and wrapped; a
  budget-against-actual column chart and a spending-by-buyer chart, each with its figures written out; one card for each buyer's budget with
  **Set a budget**; and (admin only) **Close this year**, which asks first.
- **Wishlist**: gifts grouped by person, with a **Show** filter and **Add a person**. **Add a gift** opens the form in the page (no pop-up).
  Each gift shows its links (named by their host, opening in a new tab) and has **Mark bought**, **Change** and **Remove**; Remove asks first
  and puts focus on **Keep it**. **Removed or archived** lists what no longer counts, to read.
- **Shop and wrap**: the same gifts as a checklist with store, buyer and day bought, budget against actual said in words ("Over by $6.00",
  "Under by $5.00") and the **Bought**, **Wrapped** and **Sent** boxes.
- Every mistake is named on its own field, with a summary that takes focus. A saved change or a refusal is said in a status box that takes
  focus (a tick keeps focus on its box). If the list can't be read again after a save, a note says it may be out of date and offers
  **Read it again**. A closed year shows when it was closed, and no buttons.

## Where it lives

- `packages/core`: `christmas.ts` (the form and write checks, `daysUntilChristmas`, `christmasPage`), `christmas-links.ts`, `christmas-lists.ts` and `christmas-wire.ts` (the shapes that
  cross the wire).
- `apps/worker`: tables `christmas_gifts`, `christmas_budgets`, `christmas_seasons` and `christmas_people` (migration `0060_christmas.sql`, with triggers that
  refuse a delete or a replace and keep a closed year read-only), routes `GET /api/christmas`, `POST /api/christmas/gifts`,
  `POST /api/christmas/gifts/:id/remove`, `PUT /api/christmas/budgets`, `POST /api/christmas/entries`,
  `POST /api/christmas/entries/:id/remove` and `POST /api/christmas/close` (admin).
- `apps/web`: `pages/christmas/` (the controller, the pure view and the words), the gallery's Christmas states, and the data source's `christmas`, `saveChristmasGift`, `removeChristmasGift`, `setChristmasBudget` and `closeChristmasYear`, `saveChristmasEntry`, `removeChristmasEntry`
  (mock: `?christmas=list|empty|over|closed`).

## Known limits

- Version 1 is the list, the budgets and the close. The app's [Receipts page](./receipts) keeps and reads receipts and its spending
  breakdown makes a PDF of a fund or a tag to send. A saved receipt can mark its gifts bought ([MR-507](./money-rules#receipts)); the
  Christmas page doesn't show which receipt a gift came from yet. Not built for Christmas: taking receipts by email, importing the older trackers, and flags for a fund charge with no receipt.
- Links are checked for shape only; the page never fetches them.
- The "#xmas" tag's total is not shown next to the budgets: the page counts the gifts you mark bought, not the Ledger's lines.
- A Fund gift only names its fund; the page does not move or check that fund's money.
- A year's budget can be changed (also to $0.00) but not cleared, and a closed year cannot be reopened.
- The Worker's demo data has no Christmas rows: a fresh database starts with an empty list.
