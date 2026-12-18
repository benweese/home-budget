# Monthly recap

"How did last month go, and who spent it?" in one view: a month's spending set against the average of the six months before it,
by envelope, by store and by owner, with plain sentences. The numbers and the sentences are made in `packages/core`
(`recap/`); the page that draws them is **Monthly recap** in the app, and Discord says the same thing with `/recap` and a post
on the 1st of the month.

There is **no AI** in it. Every figure and every sentence is made by plain, tested rules from the household's own entries. The
rules are MR-410 to MR-417 in [Money rules](./money-rules#monthly-recap).

## Where it lives

- **The page** is **Monthly recap**, a row on the **Account** page (under Settings and help) for both people. It is not in the
  sidebar or the phone's tab bar, and no other page links to it.
- **Two pickers** (native selects) come first: **Month** (the last twelve months with history, this one marked "so far") and
  **Whose spending** (Everyone, each person, or the Household). Picking one person limits every section to them, and says who
  next to their avatar.
- **In order:** the month in a sentence and three figures (spent, the average, purchases); **By envelope**; **By store**;
  **Flex**; **Who spent it**; and a short note on what the recap can't say.
- **States:** loading, an error with Try again (the pickers stay), no history for the month, nothing spent, a month still going
  ("so far", set against the same days of each earlier month), a history that began part-way through the month, and not
  enough earlier months to set it against an average.
- **Money is only drawn through the money component** (spending is money out, with its minus), never with colour alone, and
  there are no charts: every figure is written, and "who spent it" is a list with each person's amount, share and change in words.
- **The Worker** answers `GET /api/recap?month=YYYY-MM&owner=<id>` (either role, read-only, nothing is written or logged). A month
  that is not `YYYY-MM`, one that has not started, an owner that is neither a person in the household nor `household`, or any
  other query is a 400; with no `month` it is last month and with no `owner` it is everyone. The Worker reads the entries from
  seven months before the month, hides what the viewer may not read the way Insights does, and core does every sum.

## What it compares with

The month is set against the **average of the six months before it** that the history covers from their first day. A month the
history began part-way through is left out, and an average needs at least two months. With fewer, the page shows the month on its
own and says so ("Not enough earlier months to compare"). The label says how many months it is made of ("6-month average",
"3-month average"). Every row has its **own** average: an envelope against its own six months, a store against its own, a person
against their own.

For the month still going, everything covers the days so far, and the average covers the same days of each earlier month, so the
10th is never set against a whole month.

## What counts

The same as [Insights](./insights): money out, on the day it was spent, up to today. Paychecks and other money in, transfers
and money movements (the trust, savings, family-loan lines, the mortgage set-aside) and money a fund gives back are not
spending. A purchase split across envelopes counts in each. The money no envelope took is **Flex**, apart from the envelopes, so
the envelopes and Flex add up to the month. A store is the name the [Aliases](./aliases-page) table gives the bank line, and
the ten biggest are named; the rest are added up as "other stores".

## Who spent it

Each purchase belongs to one owner: a person, or the household. The owner follows the same rules everywhere else (set by hand, the
alias's usual owner, the card rules). The recap adds up each owner's spending, their share of the month, and their change against
their own average.

**What it can't say.** It can't split by card. An entry keeps its owner, not the card it was paid with, and the owner already
follows the card rules, so a card shows up only through its owner. The page says so.

## Privacy

The figures are the same for both people; what is named is not. Another person's private envelope shows its amount, share and
average under the name **Private**, and nothing else about it. A purchase the viewer may not read (someone else ticked it Private,
or it is in another person's private envelope) is counted in the totals and in a **Private purchases** row, and its store is never
named. It is counted under its owner in "who spent it": the amount shows, the name does not. A sentence that names a person is
left off the page (a person is named on screen only next to their avatar); Discord and the same sentences in the API name them.

## In Discord

- **`/recap [month] [who]`** answers at once in the shared household view. `month` is a month's name ("november", "nov 2025") or
  `2026-11`; left out, it is last month. `who` is a person's name, `household` or `everyone`. A month or name it can't read is a
  private line to the one who asked, never a guess. Another person's private envelope reads "Private" with its amount, and a
  Private purchase is never named. See [Discord bot](./discord-bot).
- **The monthly post:** on the **1st of each month**, from 08:00 household time (an hour after the morning brief; it is given up at
  noon), one message goes to the same channel as the morning brief with last month's recap. It is on whenever
  `DISCORD_WEBHOOK_URL` is set, like the brief. It is sent once (the audit line `monthly-recap@<month>` is written only after Discord
  took it), and says nothing for a month with no history or nothing spent. Like the brief, and unlike the older job notices (counts
  and words only), it has real amounts, mentions no one and fits in the webhook's 1800 characters.

## Limits

- It reads no clock and no database: the Worker or a test passes in the moment, the time zone, the entries and the people.
- The month picker offers twelve months; `GET /api/recap` takes any month the history covers.
- Bob has no recap question of his own yet; ask `/recap`, or open the page.

See also [Insights widgets](./insights), [Year in review](./year-review) and [Money rules](./money-rules#monthly-recap).
