# Planned costs

Things the household knows it will pay for, or would like to, written down ahead of time. The page is **Planned costs** in **Bills and dates**
(`/planned-costs`), for both the admin and a member. It is **not** on the "Can I spend this?" page, so Partner's simple answer stays simple.

## In plain words

Each planned cost has a **name**, an **amount**, a **day** or an **event** (or both), a **need or want**, and who added it.

- A **need** is money that has to go out, like a repair or tuition. With a day, it goes into the forecast on that day, so every page that
  reads the forecast (the Lynx Ledger, "Can I spend this?", the dashboard, the low-balance warning) already counts it. A need with only an
  event waits: it counts for nothing until it has a day.
- A **want** is something you would like. It never changes the forecast. It gets a **Can we afford it?** answer instead: **Yes**, **No**,
  **Ask** the admin, **Can't tell yet** (too far ahead for the forecast) or **Needs a day**. The answer uses the same check as "Can I spend
  this?", so the cushion in Settings is always the line. Old bank numbers always say Ask.
- Each want is checked **on its own**, as if it were the only one you bought. Two wants that each say Yes may not both fit.
- The **event** is a free-text name, like a sale it waits for. It is only a label for now.

The person who added a cost, and the admin, can **Change** or **Remove** it. Everyone else sees it without those buttons. Remove asks
first, and the row is kept in the history; it just leaves the list and the forecast. The list holds at most 100 planned costs.

## Rules

[MR-430 to MR-435](./money-rules#planned-costs) have the rules and worked examples: what a planned cost is and which kind feeds the
forecast (MR-430), who may change one (MR-431), the want's answer (MR-432), what a form accepts (MR-433), what the page shows (MR-434) and
the low-balance warning (MR-435).

## Where it lives

- `packages/core`: `planned-costs.ts` (the form and write checks, `wantAnswer`, `plannedCostsPage`), `planned-wire.ts` (the shapes that
  cross the wire) and, in `forecast.ts`, the `plannedCosts` input and its `planned-cost` line.
- `apps/worker`: table `planned_costs` (migration `0046_planned_costs.sql`, with triggers that refuse a delete or a replace and keep the
  id, who added it and the archive day from changing), routes `GET /api/planned-costs`, `POST /api/planned-costs` and
  `POST /api/planned-costs/:id/remove`. Writes are checked by the same core functions as the page, repeat nothing for the same request id,
  and write one audit line.
- `apps/web`: `pages/planned/` and the gallery states (`/gallery?part=planned`). The demo (`?planned=list|empty`) has six fictional costs.
