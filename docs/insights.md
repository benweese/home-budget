# Insights widgets

"Where is the money going?" on the [dashboard](./dashboard), without opening anything. Insights is not a page: it is five
widgets, each a card that can be added, hidden, moved and resized like any other (see [Editing the
dashboard](./dashboard#editing-the-dashboard)). Admin and Member both have them; the Member's are made from what the
Member is allowed to see.

There is **no AI** in them. Every figure and every sentence is made by plain, tested rules in `packages/core`
(`insights/`) from the household's own entries. The rules are MR-230 in [Money rules](./money-rules#insights).

## The six widgets

| Widget                       | Id                    | What it shows                                                                               | Starts on for         |
| ---------------------------- | --------------------- | ------------------------------------------------------------------------------------------- | --------------------- |
| **Highlights**               | `insights-highlights` | Three to five plain sentences: what changed, what rose most, the biggest store and envelope | Both people           |
| **This month vs last month** | `insights-month`      | This month's days so far against the same days of last month, and last month's whole figure | Nobody (Hidden cards) |
| **Spend by envelope**        | `insights-envelopes`  | Each envelope's spending this month, its change on last month and its share                 | Nobody                |
| **Top stores**               | `insights-stores`     | The five biggest stores this month, and over the last three months                          | Nobody                |
| **Last few months**          | `insights-trend`      | The total of each month, then each envelope month by month                                  | Nobody                |
| **Tag totals**               | `insights-tags`       | This month's lines per tag on the tag list, money out and in, and a Private row (MR-276)    | Nobody                |

Both people start with Highlights; the other five are under **Hidden cards** while you are editing (see [Editing the dashboard](./dashboard#editing-the-dashboard)). A page with none of them on never asks for
them.

## What counts as spending

Money out, on the day it was spent, up to today. Money in, transfers and money movements (the trust, savings, family-loan
lines, the mortgage set-aside) and money given back by a fund are not spending. A fund's own spending is, and its row says
"(a fund)". A purchase is counted in the envelopes it was split across; what no envelope takes is the **No envelope** row.
Months are calendar months in the household's time zone. A store is the name the [Aliases](./aliases-page) table gives the
bank line ("Graveside Grocer"), so one shop under three bank spellings is one row.

## What each state looks like

Every widget has the same four states, and each is on `/gallery` (part `insights`):

- **Loading:** "Loading…" in a polite status box.
- **Couldn't load:** what failed in words and a **Try again** button. Pressing it reads again for all the Insights
  widgets, and focus goes to the status box of the widget whose button it was.
- **Not enough history yet:** nothing has been spent in the months looked at. It says what to do (check back after the
  next bank check, or add a charge in the Lynx Ledger). Never a made-up comparison.
- **Figures.** With only one month on record (or a first month that began part-way through) the widgets say so and show
  that month alone, instead of comparing it with a month that isn't whole.

## Private envelopes and purchases

The totals are the same for both people; what is **named** is not. Another person's private envelope is a row called
**Private** with its amount, and nothing else about it (not even whether it is a fund). A purchase in it, or one that someone else ticked Private, is counted but never named:
"Private purchases" in the store lists, and "Private purchases, names hidden: −$54.00" beside the top-stores lists. What the
person made private themselves is named to them. The Worker does the hiding before anything is sent, so a Member cannot
read another person's private name by asking for it.

## How it reads, and how it fits

- **The amount is always written.** A bar is a picture of a number that is written beside it ("−$81.00", money out in red
  with the minus sign, in the app's `Money` component), never colour alone. The bar is hidden from a screen reader; the
  list reads name, amount and what changed. The bars are a CSS width, with no animation and no canvas.
- **It fits.** Each card is a size container: from 36rem wide a bar sits on its name's line and the two store lists sit side
  by side; narrower, they stack; under 18rem (a very narrow cell, or the largest text) the amount goes under the name and
  breaks rather than push the card sideways. Checked at 320 and 402 wide and at 300% text without sideways scrolling.
- **Forced colours and Increase Contrast.** The bar's track keeps an outline and its fill is the text colour in forced
  colours; under Increase Contrast the borders and muted text use the stronger tokens.
- **Headings.** The card is one named region with an `h2` (the widget's name); parts inside are `h3` and not landmarks.

## Where it lives

- `packages/core/src/insights/`: `trendWindow(view, months)` cuts the view to the last few months one card shows (each envelope's row
  cut to the same months, with the "only N months so far" note). `buildInsights(input, { now, months? })` makes the whole view (`InsightsView`: the months,
  this-month comparison, envelope rows, store rows, top stores, the trend and `highlights`). Each highlight has a stable
  `kind` and its `facts` (`HIGHLIGHT_KINDS`: `month-vs-last`, `envelope-up`, `envelope-down`, `top-store`, `top-envelope`,
  `monthly-average`, `quiet-month`, `history-short`, `history-empty`), so another part of the app (Bob) can say the
  same thing in its own words. The golden fixtures are in `packages/core/test/fixtures/insights/`.
- `apps/worker`: `GET /api/insights` (read-only, both roles, optional `months` 2 to 12). It loads the last months of entries,
  hides what the viewer may not see, runs core and answers with the view. Nothing is written.
- `apps/web`: `DataSource.getInsights()` (the mock builds it from the Addams household with core; the API source reads the
  route), one shared read in the dashboard controller, and the widgets in `pages/dashboard/insights-widgets.tsx`.
  The mock's history can be changed with `?insights=history|one-month|partial|empty` for trying the states.

## How many months Last few months shows

Its card has a setting, **Months Last few months shows**: **Last 3 months**, **Last 6 months** or **Last 12 months**. It starts at
three on a phone, where the card is one bar per month and, under By envelope, one per month for each envelope, and at six on a
wide screen. It is saved for you and for the screen you set it on, the same way the balance chart's 30, 60 or 90 days is: your
phone's choice is not your desktop's, and Morticia has her own. The card says what it shows ("Showing the last 3 months.") and,
when the household has less history than you asked for, says so plainly ("Only 4 months of history so far.") and shows what
there is. The other four widgets, and the sentences in Highlights, always look at the usual six months, so choosing twelve for
this card changes nothing else on the page; the page reads twelve months only when a card asks for them, in one read for the most months any card on it wants.
While a wider read is on its way (you just chose 12), every Insights card keeps the figures it had, and Last few months says what
those cover; if the wider read fails the old figures stay and the next ask tries again. Only the first read shows "Loading".

To keep the card short, By envelope lists the three envelopes that spent the most in those months, each month on a plain line; the
rest wait under **Other envelopes (N)**, a native fold (not the same words as the Envelopes card's **More envelopes**, so the two are never mixed up on one page).

## Ask Bob

Type "what are my insights?" into the Ask Bob box, or ask it on Discord, and [Bob](./bob#insights-flags-and-explain-this-flag-with-no-model)
words this view from its own facts with no model: the highlights, this month against last, the three envelopes that took the most,
the top three stores, "Private purchases, names hidden" and the month by month line (`insightsFacts`,
`packages/core/src/bob/insights-tool.ts`, MR-261). It shows the same numbers and the same masking as the widgets.

## Not yet

- Money movements, income and savings progress are not part of it: this is spending.
