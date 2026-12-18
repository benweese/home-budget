# Sale events

A **sale event** is a one-off sale with its own budget: Black Friday, a garden sale, a closing-down clearance. You give it a name,
a first and a last day and a budget, and every purchase you tag with its word draws the budget down. The page says in words how
much is left, and once the sale is over it tells you what was left over.

It lives on the **Envelopes** page, in a section called **Sale events** under the envelopes. Everyone signed in can read it.
**Only the admin adds or changes a sale event.**

## In plain words

- **Add a sale event** (admin): the name, the **word** to tag purchases with (letters and hyphens, like `black-friday`), the first day,
  the last day (a sale runs at most 60 days) and the budget.
- **Tag a purchase** with the word, the way you tag anything: write `#black-friday` in its note, or tick the sale under **Tags** in
  the Add and Edit forms. A purchase counts when it is dated on one of the sale's days. A refund tagged the same way gives money back
  to the budget. Nothing about the purchase changes: it still draws on its envelope exactly as before.
- **Read it:** each sale says whether it is coming ("Starts Sat, Dec 5"), on now ("On now, ends Mon, Dec 7") or closed, then
  "$75.00 left of $150.00" with a bar.
- **Over budget** is a heads-up, never a stop: "Over budget by $15.00. Nothing is stopped; this is only a heads-up."
- **Closed** happens by itself the day after the last day. The section then reports the **leftover**: "Closed with $132.00 left over."
- The **word never changes** once saved, because notes already use it. You can use the same word again next year, as long as the
  days don't overlap. A word that already means something (an envelope, a fund, a person, `#none`, or a tag on the list) can't be a
  sale's word.
- A **Private** purchase counts only for the person who can read it, so the two of you can see different figures for one sale.

## Rules

[MR-380 to MR-383](./money-rules#sale-events) have the rules and worked examples: what an event is and what its word can be
(MR-380), what draws a budget down and when it is on (MR-381), what is left in words (MR-382) and who sees and changes it (MR-383).

## Where it lives

- `packages/core`: `sale-events.ts` (the view model, the spend, the checks) and `sale-events-wire.ts` (the shapes that cross the wire).
- `apps/worker`: table `sale_events` (migration `0047_sale_events.sql`, with triggers that keep a row from being deleted or
  replaced and its word from changing), routes `GET /api/sale-events` (everyone) and `POST /api/sale-events` (admin), and the
  sale events on now or coming join `GET /api/tags` so the pickers and the Ledger's chips offer them. A write is checked by the same
  core function as the page, repeats nothing for the same request id, and writes one audit line.
- `apps/web`: `pages/envelopes/SaleEvents.tsx` and its controller, words and sheet, and the gallery states (`/gallery?part=sales`).
  The demo (`?sales=list|empty`) has four fictional sales.
