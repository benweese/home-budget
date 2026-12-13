# What if

A page to try changes without saving anything: skip a bill, move one, a raise, a job loss, a new expense, a one-off. The balance
line for the next 90 days moves as you add and remove changes, and the page says in plain words what moved. It is at `/what-if`,
named **What if** in the sidebar (on a phone, in the Menu's list), and both the admin and the member use it. The rules are
[MR-251 and MR-252](./money-rules); the reasons for the shape are in [ADR 0034](./adr/0034-what-if-is-a-copy-of-the-forecast).

## In plain words

- **Add a change** from the list: _Skip a bill_ (the next one, or every one in the 90 days), _Move a bill to another day_, _A raise_
  (a percent, or dollars on each paycheck, for everyone or one person, from a day), _Someone loses their job_ (that person's pay
  stops on a day), _A new regular expense or income_ (every week, every 2 weeks or every month) and _A one-time expense or income_.
- **They stack.** Each change is tried on what the ones before it left, up to 12 at once. **Remove** takes one back out, and
  **Remove every change** starts over. Each change says what it did ("$294.00 more over the 90 days"), or why it did nothing
  ("Nothing to change: no paycheck of Gomez's falls on or after Thu, Dec 3").
- **What changes** shows the lowest balance and its day, the first day the account goes below zero and how many days it does,
  the balance on the last day, and the runway, side by side for _Now_ and _With your changes_, in a few plain sentences, and as a
  chart (dashed for now, solid with your changes) with every day's number behind _Show the numbers_.
- **Nothing is saved.** The changes live in the page and go when you leave it. No balance, envelope, forecast or "Can I spend this?"
  answer is changed by one.

## Runway

If income stopped today, how many whole weeks would the bank balance last? The money going out is everything the forecast takes
out over its 90 days (bills, planned charges, the Escrow transfers and envelope reserves), averaged to a week; the runway is the
bank balance divided by that, rounded down. Zero or below is 0 weeks; with nothing going out there is no end. A skipped bill or a
new expense changes it; a raise or a job loss doesn't, since no income is counted. It is `runwayWeeks({ balanceCents, outflowCents,
days })` in `packages/core/src/what-if.ts` (and `forecastRunway(forecast)`), a pure function other pages can reuse.

## Ask Bob, with no model

Bob answers three kinds of question from the same numbers, in the app and in Discord, with no model and no cost
(`parseWhatIfQuestion`, `answerWhatIfQuestion`, [Bob](./bob)):

- "What if we get a 5% raise?" (also a dollar amount, one person by name, "I", or two names)
- "What if Morticia loses her job?" ("we both lose our jobs", "I get laid off")
- "How long would we last?" ("what is our runway", "how many weeks could we last if income stopped")

The question has to fit whole: a day, a second change or a raise with no size goes on the usual way. In Discord "I" isn't read
(the server is one shared viewer), but a name is. Like the spend check, these count toward the 300 direct questions a day.

## How it is built

- **Core** (`packages/core/src/what-if.ts`): `whatIf(input, scenarios)` builds the baseline with `buildForecast`, tries the scenarios
  on a copy of its lines and adds the balance up again; `whatIfProblem` checks a form's scenario; `whatIfBills`,
  `parsePercentText`, `runwayWeeks`, `forecastRunway`, `runwayWords`. `forecast.ts` is not changed. Bob's reading is in
  `packages/core/src/bob/what-if-question.ts` and `what-if-answer.ts`.
- **Page** (`apps/web/src/pages/what-if/`): `createWhatIfController` reads only `source.partnerSnapshot()` (the forecast "Can I spend
  this?" reads) and keeps the changes in signals; `WhatIfView` is pure so `/gallery` (part `whatif`) shows every state.
- **Worker:** no new route and no table. Only Bob's question handling (`apps/worker/src/bob/ask.ts`) changed.

## Known limits

- A person's paycheck is found by the recurring item's owner, or else by their name in the item's name; a paycheck with neither
  belongs to nobody, so a job loss never takes it.
- The Escrow split's "Mortgage to trust" transfers stay as they are when a job loss removes the paycheck they come from.
- A raise is on the paycheck lines the forecast already has; it never adds paychecks.
- The forecast's 90 days are all it looks at; a change after the last day has no effect on the page.
