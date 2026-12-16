# The Bill calendar

A month at a glance: what is due each day, what comes in, and where the balance ends the day. It is at `/bill-calendar`, named
**Bill calendar** in the "Switch page" list (on a phone it is in the Menu panel; the bottom bar keeps its four pages and the
Menu), and both the admin and the member use it. It reads the same forecast as the dashboard and the Lynx Ledger, so it never
works out a balance of its own.

## In plain words

- **The month** shows the bills due each day (money out, in red with a minus), the money coming in (green), and the balance
  at the end of that day. A day whose balance is **under the cushion** or **below zero** says so in words with an icon, never
  by colour alone. The month's card adds up the bills due, the money in, and names the lowest day.
- **Previous month** and **Next month** step through the months. You can't go back before the current month (days before
  today are in the Lynx Ledger); you can go forward to the first month the forecast doesn't reach.
- **The forecast covers 90 days from today.** A month that ends past that says so and shows no bills or balances for the
  later days, and a month wholly past it shows only the note. Nothing is guessed.
- **A private bill** shows its day and amount as "Private bill", with no name, as in the morning brief. A member sees what
  Partner's page may show.
- **A balance can fall on a day with no bill**, because an envelope's money is set aside that day. The balance is the
  forecast's, bills or not.

## How it looks

- Wide (the page at least 64 text-widths): a table, one column per weekday, a row per week, today outlined and marked
  "Today".
- Narrower, and at large text: a list of weeks, each a list of days, only the days the forecast covers. It holds at 320px and
  at 300% text without scrolling sideways.

## How it is built

- **Core** (`packages/core/src/bill-calendar.ts`): `billCalendar(snapshot, now, month?)` on `upcomingBills`; see
  [core modules](./dev/core-modules). No money rule: it lays out forecast facts.
- **Web** (`apps/web/src/pages/bill-calendar/`): reads Partner's snapshot through the data source (no new endpoint); the
  gallery has every state (`g-bill-calendar`). See [web pages](./dev/web-pages).
- **Tests**: core unit tests with a mutation sweep, a golden over the Addams household (`packages/mocks`), component tests
  in Chromium (both layouts, every level, private, beyond the forecast, 320px and 300% text) and the end-to-end spec in
  home-budget-e2e.
