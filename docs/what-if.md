# What if

A page to try changes without saving anything: skip a bill, move one, a raise, a job loss, all income stopping, a new expense, a one-off. The balance
line for the next 90 days moves as you add and remove changes, and the page says in plain words what moved. It is at `/what-if`,
named **What if** in the sidebar (on a phone, in the Menu's list), and both the admin and the member use it. The rules are
[MR-251 to MR-255](./money-rules); the reasons for the shape are in [ADR 0034](./adr/0034-what-if-is-a-copy-of-the-forecast) and [ADR 0035](./adr/0035-what-if-runway-follows-the-scenario-links-and-cuts).

## In plain words

- **Add a change** from the list: _Skip a bill_ (the next one, or every one in the 90 days), _Move a bill to another day_, _A raise_
  (a percent, or dollars on each paycheck, for everyone or one person, from a day), _Someone loses their job_ (that person's pay
  stops on a day), _All income stops_ (every paycheck, for everyone, from a day), _A new regular expense or income_ (every week, every 2 weeks or every month) and _A one-time expense or income_.
- **They stack.** Each change is tried on what the ones before it left, up to 12 at once. **Remove** takes one back out, and
  **Remove every change** starts over. Each change says what it did ("$294.00 more over the 90 days"), or why it did nothing
  ("Nothing to change: no paycheck of Gomez's falls on or after Thu, Dec 3").
- **What changes** shows the lowest balance and its day, the first day the account goes below zero and how many days it does,
  the balance on the last day, and the runway, side by side for _Now_ and _With your changes_, in a few plain sentences, and as a
  chart (dashed for now, solid with your changes) with every day's number behind _Show the numbers_.
- **Nothing is saved.** The changes live in the page and go when you leave it. No balance, envelope, forecast or "Can I spend this?"
  answer is changed by one.

## Runway

How long would the bank balance last? It follows the changes on the list. The money going out is everything the forecast takes out
over its 90 days (bills, planned charges, the Escrow transfers and envelope reserves) and the income that still arrives is
everything it brings in; the difference, averaged to a week, is the net burn, and the runway is the bank balance divided by that,
rounded down. Zero or below is 0 weeks; when the income covers what goes out there is no end. So a raise, a skipped bill or a cut
makes it longer, one person's job loss keeps the other's paychecks, and **All income stops** shows what happens with none (the old
"if income stopped" number). The page's last row shows the runway now and with your changes. It is
`runwayWeeks({ balanceCents, outflowCents, days, incomeCents? })` in `packages/core/src/what-if.ts` (`incomeCents` is optional and
defaults to 0, the old no-income question, so a caller that predates it is unchanged) and `forecastRunway(forecast, { countIncome? })`,
pure functions other pages can reuse.

## Ways to cut

Below the changes the page lists **Ways to cut**: what core finds among your subscriptions, variable bills, flex spending, big fixed
bills (a hundred dollars or more each time) and weekly envelopes, for the changes on the list, biggest saving first (MR-253). Never
the mortgage, Escrow, loans, debt and payoffs, rent or a lease, savings, investing, retirement or funds, a paycheck or a transfer
(an item is left alone when a word of its name starts with or contains one of those stems, with accents and camelCase read, so a few
harmless items are missed on purpose: better a missed cut than offering the mortgage). Each says what it saves over the 90 days, about a month
and what the runway would be; **Add to what if** puts it on the list as a change you can remove. When the changes send the balance
below zero it also names the smallest set that gets it back to zero or more and offers one button for the set; when even every cut
that helps leaves a gap it says so plainly and by how much (MR-254). The search runs over the 40 candidates that save the most, not
only the 12 shown (a chosen cut outside the 12 is listed too), and goes round again while a pass still adds a cut. With no shortfall it says nothing has to be cut, and with
nothing to cut it says why. Nothing is saved, and nothing is worded by a model.

## Ask Bob, with no model

Bob answers these kinds of question from the same numbers, in the app and in Discord, with no model and no cost
(`parseWhatIfQuestion`, `answerWhatIfQuestion`, [Bob](./bob)):

- "What if we get a 5% raise?" (also a dollar amount, one person by name, "I", or two names)
- "What if Morticia loses her job?" ("we both lose our jobs" is all income stopping, "what if our income stops")
- "How long would we last?" says the runway as things stand and with all income stopped; "how long would we last without income" or "if
  we lost our jobs" asks for the second only
- "What can we cut to stay afloat?", "what can we cut if Morticia loses her job" (a raise, a job loss or all income stopping, said in
  the question, is the scenario the cuts are worked out on; with none it is the next 90 days as they are)

The question has to fit whole: a day, a second change or a raise with no size goes on the usual way. In Discord "I" isn't read
(the server is one shared viewer), but a name is. Like the spend check, a question that fits the grammar takes one of the 300 direct questions a day, whether or not the answer can then be
worked out: a cuts question that names someone or something the household doesn't have takes its place, then goes on to the model.
Bob doesn't remember the last question, so a cuts question names its own change.

**A link to the page.** A what-if answer carries a link, "Open in What if" (a native link, a 44 pixel target), to `/what-if` with the
changes in its address (`/what-if?raise=5`, `/what-if?loss=morticia&cut=lair`); a cuts answer carries the suggested cuts too, so the
page opens with them loaded. The page reads the address once, when it opens, then takes the changes out of the address bar (it keeps
`as` and `mock`), and links inside the app never carry them, so a change you remove stays removed when you leave the page and come back; with the same checks as its own form: unknown parts are
ignored, no more than 12 changes, and the changes are on the list like any other and can be removed. The address holds only ids,
days and numbers, never a name or something you typed (MR-255). In Discord the reply ends with the same link as a path inside the app
(``Open in What if: `/what-if?raise=5` ``, the path in backticks so underscores are not read as italics).

## How it is built

- **Core** (`packages/core/src/what-if.ts`): `whatIf(input, scenarios)` builds the baseline with `buildForecast`, tries the scenarios
  on a copy of its lines and adds the balance up again; `whatIfProblem` checks a form's scenario; `whatIfBills`,
  `parsePercentText`, `runwayWeeks`, `forecastRunway`, `runwayWords`. `forecast.ts` is not changed. `what-if-cuts.ts` ranks the cuts
  (`whatIfCuts`), `what-if-query.ts` is the address codec (`scenariosFromQuery`, `scenariosToQuery`, `whatIfPath`). Bob's reading is in
  `packages/core/src/bob/what-if-question.ts` and `what-if-answer.ts` (`whatIfAnswer` words the answer and builds the link).
- **Page** (`apps/web/src/pages/what-if/`): `createWhatIfController` reads only `source.partnerSnapshot()` (the forecast "Can I spend
  this?" reads) and keeps the changes in signals; `WhatIfView` and `WaysToCut` are pure so `/gallery` (part `whatif`) shows every state.
- **Worker:** no new route and no table. Only Bob's question handling (`apps/worker/src/bob/ask.ts`, unchanged in shape) and the Discord
  reply (`discord/ask-bob.ts`, which adds the link line) changed.

## Known limits

- A person's paycheck is found by the recurring item's owner, or else by their name in the item's name; a paycheck with neither
  belongs to nobody, so a job loss never takes it (all income stopping does).
- The Escrow split's "Mortgage to trust" transfers stay as they are when a job loss removes the paycheck they come from.
- A raise is on the paycheck lines the forecast already has; it never adds paychecks.
- The forecast's 90 days are all it looks at; a change after the last day has no effect on the page.
- The runway counts every line that brings money in, so a planned deposit counts as income.
- A cut is a fixed share (all of a subscription or a big bill, a quarter of a variable bill, flex item or envelope), not advice; and the
  set is greedy, so a smaller one may exist.
- The app has no setting for its public address, so Discord's link is the path inside the app, not a full address, and Discord shows it
  as plain text.
- Bob keeps no memory between questions, so "what can we cut" after "what if Morticia loses her job" needs the change said again.
- A link carries no new recurring item or one-off (they hold a name you typed), so a link back from the page doesn't exist.
