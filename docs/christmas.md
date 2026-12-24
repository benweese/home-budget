# Christmas

A gift list for each Christmas season (a year), with a budget for each buyer, the days left and how many gifts are bought. Beside it are a
Christmas card list and December plans. Both people read and edit an open year; the admin closes it. In the menu the page is **Christmas** (`/christmas`), after Savings plans.

## In plain words

- A **wish** (a gift) has a **recipient** (a name you type, or a group like Stockings) and an **item**. The rest is optional: any number of
  **links** (up to ten), **notes**, who is **buying** it (a buyer from the list), the **store**, a **gift budget**, a **real
  price** once bought, and for a Fund gift the **fund** it is paid from. It is ticked **bought** (with its day), **wrapped** and **sent**.
- **People** can be listed before they have any gifts, and removed while they have none.
- A **budget** is also one amount for each buyer, set on the page. **Spent** is the cost of the gifts you have bought (the real price if you
  typed one, else the gift's budget). Going over is only a heads-up: nothing is stopped.
- **Cards** are one list kept from year to year: who, **Email** or **Shipping**, an address or email, who it is from, a note and whether it
  has been **sent** this Christmas. An address is only shown to the two of you, and never written to the change history.
- **Plans** are things to do on a day of December, with an optional time and a **done** tick.
- The **buyers** start as Santa, Family, Fund and Secret Santa. The admin can **add** one, **rename** one, **remove** one and **restore** it,
  and give each a **Ledger tag**, on the page's **Buyers** section. Spent is then the larger of the bought gifts and the lines carrying the
  tag ([MR-530 to MR-532](./money-rules#christmas)). A removed buyer is not offered for anything new, and keeps what was recorded under it.
- **Closing a year** keeps the gifts you bought, archives the rest and makes the year read-only. Only the admin closes a year, and there is
  no reopening. Removing a gift archives it; nothing is ever deleted.

## Rules

[MR-491 to MR-498, MR-520, MR-521, MR-530 to MR-532, MR-560 and MR-561](./money-rules#christmas) have the rules and worked examples: a gift and its cost (MR-491), budget against what was
bought (MR-492), the days and gifts bought (MR-493), closing a year (MR-494), who changes what (MR-495), links (MR-496), the dashboard
(MR-497), people (MR-498), cards (MR-520), December plans (MR-521) and the buyer list (MR-560, MR-561).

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
- **Cards**: the counts (total, sent, to send), then each card with its **Sent** box, **Change** and **Remove**, and **Add a card**.
- **Plans**: plans under their day, each with a **Done** box, and **Add a plan**. The time uses the device's own picker.
- **Buyers**: each buyer's name, for the admin its Ledger tag with **Change** and **Remove** (which asks first), **Add a buyer**, and the
  removed buyers with **Restore**. A Member reads the names.
- Every mistake is named on its own field, with a summary that takes focus. A saved change or a refusal is said in a status box that takes
  focus (a tick keeps focus on its box). If the list can't be read again after a save, a note says it may be out of date and offers
  **Read it again**. A closed year shows when it was closed, and no buttons.

## Where it lives

- `packages/core`: `christmas.ts` (the form and write checks, `daysUntilChristmas`, `christmasPage`), `christmas-buyers.ts` (the buyer list and its checks), `christmas-tags.ts` (the tagged totals), `christmas-links.ts`, `christmas-lists.ts` and `christmas-wire.ts` (the shapes that
  cross the wire).
- `apps/worker`: tables `christmas_gifts`, `christmas_budgets`, `christmas_seasons`, `christmas_people`, `christmas_cards` and `christmas_plans` (migration `0060_christmas.sql`, with triggers that
  refuse a delete or a replace and keep a closed year read-only) and `christmas_buyers` (migration `0062_christmas_buyers.sql`, which
  seeds the four, copies names and tags saved in Settings before it, and rebuilds the gift, budget and card tables to point at it), routes `GET /api/christmas`, `POST /api/christmas/gifts`,
  `POST /api/christmas/gifts/:id/remove`, `PUT /api/christmas/budgets`, `POST /api/christmas/entries`,
  `POST /api/christmas/entries/:id/remove`, and for the admin `POST /api/christmas/close`, `POST /api/christmas/buyers` and
  `POST /api/christmas/buyers/:id/archive`.
- `apps/web`: `pages/christmas/` (the controller, the pure view and the words), the gallery's Christmas states, and the data source's `christmas`, `saveChristmasGift`, `removeChristmasGift`, `setChristmasBudget` and `closeChristmasYear`, `saveChristmasEntry`, `removeChristmasEntry`,
  `saveChristmasBuyer`, `setChristmasBuyerRemoved`
  (mock: `?christmas=list|empty|over|closed|tagged`).

## Known limits

- Version 1 is the gift list, the budgets, the close, the card list and the December plans. The app's [Receipts page](./receipts) keeps and reads receipts and its spending
  breakdown makes a PDF of a fund or a tag to send. A saved receipt can mark its gifts bought ([MR-507](./money-rules#receipts)); the
  Christmas page doesn't show which receipt a gift came from yet. Not built for Christmas: taking receipts by email, importing the older trackers, and flags for a fund charge with no receipt. The card list is typed in; nothing is imported.
- Links are checked for shape only; the page never fetches them.
- A card's address is free text: an email address is not checked, and nothing is emailed or printed.
- The change history lists these edits under "Other", not under a Christmas heading.
- A tagged line isn't tied to a gift: spent is the larger of the two totals, so tagged spending on one thing and a different bought gift
  show as the larger figure, not the sum. A buyer's name and tag as they are today are used for every
  year.
- Buyers are listed in the order they were added; they can't be reordered. A buyer added now is also offered in an older open year.
- A save warning about a look-alike tag (`#santo`) doesn't know the buyers' tags.
- A Fund gift only names its fund; the page does not move or check that fund's money.
- A year's budget can be changed (also to $0.00) but not cleared, and a closed year cannot be reopened.
- The Worker's demo data has no Christmas rows: a fresh database starts with an empty list.
